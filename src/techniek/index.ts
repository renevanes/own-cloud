/**
 * Technisch beheer: iemand houdt de cloud draaiend zonder ooit bij de gegevens te kunnen. De eigenaar geeft het met de rol "Technisch beheerder", hier
 * of bij Rechten, zolang hij wil. Anders dan noodhulp (src/noodhulp) is het gewoon werk: niemand hoeft er eerst om te vragen.
 *
 * Alles wat een beheerder kan staat hier, op eigen adressen. requireOwner blijft alleen voor de eigenaar, dus wat hier niet staat, is dicht: ieders mail,
 * foto's en bestanden, sleutels van aanbieders, mensen en rechten, het adres van de cloud, mail naar buiten, en back-ups weggooien of korter bewaren.
 *   - iets doen kan alleen met een tweede inlogstap, want met alleen een geraden wachtwoord zou een ander je servers kunnen weghalen;
 *   - wat het extra mag kosten heeft een grens die de eigenaar kiest (stand.ts);
 *   - alles wat hij doet komt in het logboek, en bij wat je servers of kosten verandert krijgt de eigenaar bericht;
 *   - de eigenaar hoort het altijd als iemand dit erbij krijgt of kwijtraakt, hoe dat ook gebeurde.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { persoon, requireAuth, requireOwner } from "../auth.js";
import { bewakingBron, herstart as herstartCloud } from "../bewaking.js";
import { lopendeTest } from "../cluster/backuptest.js";
import { testNu } from "../cluster/backupronde.js";
import { beheerd, metWachtwoord } from "../cluster/clouds.js";
import { euro } from "../cluster/costs.js";
import { createJob } from "../cluster/jobs.js";
import { clusterService } from "../cluster/routes.js";
import { runtime } from "../cluster/runtime.js";
import type { ClusterService } from "../cluster/service.js";
import { checkForUpdates, FEATURES, gaTerug, kiesProef, startNu, updateSummary } from "../cluster/updates.js";
import { db, setSetting } from "../db.js";
import { regelsVan } from "../gezin/stil.js";
import { gast } from "../groepen/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { techniek as krijgtBericht } from "../meldingen/soorten.js";
import { inEenKeer } from "../momentopname.js";
import { antwoord, klaar, vragen } from "../onderhoud/keuze.js";
import { rolDicht } from "../rechten/index.js";
import { rechtenVan, zetPunt } from "../rechten/lijst.js";
import { logRol, rolMet, rolVan, totFout, zetRol } from "../rechten/stand.js";
import { logSoorten, schrijf } from "../rollen/logboek.js";
import { heeftTweedeStap } from "../security/eisen.js";
import { inPostvak } from "../security/logboek.js";
import { clusterHealth } from "../settingsRoutes.js";
import { OWNER_ID, getUser, listUsers } from "../users.js";
import { backups, controles, gebeurd, HERSTEL, laad, magAntwoorden, openVragen, opnieuw, taken, versie } from "./gezond.js";
import * as s from "./servers.js";
import { DAGEN, gebruikt, grens, GRENZEN, lees, reserveer, technici, technisch, vrij, zetGrens } from "./stand.js";
import { kluisAan, kluisDicht, kluisRonde, maakKluisCode, magKluis, trekKluisIn, zetKluisAan } from "./kluis.js";

export const TECHNIEK_FEATURE = "techniek-v1";
FEATURES.push(TECHNIEK_FEATURE);
krijgtBericht.wie = technici;

const ROL = "techniek", LINK = "instellingen/techniek";
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
export const techniekDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(TECHNIEK_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan daarna." : null);
const naam = (id: number) => getUser(id)?.name ?? "";
const alsDag = (ms: number) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });

logSoorten("mensen", { "techniek-doet": "Technisch beheer", "techniek-grens": "Grens voor het technisch beheer", "techniek-kluis": "Kluis voor het technisch beheer" });
registreerSoort({ id: "veilig.techniek", onderdeel: "cloud", naam: "Wie het technisch beheer doet", uitleg: "Als iemand het technisch beheer van je cloud krijgt of niet meer heeft. Het komt ook altijd in je postvak.",
  doen: (m) => (m.user_id === OWNER_ID ? ["Klopt dit? Dan hoef je niets te doen.", "Klopt het niet? Stop het bij Technisch beheer en wijzig je wachtwoord."] : ["Kijk bij Technisch beheer wat je kunt doen."]), knop: "Naar Technisch beheer" });
registreerSoort({ id: "cloud.techniek", onderdeel: "cloud", naam: "Je technisch beheerder veranderde iets", uitleg: "Aan je servers, de versie of wat je cloud kost. Al het andere staat in het logboek van je cloud.", eigenaar: true,
  doen: ["Je hoeft niets te doen.", "Bij Technisch beheer zie je wat er gebeurde, en kun je het stoppen."], knop: "Naar Technisch beheer" });

// ───────── Wie het doet ─────────

/** Kijkt of er iemand bij kwam of af ging, en zegt dat tegen de eigenaar en tegen diegene. Een nieuwe eigenaar hoort het van iedereen die het al deed. */
export function techniekRonde(nu = Date.now()) {
  if (!runtime.isLeader() || techniekDicht()) return;
  const was = lees<{ van: number; wie: number[] }>("techniek_wie", { van: OWNER_ID, wie: [] }), eerder = was.van === OWNER_ID ? was.wie : [], wie = inEenKeer(technici);
  const bij = wie.filter((id) => !eerder.includes(id)), weg = eerder.filter((id) => !wie.includes(id));
  if (!bij.length && !weg.length && was.van === OWNER_ID) return;
  setSetting("techniek_wie", JSON.stringify({ van: OWNER_ID, wie }));
  const zeg = (aan: number, titel: string, tekst: string, over: number) => { meld(aan, "veilig.techniek", { titel, tekst, link: LINK, sleutel: `techniek:${over}:${nu}` }, nu); void inPostvak(aan, titel, tekst); };
  for (const id of bij) {
    const tot = rechtenVan(id).tot, einde = tot ? `Dat duurt tot en met ${alsDag(tot)}.` : "Dat duurt tot je het stopt.";
    zeg(OWNER_ID, `${naam(id)} doet nu het technisch beheer`, `${einde} Diegene regelt updates, back-ups en servers, en kan nooit bij wat iemand bewaart of bij je sleutels.`, id);
    zeg(id, "Je doet nu het technisch beheer van deze cloud", tot ? `Dat duurt tot en met ${alsDag(tot)}. Je regelt updates, back-ups en servers.` : "Je regelt updates, back-ups en servers.", id);
  }
  for (const id of weg) if (getUser(id)?.status !== "removed") {
    trekKluisIn(id);
    zeg(OWNER_ID, `${naam(id)} doet het technisch beheer niet meer`, "Diegene kan niets meer aan je servers of back-ups doen.", id);
    if (id !== OWNER_ID) zeg(id, "Je doet het technisch beheer niet meer", "De eigenaar stopte het, of de einddatum is voorbij.", id);
  }
  kluisRonde();
}

