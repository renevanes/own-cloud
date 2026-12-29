/**
 * Aanbieders aanpassen en zelf toevoegen, en opslag koppelen vanuit de app (web/features/aanbiederaanpassen.js). Wat het betekent staat in
 * aanbiedereigen.ts. Een prijs of locatie wijzigen kost niets en verhuist niets; opslag koppelen vraagt om je wachtwoord, want daar komt een
 * sleutel bij kijken en er gaat een kopie van je gegevens heen.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { veiligAdres } from "../veiligophalen.js";
import { EIGEN_INST, eigenVan, isZelf, zonderAanpassing, type Aanpassing, type Eigen } from "./aanbiedereigen.js";
import { leesKeuzes, magOpslag } from "./aanbiederkeuze.js";
import { getAdapter } from "./adapters.js";
import { prepareStore } from "./admin.js";
import { aanbieders, beheerd, fout, LEVEND, metWachtwoord, winkels } from "./clouds.js";
import { haalWeg } from "./eigenopslag.js";
import { begin, bezigMet, vergeet } from "./opslagbezig.js";
import { maakPlekken } from "./opslagmaken.js";
import { prijzenOpnieuw } from "./prijzen.js";
import type { ClusterService } from "./service.js";
import { klasse } from "./lagen.js";
import type { StoreConfig } from "./stores.js";

const LAND = { type: "string", pattern: "^[A-Z]{2}$" }, SOORT = { type: "string", enum: ["servers", "opslag"] };
/** Zo lang wachten tussen twee keer kijken of de nieuwe opslag al werkt; tegen een nagebootste aanbieder kort. */
const WACHT_MS = () => (process.env.CLUSTER_FAST === "1" ? 100 : 5000);
/** Meer dan genoeg voor een mens, en zo kan de instelling niet volstromen. */
const MAX = { zelf: 20, plekken: 40, types: 200 };

const zonder = (l: string[] | undefined, x: string) => (l ?? []).filter((y) => y !== x);
/** Een lege lijst of een leeg blok hoort niet in de instelling: zo zie je aan de instelling of er echt iets anders is. */
function schoon(e: Eigen): Eigen {
  const vol = (v: unknown) => v !== undefined && (typeof v !== "object" || Object.keys(v as object).length > 0);
  return { zelf: e.zelf, aanpassing: Object.fromEntries(Object.entries(e.aanpassing).map(([id, x]) => [id, Object.fromEntries(Object.entries(x).filter(([, v]) => vol(v))) as Aanpassing] as const).filter(([, x]) => Object.keys(x).length)) };
}

