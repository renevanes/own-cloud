/**
 * Het scherm "Mijn clouds" (web/features/clouds.js): welke aanbieders je cloud gebruikt en waarvoor, van welke hij een sleutel
 * heeft, en welke je nog kunt instellen. De stappen per aanbieder staan in web/shared/cloudstappen.js.
 *
 * Een sleutel die je hier invult komt in de beheerconfiguratie (zetBeheer), net als vanuit de console. Hij gaat nooit meer naar
 * buiten, ook niet gemaskeerd. Invullen kan alleen met wachtwoord, en alleen als de sleutel werkt. Er wordt niets aangezet: servers
 * komen er pas door de plaatsing in het beleid of een opdracht.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { passwordHashOf, requireOwner, uid, verifyPassword } from "../auth.js";
import { secondFactor } from "../security/account.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { veiligAdres } from "../veiligophalen.js";
import { eigenVan, isZelf, zelfLijst } from "./aanbiedereigen.js";
import { leesKeuzes } from "./aanbiederkeuze.js";
import { geenNieuweData, geenNieuwePlek } from "./geenieuwe.js";
import { adapters, opslagIds, type KeyCheck, type ProviderAdapter } from "./adapters.js";
import { checkStorage, genericServersCheck } from "./adapters/check.js";
import type { Field, StorageRegion } from "./adapters/types.js";
import { storeOfferId } from "./costs.js";
import type { ClusterService } from "./service.js";
import { klasse } from "./lagen.js";
import { bezigMet } from "./opslagbezig.js";
import { maakPlekken, serversleutel } from "./opslagmaken.js";
import type { StoreConfig } from "./stores.js";
import { MAG_NIET, nieuweSleutel, verbruikCheck } from "./verbruik.js";

/** Zo lang geldt een controle; het scherm vraagt er bij elk openen een. */
const VERS_MS = 5 * 60_000;
export const LEVEND = "status IN ('provisioning','syncing','ready')";

export type Rol = { soort: "hoofd" | "reserve" | "getuige" | "opslag" | "back-up" | "adres"; plek?: string };
export type Controle = KeyCheck & { wat: "servers" | "opslag" | "adres" };

/** "Eigen opslag" en de testaanbieder zijn geen cloud die je ergens afneemt. */
export const aanbieders = () => adapters().filter((a) => !a.testOnly && a.id !== "custom");

function rollen(svc: ClusterService, a: ProviderAdapter): Rol[] {
  const stad = (id: string | null) => a.servers?.regions.find((r) => r.id === id)?.city;
  const leider = svc.raft.status().leaderId;
  const uit: Rol[] = svc.nodes(LEVEND).filter((n) => n.provider === a.id)
    .map((n) => ({ soort: n.kind === "witness" ? "getuige" : n.id === leider ? "hoofd" : "reserve", plek: stad(n.region) }));
  for (const s of winkels(svc, a.id)) {
    const plek = a.storage!.regions.find((r) => s.name.startsWith(`${a.id}-${r.id}`))?.label;
    uit.push({ soort: s.purpose === "backup" ? "back-up" : "opslag", plek });
  }
  if (svc.cfg.dns.some((d) => d.type === a.id)) uit.push({ soort: "adres" });
  return uit;
}
export const winkels = (svc: ClusterService, id: string) => svc.cfg.stores.filter((s) => storeOfferId(s.name, opslagIds()) === id);