/** Voor de eigenaar: wie het doet, wie het kan doen, en wat er de laatste tijd gebeurde. */
const voorEigenaar = () => inEenKeer(() => ({
  wie: technici().map((id) => { const r = rechtenVan(id), p = r.punten.find((x) => x.id === "recht-techniek"); return { id, naam: r.naam, tot: r.rol.id === ROL ? r.tot : null, via: r.rol.id === ROL ? null : p?.door === "groep" ? "groep" : "apart", stap: heeftTweedeStap(id) }; }),
  kan: listUsers().filter((u) => !u.owner && u.status === "active" && !gast(u.id) && !regelsVan(u.id) && !technisch(u.id)).map((u) => { const r = rolVan(u.id).rol; return { id: u.id, naam: u.name, rol: r === "lid" ? null : rolMet(r)!.naam }; }),
  laatst: (db.prepare("SELECT at, wie, detail FROM cloud_log WHERE soort = 'techniek-doet' ORDER BY at DESC, id LIMIT 5").all() as { at: number; wie: number; detail: string }[]).map((r) => ({ at: r.at, naam: naam(r.wie), wat: r.detail })),
}));
const geef = (me: number) => ({
  eigenaar: me === OWNER_ID, mag: technisch(me), van: naam(OWNER_ID), dicht: techniekDicht(), grens: { bedrag: grens(), gebruikt: gebruikt(), vrij: vrij(), dagen: DAGEN, keuzes: GRENZEN },
  kluis: { aan: kluisAan(), mag: magKluis(me), dicht: kluisDicht() },
  ...(me === OWNER_ID ? voorEigenaar() : technisch(me) ? { stap: heeftTweedeStap(me), tot: rechtenVan(me).tot } : {}),
});

// ───────── Routes ─────────