export function aanbiederRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/clouds";

  function nodig() {
    const svc = kern();
    if (!svc?.db) throw fout(400, "Deze cloud draait op een eigen server en gebruikt geen sleutels van aanbieders.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (beheerd(svc)) throw fout(409, "Je aanbieder regelt dit voor je. Hier valt niets aan te passen.");
    return svc;
  }
  function kies(id: string) {
    const svc = nodig(), a = aanbieders().find((x) => x.id === id);
    if (!a) throw fout(404, "Deze aanbieder is er niet meer.");
    return { svc, a, kaal: zonderAanpassing(id)! };
  }
  async function bewaar(svc: ClusterService, e: Eigen, id?: string) {
    svc.setSettingRaw(EIGEN_INST, JSON.stringify(schoon(e)));
    await svc.applyAdminConfig();
    // Niet op wachten: de aanbieder kan traag zijn, en tot die tijd geldt de vorige lijst.
    if (id) void prijzenOpnieuw(svc, id).catch((err) => console.error("prijzen:", (err as Error).message));
  }
  async function wijzig(id: string, doe: (x: Aanpassing, svc: ClusterService) => void) {
    // De naam van de aanbieder die we kennen, niet wat er in het verzoek stond.
    const { svc, a } = kies(id), e = eigenVan(svc);
    doe((e.aanpassing[a.id] ??= {}), svc);
    await bewaar(svc, e, a.id);
    return { ok: true };
  }
  /** Staat er op deze plek nu iets, of wil je cloud er iets neerzetten? */
  const bezet = (svc: ClusterService, id: string, soort: string, plek: string) => (soort === "opslag" ? winkels(svc, id).some((s) => s.region === plek)
    : svc.nodes(LEVEND).some((n) => n.provider === id && n.region === plek) || svc.policy().placement.some((p) => p.provider === id && p.region === plek));
  const velden = (svc: ClusterService, id: string) => { const v = svc.cfg.providers[id]; if (!v) throw fout(409, "Vul eerst een sleutel in. Dan kan je cloud bij de aanbieder kijken."); return v; };
  /** Wat de aanbieder zegt, zonder adressen erin. */
  const zegt = (e: unknown) => String((e as Error).message ?? e).replace(/https?:\/\/\S+/g, "").slice(0, 200);

  app.get<{ Params: { id: string } }>(`${pad}/:id/aanpassen`, async (req) => {
    const { svc, a, kaal } = kies(req.params.id), x = eigenVan(svc).aanpassing[a.id] ?? {};
    return {
      gewijzigd: Object.keys(x).some((k) => !isZelf(a.id) || !["bij", "opslagBij"].includes(k)),
      servers: a.servers ? { vind: !!a.servers.vindPlekken, plekken: a.servers.regions.map((r) => ({ id: r.id, naam: r.label, stad: r.city, land: r.country, aan: !r.uit, eigen: !!x.bij?.some((b) => b.id === r.id), gebruikt: bezet(svc, a.id, "servers", r.id) })) } : null,
      opslag: a.storage ? { prijs: kaal.storage?.pricePerGbMonth ?? null, stap: kaal.storage?.priceStep ?? null, eigenPrijs: x.opslagPrijs ?? null,
        plekken: a.storage.regions.map((r) => ({ id: r.id, naam: r.label, land: r.country, adres: r.endpoint, aan: !r.uit, eigen: !!x.opslagBij?.some((b) => b.id === r.id), vast: !!kaal.storage!.regions.some((b) => b.id === r.id), gebruikt: bezet(svc, a.id, "opslag", r.id) })) } : null,
    };
  });

  /** De servertypes op één locatie, met onze prijs en die van de eigenaar. */
  app.get<{ Params: { id: string }; Querystring: { plek: string } }>(`${pad}/:id/types`, { schema: { querystring: object({ plek: string(100) }, ["plek"]) } }, async (req) => {
    const { svc, a, kaal } = kies(req.params.id), x = eigenVan(svc).aanpassing[a.id] ?? {}, f = velden(svc, a.id);
    if (!a.servers?.regions.some((r) => r.id === req.query.plek)) throw fout(404, "Deze locatie is er niet meer.");
    checkRateLimit(`clouds:${uid(req)}`, 60);
    let l; try { l = await kaal.servers!.fetchSizes(f, req.query.plek); } catch (e) { throw fout(400, `De types zijn nu niet op te halen: ${zegt(e)}`); }
    const extra = (x.typesBij ?? []).filter((t) => !l.some((y) => y.size === t.size)).map((t) => ({ ...t, label: `${t.cpus} vCPU, ${t.ramGb} GB`, monthly: null }));
    return { types: [...l, ...extra].map((t) => ({ size: t.size, label: t.label, prijs: t.monthly, eigenPrijs: x.prijzen?.[t.size] ?? null, aan: !x.typesUit?.includes(t.size), eigen: extra.includes(t as never) })) };
  });
  /** Welke locaties het account heeft die nog niet in de lijst staan. */
  app.get<{ Params: { id: string } }>(`${pad}/:id/vind`, async (req) => {
    const { svc, a, kaal } = kies(req.params.id), f = velden(svc, a.id);
    if (!kaal.servers?.vindPlekken) return { plekken: [] };
    checkRateLimit(`clouds:${uid(req)}`, 60);
    try { return { plekken: (await kaal.servers.vindPlekken(f)).filter((id) => !a.servers!.regions.some((r) => r.id === id)) }; } catch (e) { throw fout(400, `De locaties zijn nu niet op te halen: ${zegt(e)}`); }
  });

  app.put<{ Params: { id: string }; Body: { soort: "servers" | "opslag"; id: string; aan?: boolean; stad?: string; land?: string; adres?: string } }>(`${pad}/:id/plek`, {
    schema: { body: object({ soort: SOORT, id: string(64), aan: { type: "boolean" }, stad: string(60), land: LAND, adres: string(300) }, ["soort", "id"]) },
  }, async (req) => {
    const b = req.body, { svc, a, kaal } = kies(req.params.id), servers = b.soort === "servers", deel = servers ? a.servers : a.storage, id = b.id.trim(), er = deel?.regions.find((r) => r.id === id);
    if (!deel) throw fout(400, "Dit kan niet bij deze aanbieder.");
    if (!(servers ? /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/ : /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/).test(id)) throw fout(400, "De naam van de locatie klopt niet. Neem hem precies over van de aanbieder.");
    const stad = b.stad?.trim() || (er && ("city" in er ? er.city : er.label)), land = b.land ?? er?.country, wijzigt = b.stad !== undefined || b.land !== undefined || b.adres !== undefined;
    if (!er || wijzigt) {
      if (!stad || !land) throw fout(400, "Vul de stad en het land in.");
      if (servers) {
        // Bestaat de locatie echt? Dat zegt alleen de aanbieder.
        if (!er) try { await kaal.servers!.fetchSizes(velden(svc, a.id), id); } catch (e) { if ((e as { statusCode?: number }).statusCode) throw e; throw fout(400, `${a.name} kent deze locatie niet: ${zegt(e)}`); }
      } else if (!b.adres?.trim() && !(er && "endpoint" in er && er.endpoint)) throw fout(400, "Vul het adres van de opslag in.");
    }
    const endpoint = b.adres?.trim() ? opslagAdres(b.adres) : er && "endpoint" in er ? er.endpoint : "";
    return wijzig(a.id, (x) => {
      const lijst = servers ? "uit" : "opslagUit";
      if (b.aan !== undefined) x[lijst] = b.aan ? zonder(x[lijst], id) : [...zonder(x[lijst], id), id];
      if (er && !wijzigt) return;
      if (deel.regions.length >= MAX.plekken) throw fout(400, "Er zijn al veel locaties. Haal er eerst een weg.");
      if (servers) x.bij = [...(x.bij ?? []).filter((r) => r.id !== id), { id, label: stad!, city: stad!, country: land! }];
      else x.opslagBij = [...(x.opslagBij ?? []).filter((r) => r.id !== id), { id, label: stad!, country: land!, endpoint }];
    });
  });
  app.delete<{ Params: { id: string }; Querystring: { soort: "servers" | "opslag"; id: string } }>(`${pad}/:id/plek`, { schema: { querystring: object({ soort: SOORT, id: string(64) }, ["soort", "id"]) } }, async (req) => {
    const { soort, id } = req.query, { svc, kaal } = kies(req.params.id);
    // Een opslaglocatie die wij ook kennen krijgt alleen ons adres terug.
    if (!(soort === "opslag" && kaal.storage?.regions.some((r) => r.id === id)) && bezet(svc, req.params.id, soort, id)) throw fout(409, "Je cloud gebruikt deze locatie nog.");
    return wijzig(req.params.id, (x) => {
      if (soort === "servers") { x.bij = (x.bij ?? []).filter((r) => r.id !== id); x.uit = zonder(x.uit, id); } else { x.opslagBij = (x.opslagBij ?? []).filter((r) => r.id !== id); x.opslagUit = zonder(x.opslagUit, id); }
    });
  });

  app.put<{ Params: { id: string }; Body: { size: string; aan?: boolean; prijs?: number | null; ramGb?: number; cpus?: number } }>(`${pad}/:id/type`, {
    schema: { body: object({ size: { ...string(100), minLength: 1 }, aan: { type: "boolean" }, prijs: { type: ["number", "null"], minimum: 0, maximum: 100_000 }, ramGb: { type: "number", minimum: 0.5, maximum: 4096 }, cpus: { type: "number", minimum: 1, maximum: 512 } }, ["size"]) },
  }, async (req) => {
    const { size: ruw, aan, prijs, ramGb, cpus } = req.body, size = ruw.trim();
    if (!/^[\w .:/+()-]{1,100}$/.test(size)) throw fout(400, "De naam van het servertype klopt niet. Neem hem precies over van de aanbieder.");
    return wijzig(req.params.id, (x) => {
      if (aan !== undefined) x.typesUit = aan ? zonder(x.typesUit, size) : [...zonder(x.typesUit, size), size];
      if (prijs !== undefined) { const { [size]: _weg, ...rest } = x.prijzen ?? {}; x.prijzen = prijs === null ? rest : { ...rest, [size]: Math.round(prijs * 100) / 100 }; }
      if (ramGb && cpus) x.typesBij = [...(x.typesBij ?? []).filter((t) => t.size !== size), { size, ramGb, cpus }];
      if (Math.max(Object.keys(x.prijzen ?? {}).length, x.typesUit?.length ?? 0, x.typesBij?.length ?? 0) > MAX.types) throw fout(400, "Er zijn al veel eigen prijzen. Zet eerst iets terug.");
    });
  });
  app.delete<{ Params: { id: string }; Querystring: { size: string } }>(`${pad}/:id/type`, { schema: { querystring: object({ size: string(100) }, ["size"]) } }, async (req) => wijzig(req.params.id, (x, svc) => {
    const { size } = req.query;
    if (svc.nodes(LEVEND).some((n) => n.provider === req.params.id && n.size === size) || svc.policy().placement.some((p) => p.provider === req.params.id && p.size === size)) throw fout(409, "Je cloud gebruikt dit servertype nog.");
    const { [size]: _weg, ...prijzen } = x.prijzen ?? {};
    x.typesBij = (x.typesBij ?? []).filter((t) => t.size !== size); x.typesUit = zonder(x.typesUit, size); x.prijzen = prijzen;
  }));
  app.put<{ Params: { id: string }; Body: { prijs: number | null } }>(`${pad}/:id/opslagprijs`, { schema: { body: object({ prijs: { type: ["number", "null"], minimum: 0, maximum: 100 } }, ["prijs"]) } }, async (req) =>
    wijzig(req.params.id, (x) => { if (req.body.prijs === null) delete x.opslagPrijs; else x.opslagPrijs = Math.round(req.body.prijs * 1e5) / 1e5; }));

  /** Alles terug naar hoe wij de aanbieder kennen. Bij een eigen aanbieder blijven de locaties staan: zonder is er niets over. */
  app.post<{ Params: { id: string } }>(`${pad}/:id/standaard`, async (req) => wijzig(req.params.id, (x, svc) => {
    const id = req.params.id, zelf = isZelf(id);
    if (!zelf && [...(x.bij ?? []).map((r) => ["servers", r.id]), ...(x.opslagBij ?? []).filter((r) => !zonderAanpassing(id)?.storage?.regions.some((k) => k.id === r.id)).map((r) => ["opslag", r.id])].some(([soort, plek]) => bezet(svc, id, soort, plek))) throw fout(409, "Je cloud gebruikt een locatie die je zelf toevoegde. Die moet eerst leeg zijn.");
    for (const k of Object.keys(x) as (keyof Aanpassing)[]) if (!zelf || !["bij", "opslagBij"].includes(k)) delete x[k];
  }));

  // ───────── Een eigen aanbieder ─────────

  const NAAM = { ...string(40), minLength: 2 }, ZELF = { naam: NAAM, land: LAND, url: string(300) };
  const lees = (b: { naam: string; url?: string }) => {
    const naam = b.naam.trim().replace(/\s+/g, " ");
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{1,39}$/u.test(naam)) throw fout(400, "Geef de aanbieder een korte naam, met alleen letters en cijfers.");
    return { naam, url: b.url?.trim() ? veiligAdres(b.url).href : "" };
  };
  app.post<{ Body: { naam: string; land: string; url?: string; inloggen?: "wachtwoord" | "sleutel"; opslag: boolean } }>(pad, {
    schema: { body: object({ ...ZELF, inloggen: { type: "string", enum: ["wachtwoord", "sleutel"] }, opslag: { type: "boolean" } }, ["naam", "land", "opslag"]) },
  }, async (req) => {
    const svc = nodig(), e = eigenVan(svc), { naam, url } = lees(req.body), { land, inloggen, opslag } = req.body;
    if (!inloggen && !opslag) throw fout(400, "Kies of je er servers of opslag wilt.");
    if (e.zelf.length >= MAX.zelf) throw fout(400, "Je hebt al veel eigen aanbieders. Haal er eerst een weg.");
    const id = `zelf-${naam.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || crypto.randomBytes(3).toString("hex")}`;
    if (getAdapter(id) || aanbieders().some((a) => a.name.toLowerCase() === naam.toLowerCase())) throw fout(409, "Er is al een aanbieder met deze naam.");
    await bewaar(svc, { ...e, zelf: [...e.zelf, { id, naam, land, url, ...(inloggen ? { inloggen } : {}), opslag }] });
    svc.event("config", `${naam} is toegevoegd als aanbieder`);
    return { id };
  });
  const zelfde = (id: string) => { const svc = nodig(), e = eigenVan(svc), z = e.zelf.find((x) => x.id === id); if (!z) throw fout(404, "Deze aanbieder is er niet meer."); return { svc, e, z }; };
  app.put<{ Params: { id: string }; Body: { naam: string; land: string; url?: string } }>(`${pad}/:id`, { schema: { body: object(ZELF, ["naam", "land"]) } }, async (req) => {
    const { svc, e, z } = zelfde(req.params.id), nieuw = lees(req.body);
    if (aanbieders().some((a) => a.id !== z.id && a.name.toLowerCase() === nieuw.naam.toLowerCase())) throw fout(409, "Er is al een aanbieder met deze naam.");
    Object.assign(z, nieuw, { land: req.body.land });
    await bewaar(svc, e);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>(`${pad}/:id`, async (req) => {
    const { svc, e, z } = zelfde(req.params.id);
    if (svc.nodes(LEVEND).some((n) => n.provider === z.id) || svc.policy().placement.some((p) => p.provider === z.id) || winkels(svc, z.id).length) throw fout(409, "Je cloud gebruikt deze aanbieder nog.");
    const { [z.id]: sleutel, ...providers } = svc.cfg.providers;
    if (sleutel) await svc.zetBeheer({ providers });
    delete e.aanpassing[z.id];
    await bewaar(svc, { ...e, zelf: e.zelf.filter((x) => x !== z) }, z.id);
    svc.event("config", `${z.naam} is weggehaald als aanbieder`);
    if (sleutel) noteer(uid(req), "cloud-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: z.naam });
    return { ok: true };
  });

  // ───────── Opslag koppelen als extra back-up, of als werkopslag waar oude bestanden goedkoper worden ─────────

  // Onder /api/security: verzoeken daar komen niet in het verzoekenlogboek (operations.ts), ook niet als hash.
  app.put<{ Params: { id: string }; Body: { plek: string; doel?: "backup" | "werk"; adres?: string; toegang?: string; geheim?: string; bucket?: string; password: string; code?: string } }>("/api/security/clouds/:id/opslag", {
    preHandler: requireOwner, bodyLimit: 16 * 1024,
    schema: { body: object({ plek: string(64), doel: { enum: ["backup", "werk"] }, adres: string(300), toegang: string(300), geheim: string(1000), bucket: string(63), password: string(1024), code: string(100) }, ["plek", "password"]) },
  }, async (req) => {
    const { svc, a } = kies(req.params.id), b = req.body, r = a.storage?.regions.find((x) => x.id === b.plek);
    const tweede = metWachtwoord(req);
    if (!r) throw fout(400, "Kies eerst een locatie.");
    if (!magOpslag(leesKeuzes(svc), a.id)) throw fout(409, "Je koos bij Profiel om hier geen opslag te gebruiken. Pas dat eerst aan.");
    const werk = b.doel === "werk", naam = `${a.id}-${r.id}${werk ? "" : "-backup"}`, oud = svc.cfg.stores.find((s) => s.name === naam);
    if (oud && !oud.uitApp) throw fout(409, "Deze opslag is al gekoppeld bij Beheer. Wijzig hem daar.");
    const endpoint = b.adres?.trim() ? opslagAdres(b.adres) : oud?.endpoint ?? r.endpoint, bucket = b.bucket?.trim() || oud?.bucket || `${svc.cfg.cluster}-${werk ? "werk" : "backup"}-${crypto.randomBytes(3).toString("hex")}`;
    if (!endpoint) throw fout(400, "Vul het adres van de opslag in.");
    if (werk && !klasse({ name: naam, purpose: "replica", region: r.id, endpoint }, "zuinig")) throw fout(400, "Deze opslag heeft geen goedkopere soort. Kies een andere locatie of een extra back-up.");
    const inlog = svc.cfg.providers[a.id], vanzelf = !b.toegang?.trim() && !b.geheim?.trim() && !!inlog && !!a.storage!.maakSleutel;
    if (!vanzelf && (!b.toegang?.trim() || !b.geheim?.trim())) throw fout(400, "Vul de toegangssleutel en de geheime sleutel in.");
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw fout(400, "De naam van de bucket kan niet. Gebruik kleine letters, cijfers en streepjes.");
    if (svc.cfg.stores.some((s) => s.name !== naam && s.endpoint === endpoint && s.bucket === bucket)) throw fout(409, "Deze bucket is al gekoppeld.");
    tweede();
    let sleutel = { toegang: b.toegang?.trim() ?? "", geheim: b.geheim?.trim() ?? "" };
    if (vanzelf) try { sleutel = await a.storage!.maakSleutel!(inlog); } catch (e) { throw fout(400, `Je cloud kan de sleutels niet zelf maken. ${zegt(e)}`); }
    const store: StoreConfig = { name: naam, type: "s3", purpose: werk ? "replica" : "backup", country: r.country, endpoint, region: r.id, bucket, accessKey: sleutel.toegang, secretKey: sleutel.geheim, uitApp: true };
    const stappen = await prepareStore(store), mis = stappen.find((s) => !s.ok && !/Versiebeheer|Onveranderbaar/.test(s.label));
    if (mis) throw fout(400, `Dit lukt nog niet: ${mis.label}${mis.detail ? ` (${zegt(mis.detail)})` : ""}. Er is niets gekoppeld.`);
    await svc.linkBackup(store);
    noteer(uid(req), "cloud-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: `${a.name}, ${r.label}` });
    return { ok: true, naam, beschermd: stappen.filter((s) => !s.ok).length === 0 };
  });
  /** Je cloud maakt de opslag zelf, met een sterke sleutel die hij daarna vergeet (opslagbezig.ts). Zonder `velden` met de sleutel voor je servers, waar dat kan. */
  app.post<{ Params: { id: string }; Body: { plek: string; doel?: "backup" | "werk"; velden?: Record<string, string>; password: string; code?: string } }>("/api/security/clouds/:id/opslag/maken", {
    preHandler: requireOwner, bodyLimit: 16 * 1024,
    schema: { body: object({ plek: string(64), doel: { enum: ["backup", "werk"] }, velden: { type: "object", additionalProperties: string(1000), maxProperties: 5 }, password: string(1024), code: string(100) }, ["plek", "password"]) },
  }, async (req) => {
    const { svc, a } = kies(req.params.id), b = req.body, maken = a.storage?.maken, r = maakPlekken(a).find((x) => x.id === b.plek), tweede = metWachtwoord(req);
    if (!maken || !svc.cfg.masterKey) throw fout(400, "Bij deze aanbieder kan je cloud geen opslag maken. Koppel opslag die je daar zelf maakte.");
    if (!r) throw fout(400, "Kies eerst een locatie.");
    if (!magOpslag(leesKeuzes(svc), a.id)) throw fout(409, "Je koos bij Profiel om hier geen opslag te gebruiken. Pas dat eerst aan.");
    const nu = bezigMet(svc);
    if (nu && !nu.fout) throw fout(409, "Je cloud zet al opslag klaar. Wacht tot dat klaar is.");
    const werk = b.doel === "werk", naam = `${a.id}-${r.id}${werk ? "" : "-backup"}`, soort = (w: "zuinig" | "archief") => klasse({ name: naam, purpose: "replica", region: r.id, endpoint: r.endpoint }, w)?.naam;
    if (svc.cfg.stores.some((s) => s.name === naam)) throw fout(409, "Op deze plek heb je al zo'n opslag. Kies een andere locatie.");
    if (werk && !soort("zuinig")) throw fout(400, "Deze opslag heeft geen goedkopere soort. Kies een andere locatie of een extra back-up.");
    let velden: Record<string, string> = Object.fromEntries(maken.velden.map((f) => [f.key, String(b.velden?.[f.key] ?? "").trim()]));
    if (Object.values(velden).every((v) => !v) && maken.metServers && svc.cfg.providers[a.id]) velden = { ...svc.cfg.providers[a.id] };
    const leeg = maken.velden.find((f) => !f.optional && !velden[f.key] && !(maken.metServers && velden.username));
    if (leeg) throw fout(400, `Vul nog in: ${leeg.label}`);
    tweede();
    // Dezelfde naam als de vorige keer: kom je hier later terug, dan gebruikt je cloud wat er nog staat.
    const bucket = `eigen-cloud-${werk ? "werk" : "kopie"}-${crypto.createHmac("sha256", svc.cfg.masterKey).update(`opslag:${naam}`).digest("hex").slice(0, 12)}`;
    const wie = { ip: req.ip, ua: req.headers["user-agent"], detail: `${a.name}, ${r.label}` }, wie2 = uid(req);
    begin(svc, a, velden, { doel: werk ? "replica" : "backup", plek: r.id, naam, bucket, soorten: werk ? [soort("zuinig")!, ...(soort("archief") ? [soort("archief")!] : [])] : [] }, zegt, () => noteer(wie2, "cloud-bij", wie), WACHT_MS());
    return { ok: true };
  });
  app.delete("/api/security/opslag-maken", { preHandler: requireOwner }, async () => { vergeet(nodig()); return { ok: true }; });

  app.delete<{ Params: { id: string; naam: string } }>("/api/security/clouds/:id/opslag/:naam", { preHandler: requireOwner }, async (req) => {
    const { svc, a } = kies(req.params.id), s = winkels(svc, a.id).find((x) => x.name === req.params.naam);
    if (!s) throw fout(404, "Deze opslag is er niet meer.");
    await haalWeg(svc, s.name);
    noteer(uid(req), "cloud-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: `${a.name}, ${s.region}` });
    return { ok: true };
  });
}

/** Alleen https en niet het eigen netwerk; de rest van het adres maakt de opslagcode zelf. */
function opslagAdres(adres: string) {
  const u = veiligAdres(/^https?:\/\//i.test(adres.trim()) ? adres : `https://${adres.trim()}`);
  if (u.pathname !== "/" || u.search) throw fout(400, "Vul alleen het adres in, zonder iets achter de naam. De bucket kies je apart.");
  return u.origin;
}