/** Alles wat je cloud van deze aanbieder heeft nakijken, met alleen lezende verzoeken. */
async function controleer(svc: ClusterService, a: ProviderAdapter): Promise<Controle[]> {
  const met = (wat: Controle["wat"], r: Promise<KeyCheck[]>) => r.then((l) => l.map((x) => ({ ...x, wat })));
  const fields = svc.cfg.providers[a.id];
  return (await Promise.all([
    ...(fields && a.servers ? [met("servers", sleutelCheck(a, fields, svc.cfg.cluster))] : []),
    ...winkels(svc, a.id).filter((s) => s.type === "s3").map((s) => met("opslag", checkStorage(s))),
    ...svc.cfg.dns.filter((d) => d.type === a.id && a.dns?.check)
      .map((d) => met("adres", a.dns!.check!({ ...d.fields, ...(d.token ? { token: d.token } : {}), ...(d.api ? { api: d.api } : {}) }, d.zone ?? svc.cfg.domain ?? ""))),
  ])).flat();
}
async function sleutelCheck(a: ProviderAdapter, fields: Record<string, string>, cluster: string): Promise<KeyCheck[]> {
  const l = await (a.servers!.check ? a.servers!.check(fields) : genericServersCheck(a, fields, cluster));
  return l.some((x) => x.id === "login" && !x.ok) ? l : [...l, ...(await verbruikCheck(a, fields))];
}

export const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/** Draait deze cloud bij een aanbieder die alles regelt, dan verandert de klant hier niets. */
export const beheerd = (svc: ClusterService) => Object.values(svc.cfg.providers).some((p) => p.api);

/** Een aanbieder waarvan je cloud de sleutel zelf mag wijzigen. */
function kies(svc: ClusterService | null, id: string) {
  if (!svc?.db) throw fout(400, "Deze cloud draait op een eigen server en gebruikt geen sleutels van aanbieders.");
  if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
  const a = aanbieders().find((x) => x.id === id);
  if (!a?.servers) throw fout(404, "Deze aanbieder kun je hier niet instellen.");
  if (svc.cfg.providers[id]?.api) throw fout(409, "De sleutel van deze cloud is van je aanbieder. Die kun je hier niet wijzigen.");
  return { svc, a };
}

/**
 * De cloud ruimt servers met zijn eigen naam op die hij niet kent (cleanupZombies). Staat er bij deze aanbieder nog zo'n server,
 * bijvoorbeeld een oude die bewaard is na een wissel, dan zou die met de sleutel erbij verdwijnen. Dan dus geen sleutel aannemen.
 */
async function onbekendeServers(svc: ClusterService, a: ProviderAdapter, fields: Record<string, string>) {
  const levend = svc.nodes(LEVEND), nummers = new Set(levend.map((n) => n.server_id)), namen = new Set(levend.map((n) => n.id));
  return (await a.servers!.create(fields).list(svc.cfg.cluster)).filter((s) => !nummers.has(s.serverId) && !namen.has(s.nodeId)).length;
}

/** Wachtwoord nakijken; de tweede stap pas aanroepen als de rest klopt, want een code werkt maar één keer. */
export function metWachtwoord(req: FastifyRequest<{ Body: { password: string; code?: string } }>) {
  checkRateLimit(`security:${uid(req)}`);
  const hash = passwordHashOf(uid(req)), nee = () => fout(400, "Controleer je wachtwoord en tweede inlogcode");
  if (!hash || !verifyPassword(req.body.password, hash)) throw nee();
  return () => { if (!secondFactor(uid(req), req.body.code ?? "")) throw nee(); };
}

const veldenVoor = (l: Field[]) => l.map((f) => ({ key: f.key, label: f.label, help: f.help, geheim: !!f.secret, optioneel: !!f.optional, voorbeeld: f.placeholder?.replace(/^Bijvoorbeeld /, "") }));
const plekkenVoor = (a: ProviderAdapter, l: StorageRegion[]) => l.map((r) => ({ id: r.id, naam: r.label, land: r.country, adres: r.endpoint, /** Kan een bestand hier later naar een goedkopere soort? */ zuinig: !!klasse({ name: `${a.id}-${r.id}`, purpose: "replica", region: r.id, endpoint: r.endpoint }, "zuinig") }));