const requireTechniek = async (req: FastifyRequest, reply: FastifyReply) => { if (!technisch(persoon(req))) return reply.code(403).send({ error: "Het technisch beheer van deze cloud is niet aan jou gegeven." }); };
const requireStap = async (req: FastifyRequest, reply: FastifyReply) => {
  const me = persoon(req);
  if (me !== OWNER_ID && !heeftTweedeStap(me)) return reply.code(403).send({ error: "Stel eerst een tweede inlogstap in. Dat staat bij Beveiliging.", tweedeStap: true });
};

interface Opdracht { wat: string; server?: string; versie?: string; vraag?: string; soort?: s.Kind; size?: string; schijf?: number | null; bedrag?: number }
interface Gedaan { bericht: string; /** Achter het wat, in het logboek. */ over?: string; /** Dit hoort de eigenaar ook meteen. */ meld?: [titel: string, tekst: string] }

export function techniekRoutes(app: FastifyInstance) {
  void laad();
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : techniekDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const timer = setInterval(() => { try { techniekRonde(); } catch (e) { console.error("technisch beheer:", (e as Error).message); } }, 5 * 60_000);
  timer.unref(); app.addHook("onClose", async () => { clearInterval(timer); });

  app.get("/api/techniek", async (req) => geef(persoon(req)));

  // ───────── De eigenaar kiest ─────────

  app.put<{ Body: { wie: number; tot?: number | null } }>("/api/techniek", { preHandler: requireOwner, schema: { body: object({ wie: integer(1), tot: { type: ["integer", "null"], minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }, ["wie"]) } }, async (req) => {
    const { wie, tot = null } = req.body, dicht = rolDicht(ROL), p = voorEigenaar().kan.find((x) => x.id === wie), mis = totFout(rolMet(ROL)!, tot);
    if (dicht) throw fout(409, dicht);
    if (!p) throw fout(400, "Deze persoon kan het technisch beheer niet doen, of doet het al");
    if (p.rol) throw fout(409, `${p.naam} heeft al de rol ${p.rol}. Zet Technisch beheer er dan bij Rechten apart bij.`);
    if (mis) throw fout(400, mis);
    zetRol(wie, ROL, tot); schrijf(OWNER_ID, { soort: "rol", over: wie, detail: logRol(ROL) }); techniekRonde();
    return geef(OWNER_ID);
  });
  app.delete<{ Params: { wie: number } }>("/api/techniek/:wie", { preHandler: requireOwner, schema: { params: object({ wie: integer(1) }, ["wie"]) } }, async (req) => {
    const { wie } = req.params;
    if (wie === OWNER_ID || !technisch(wie)) throw fout(404, "Deze persoon doet het technisch beheer niet meer");
    if (rolVan(wie).rol === ROL) { zetRol(wie, "lid", null); schrijf(OWNER_ID, { soort: "rol", over: wie, detail: "lid" }); }
    // Kwam het uit een andere rol of een groep, dan geldt een nee voor deze persoon altijd.
    if (technisch(wie)) { zetPunt(wie, "recht-techniek", false); schrijf(OWNER_ID, { soort: "recht-nee", over: wie, detail: "Technisch beheer" }); }
    trekKluisIn(wie);
    techniekRonde();
    return geef(OWNER_ID);
  });
  app.put<{ Body: { bedrag: number } }>("/api/techniek/grens", { preHandler: requireOwner, schema: { body: object({ bedrag: { type: "integer", enum: GRENZEN } }, ["bedrag"]) } }, async (req) => {
    if (req.body.bedrag !== grens()) { zetGrens(req.body.bedrag); schrijf(OWNER_ID, { soort: "techniek-grens" }); }
    return geef(OWNER_ID);
  });
  app.put<{ Body: { aan: boolean } }>("/api/techniek/kluis", { preHandler: requireOwner, schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => {
    const dicht = kluisDicht();
    if (dicht && req.body.aan) throw fout(503, dicht);
    if (req.body.aan !== kluisAan()) { zetKluisAan(req.body.aan); schrijf(OWNER_ID, { soort: "techniek-kluis", detail: req.body.aan ? "aan" : "uit" }); }
    return geef(OWNER_ID);
  });
  app.post<{ Body: { password: string; code?: string } }>("/api/techniek/kluis-code", {
    preHandler: [requireTechniek, requireStap], schema: { body: object({ password: string(1024), code: string(100) }, ["password"]) },
  }, async (req) => {
    metWachtwoord(req)();
    return maakKluisCode(persoon(req));
  });

  // ───────── Wat een beheerder ziet ─────────

  app.get("/api/techniek/beheer", { preHandler: requireTechniek }, async () => {
    const svc = clusterService(), kern = svc?.db ? svc : null, vast = !!kern && beheerd(kern);
    return {
      soort: !kern ? "los" as const : vast ? "beheerd" as const : "eigen" as const, leider: !kern || kern.raft.isLeader(), slaapt: kern?.getSetting("cluster_mode") === "sleeping", herstart: !!bewakingBron.herstart,
      mis: await controles(), versie: versie(kern), vragen: kern ? openVragen(kern) : [], servers: kern ? s.servers(kern) : [], /** Iets anders dan een server dat meebeslist bij een storing. */ stem: !!(kern?.raft.stemtTelefoon || kern?.raft.stemtOpslag), backup: kern ? backups(kern) : null, taken: kern ? taken(kern) : [], gebeurd: kern ? gebeurd(kern) : [],
    };
  });
  const eis = (): ClusterService => {
    const svc = clusterService();
    if (!svc?.db) throw fout(400, "Deze cloud draait op één losse server. Dit kan daar niet.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    return svc;
  };
  app.get<{ Params: { server: string } }>("/api/techniek/groter/:server", { preHandler: requireTechniek, schema: { params: object({ server: string(80) }, ["server"]) } }, async (req) => ({ ...(await s.groterKeuzes(eis(), req.params.server)), vrij: persoon(req) === OWNER_ID ? null : vrij() }));
  app.get<{ Params: { soort: s.Kind } }>("/api/techniek/erbij/:soort", { preHandler: requireTechniek, schema: { params: object({ soort: { type: "string", enum: ["data", "witness"] } }, ["soort"]) } }, async (req) => {
    const { plek, bedrag } = await s.erbij(eis(), req.params.soort); return { plek, bedrag, vrij: persoon(req) === OWNER_ID ? null : vrij() };
  });

  // ───────── Wat een beheerder doet ─────────

  /** Eén regel per handeling. Wie hier iets bij zet, zet de zin voor het logboek bij LOG in web/features/techniek.js. */
  const DOE: Record<string, (b: Opdracht, wie: number, reply: FastifyReply) => Promise<Gedaan> | Gedaan> = {
    kijken: async () => { const svc = eis(); await checkForUpdates(svc, { force: true, alleenKijken: true }); const u = updateSummary(svc); return { bericht: u.available ? `Versie ${u.available} staat klaar.` : u.checkError || "Dit is de nieuwste versie." }; },
    bijwerken: async () => { const svc = eis(), { versie } = await startNu(svc); klaar(svc, "bijwerken:"); return { bericht: `Je servers worden bijgewerkt naar versie ${versie}`, over: versie }; },
    "proef-door": () => { kies("door"); return { bericht: "De nieuwe versie komt nu op alle servers." }; },
    "proef-terug": (_b, wie) => { kies("terug"); return { bericht: "De vorige versie komt terug.", meld: [`${naam(wie)} stopte het proefdraaien`, "Je cloud blijft op de vorige versie."] }; },
    terug: async (b, wie) => { const v = b.versie ?? ""; try { await gaTerug(eis(), v); } catch (e) { throw fout(409, (e as Error).message); } return { bericht: `Je cloud gaat terug naar versie ${v}. Er wordt eerst een back-up gemaakt.`, over: v, meld: [`${naam(wie)} zet een oudere versie terug`, `Je cloud gaat terug naar versie ${v}, na een back-up.`] }; },
    "vraag-ja": (b) => geefAntwoord(b.vraag, true), "vraag-nee": (b) => geefAntwoord(b.vraag, false),
    backup: () => { const svc = eis(); if (!svc.stores.length) throw fout(400, "Deze cloud bewaart nog geen back-ups buiten je server"); if (backups(svc)!.bezig) throw fout(409, "Er wordt al een back-up gemaakt."); createJob(svc, "snapshot", {}); return { bericht: "De back-up wordt gemaakt. Dat duurt meestal een paar minuten." }; },
    test: () => { const svc = eis(); if (lopendeTest(svc.db!)) throw fout(409, "Er loopt al een test."); if (!testNu(svc, "terug")) throw fout(409, "Er is nu geen back-up om te testen."); return { bericht: "De test begint. Je cloud haalt alles terug uit een back-up en kijkt of het klopt." }; },
    "herstart-cloud": (_b, _w, reply) => { herstartCloud(reply); return { bericht: "De cloud start opnieuw. Dat duurt een paar minuten." }; },
    herstart: (b) => { const n = s.herstart(eis(), b.server); return { bericht: `${n} start opnieuw.`, over: n }; },
    hoofd: (b) => { const n = s.hoofd(eis(), b.server); return { bericht: `${n} neemt het over.`, over: n }; },
    vernieuw: (b, wie) => { const n = s.vernieuw(eis(), b.server); return { bericht: `Er komt een nieuwe server voor ${n}. De oude gaat pas weg als die klaar is.`, over: n, meld: [`${naam(wie)} vervangt een server`, `Er komt een nieuwe server voor ${n}, op dezelfde plek. De oude gaat pas weg als die klaar is.`] }; },
    weg: (b, wie) => { const n = s.weg(eis(), b.server); return { bericht: `${n} gaat weg zodra alles ook ergens anders staat.`, over: n, meld: [`${naam(wie)} haalt een server weg`, `${n} gaat weg zodra alles ook ergens anders staat.`] }; },
    erbij: async (b, wie) => { const e = await s.zetErbij(eis(), b.soort ?? "data", b.bedrag, (n) => reserveer(wie, n)), kost = e.bedrag === null ? "" : euro(e.bedrag); return { bericht: `Er komt een server bij in ${e.plek}. Dat duurt meestal een paar minuten.`, over: e.plek, meld: [`${naam(wie)} zet er een server bij`, `In ${e.plek}, voor ${kost} per maand.`] }; },
    groter: async (b, wie) => {
      if (!b.size || b.bedrag === undefined) throw fout(400, "Kies hoe groot de server wordt");
      const g = await s.zetGroter(eis(), b.server, { size: b.size, schijf: b.schijf ?? null, bedrag: b.bedrag }, (n) => reserveer(wie, n)), kost = euro(b.bedrag);
      return { bericht: `${g.naam} wordt groter. Er komt eerst een nieuwe server, en daarna gaat de oude weg.`, over: g.naam, meld: [`${naam(wie)} maakt een server groter`, `${g.naam} kost straks ${kost} per maand. Deze maat blijft voor deze server staan.`] };
    },
    ...Object.fromEntries(HERSTEL.map((h) => [h, async () => { if (!clusterHealth.fix) throw fout(400, "Dit kan niet vanzelf bij deze cloud"); try { return { bericht: await clusterHealth.fix(h) }; } catch (e) { throw fout(502, (e as Error).message); } }])),
  };
  // Opzoeken in deze lijst en nergens anders: een naam die er niet in staat doet dus niets.
  const doen = new Map(Object.entries(DOE));
  const kies = (keuze: "door" | "terug") => { try { kiesProef(eis(), keuze); } catch (e) { throw fout(409, (e as Error).message); } };
  async function geefAntwoord(id: string | undefined, ja: boolean): Promise<Gedaan> {
    const svc = eis(), v = vragen(svc).find((x) => x.id === id && magAntwoorden(x));
    if (!v) throw fout(404, "Deze vraag is al beantwoord, of alleen voor de eigenaar");
    antwoord(svc, v.id, ja);
    if (v.actie === "bijwerken" && ja) { await startNu(svc); klaar(svc, v.id); }
    return { bericht: ja ? "Je cloud gaat het doen." : "Je cloud doet het niet." };
  }

  app.post<{ Body: Opdracht }>("/api/techniek/doe", {
    preHandler: [requireTechniek, requireStap],
    schema: { body: object({ wat: { type: "string", enum: [...doen.keys()] }, server: string(80), versie: string(20), vraag: string(200), soort: { type: "string", enum: ["data", "witness"] }, size: string(80), schijf: { type: ["integer", "null"], minimum: 1, maximum: 100_000 }, bedrag: { type: "number", minimum: 0, maximum: 100_000 } }, ["wat"]) },
  }, async (req, reply) => {
    const wie = persoon(req), { wat } = req.body, doe = doen.get(wat);
    if (typeof doe !== "function") throw fout(400, "Dit kan niet vanzelf bij deze cloud");
    const r = await doe(req.body, wie, reply); opnieuw();
    if (wat !== "kijken") schrijf(wie, { soort: "techniek-doet", over: OWNER_ID, detail: r.over ? `${wat}|${r.over}` : wat });
    if (r.meld && wie !== OWNER_ID) meld(OWNER_ID, "cloud.techniek", { titel: r.meld[0], tekst: r.meld[1], link: LINK });
    return { ok: true, bericht: r.bericht };
  });
}