export function cloudRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const bewaard = new Map<string, { at: number; controles: Controle[] }>();

  app.get("/api/cluster/clouds", async () => {
    const svc = kern(), actief = svc?.db ? svc : null, keuzes = actief ? leesKeuzes(actief) : {}, eigen = actief ? eigenVan(actief) : null;
    const gekoppeld = (s: StoreConfig, a: ProviderAdapter) => ({ naam: s.name, plek: [...a.storage!.regions, ...maakPlekken(a)].filter((r) => r.id === s.region).at(-1)?.label ?? "", doel: s.purpose, uitApp: !!s.uitApp, bij: !s.uitApp || !!actief!.recoveryInfo().stores.find((x) => x.name === s.name && x.lag === 0) });
    return {
      enabled: !!actief, maken: actief ? bezigMet(actief) : null, wijzigen: !!actief && !beheerd(actief), eigen: actief ? zelfLijst(actief) : [],
      /** Hoeveel er in een back-up staat, voor wat een nieuwe opslag ongeveer kost. */
      gb: Math.max(0, ...(actief?.opslagMaten ?? []).map((m) => m.bytes ?? 0)) / 1e9,
      clouds: aanbieders().map((a) => ({
        id: a.id, naam: a.name, url: a.signupUrl,
        servers: a.servers ? [...new Set(a.servers.regions.filter((r) => !r.uit && !geenNieuwePlek(a.id, r.id)).map((r) => r.city))] : [], kanServers: !!a.servers,
        ...(geenNieuweData(a.id) ? { geenNieuweData: geenNieuweData(a.id) } : {}), ...(a.servers?.regions.some((r) => geenNieuwePlek(a.id, r.id)) ? { geenNieuwePlek: a.servers.regions.map((r) => geenNieuwePlek(a.id, r.id)).find(Boolean) } : {}),
        zelf: eigen?.zelf.find((z) => z.id === a.id) ?? null, aangepast: !!eigen?.aanpassing[a.id] && !isZelf(a.id),
        opslagPlekken: plekkenVoor(a, (a.storage?.regions ?? []).filter((r) => !r.uit)), opslagHulp: a.storage?.keyHelp ?? "",
        /** Maakt je cloud de sleutels voor de opslag zelf, en mag je het adres zelf invullen? */
        opslagVanzelf: !!a.storage?.maakSleutel && !!actief?.cfg.providers[a.id], opslagAdres: !!a.storage?.customEndpoint, opslagPrijs: a.storage?.pricePerGbMonth ?? null, opslagStap: a.storage?.priceStep ?? null,
        /** Kan je cloud de opslag hier helemaal zelf maken, en waarmee? */
        opslagMaken: a.storage?.maken && actief?.cfg.masterKey ? { velden: veldenVoor(a.storage.maken.velden), zonder: !!serversleutel(a, actief.cfg.providers), traag: !!a.storage.maken.traag, plekken: plekkenVoor(a, maakPlekken(a)) } : null,
        opslagen: actief ? winkels(actief, a.id).map((s) => gekoppeld(s, a)) : [],
        opslag: !!a.storage, adres: !!a.dns,
        rollen: actief ? rollen(actief, a) : [],
        sleutel: !!actief?.cfg.providers[a.id],
        beheerd: !!actief?.cfg.providers[a.id]?.api, keuze: keuzes[a.id] ?? "alles",
        velden: a.servers ? veldenVoor(a.fields) : [],
      })),
    };
  });

  /** Werken de sleutels nog? Het antwoord blijft even bewaard, zodat het scherm openen niet steeds alles navraagt. */
  app.post<{ Params: { id: string }; Body: { vers?: boolean } }>("/api/cluster/clouds/:id/controle", {
    schema: { body: object({ vers: { type: "boolean" } }) },
  }, async (req, reply) => {
    const svc = kern(), a = aanbieders().find((x) => x.id === req.params.id);
    if (!svc?.db || !a) return reply.code(404).send({ error: "Niet gevonden" });
    let c = bewaard.get(a.id);
    if (!c || req.body.vers || Date.now() - c.at > VERS_MS) {
      checkRateLimit(`clouds:${uid(req)}`, 60);
      bewaard.set(a.id, (c = { at: Date.now(), controles: await controleer(svc, a) }));
    }
    return c;
  });

  // Onder /api/security: verzoeken daar komen niet in het verzoekenlogboek (operations.ts), ook niet als hash.
  app.put<{ Params: { id: string }; Body: { velden: Record<string, string>; password: string; code?: string } }>("/api/security/clouds/:id", {
    preHandler: requireOwner, bodyLimit: 32 * 1024,
    schema: { body: object({ velden: { type: "object", additionalProperties: string(10_000), maxProperties: 10 }, password: string(1024), code: string(100) }, ["velden", "password"]) },
  }, async (req) => {
    const { svc, a } = kies(kern(), req.params.id), zelf = isZelf(a.id);
    const tweede = metWachtwoord(req);
    // Alleen de velden van deze aanbieder: een ander adres (`api`) mag hier niet binnenkomen.
    const velden: Record<string, string> = {};
    for (const f of a.fields) {
      const v = String(req.body.velden[f.key] ?? "").trim();
      if (v) velden[f.key] = v; else if (!f.optional) throw fout(400, `Vul nog in: ${f.label}`);
    }
    if (zelf) velden.authUrl = veiligAdres(velden.authUrl).href.replace(/\/+$/, "");
    const controles = (await sleutelCheck(a, velden, svc.cfg.cluster)).map((x) => ({ ...x, wat: "servers" as const }));
    const mis = controles.find((x) => x.ok === false);
    if (mis) throw fout(400, mis.detail || "Deze sleutel werkt niet. Er is niets bewaard.");
    let vreemd: number;
    try { vreemd = await onbekendeServers(svc, a, velden); } catch { throw fout(400, "Je servers bij deze aanbieder zijn niet te bekijken met deze sleutel. Er is niets bewaard."); }
    if (vreemd) throw fout(409, "Bij deze aanbieder staat nog een oude server van je cloud. Met deze sleutel zou je cloud die opruimen. Haal hem eerst zelf weg bij de aanbieder als je hem niet meer nodig hebt. Er is niets bewaard.");
    tweede();
    const nieuw = !svc.cfg.providers[a.id];
    await svc.zetBeheer({ providers: { ...svc.cfg.providers, [a.id]: { ...(zelf ? {} : svc.cfg.providers[a.id]), ...velden, ...(nieuw || svc.cfg.providers[a.id].uitApp ? { uitApp: "1" } : {}) } } });
    svc.event("config", nieuw ? `${a.name} is ingesteld` : `De sleutel van ${a.name} is vernieuwd`);
    noteer(uid(req), "cloud-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: a.name });
    bewaard.set(a.id, { at: Date.now(), controles });
    nieuweSleutel(svc, a.id);
    return { ok: true, magVerbruik: !controles.some((x) => x.id === MAG_NIET) };
  });

  app.delete<{ Params: { id: string } }>("/api/security/clouds/:id", { preHandler: requireOwner }, async (req) => {
    const { svc, a } = kies(kern(), req.params.id), beleid = svc.policy();
    if (svc.nodes(LEVEND).some((n) => n.provider === a.id) || beleid.placement.some((p) => p.provider === a.id)) {
      throw fout(409, "Je cloud gebruikt deze aanbieder voor zijn servers. Zonder sleutel kan hij die niet meer beheren.");
    }
    const { [a.id]: weg, ...providers } = svc.cfg.providers;
    if (weg) {
      await svc.zetBeheer({ providers });
      svc.event("config", `De sleutel van ${a.name} is weggehaald`);
      noteer(uid(req), "cloud-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: a.name });
    }
    bewaard.delete(a.id);
    return { ok: true };
  });
}
