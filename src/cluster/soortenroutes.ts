/**
 * Opslag en kosten: per soort gegevens (foto's, mail, bestanden) kiezen of het snel, goedkoop of in het archief staat, met wat elke soort
 * opslag kost, wat de cloud daar verder slim aan doet, en wie wat wanneer veranderde (web/features/opslagsoorten.js). De regels staan in
 * lagen.ts, het uitvoeren in verdelen.ts, de schakelaars in opslag/opties.ts.
 *
 * Instellingen: opslag_soorten, opslag_opties, opslag_vanzelf, opslag_opdracht en opslag_servers (opslag/vanzelf.ts) en opslag_log. Zonder eigen keuze volgt elke soort het profiel.
 */
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { uid } from "../auth.js";
import { db, getSetting, setSetting } from "../db.js";
import { LOG, OPTIE, OPTIES, opties, type Opties } from "../opslag/opties.js";
import { HOEVEEL, ZELF_FEATURE, doetServerMee, leesVanzelf, nuOveral, zetOpdracht, zetServerMee, type Hoeveel, type StandKeuze } from "../opslag/vanzelf.js";
import { beheerd, magAan, vanzelfStand, waaromNiet, zetVanzelf, type Reden } from "../opslag/vanzelfronde.js";
import { getUser } from "../users.js";
import { getAdapter, opslagIds } from "./adapters.js";
import { PROFIELEN } from "./afweging.js";
import { storeOfferId } from "./costs.js";
import { rekenVan } from "./klassekosten.js";
import { DAGEN, GROOT, SOORTEN, STANDAARD, WIJZEN, aanbieder, betaaldeKlasse, klasse, per100, tempoBij, wachtVoor, type Keuze, type Keuzes, type Soort, type Tempo } from "./lagen.js";
import { proefVan } from "./klasseproef.js";
import { noodOverzicht } from "./noodoverzicht.js";
import { OPSLAGPROFIELEN, opslagTrede } from "./opslagprofiel.js";
import { place } from "./places.js";
import { voorkeur } from "./profiel.js";
import { ruimteOveral } from "./ruimtestand.js";
import { runtime } from "./runtime.js";
import type { ClusterService } from "./service.js";
import type { StoreConfig } from "./stores.js";
import { eenKopie, keuzes, profielTempo, tempoSoort } from "./verdelen.js";

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
const KEUZE = object({ wijze: { type: "string", enum: [...WIJZEN] }, dagen: { type: "integer", enum: [...DAGEN] } }, ["wijze", "dagen"]);

/** Wie wat wanneer koos; de laatste twintig. Alleen de keuze zelf: het scherm maakt er een zin van, in de taal van wie kijkt. */
export interface Regel { at: number; door: string; wat: string; naar: string; naam?: string }
export const logboek = (): Regel[] => { try { return JSON.parse(getSetting(LOG) || "[]") as Regel[]; } catch { return []; } };
export function noteerKeuze(wie: number, nieuw: Omit<Regel, "at" | "door">[]) {
  const door = getUser(wie)?.name || getUser(wie)?.address || "";
  if (nieuw.length) setSetting(LOG, JSON.stringify([...nieuw.map((r) => ({ at: Date.now(), door, ...r })), ...logboek()].slice(0, 20)));
}

function plek(s: StoreConfig) {
  const id = aanbieder(s) ?? storeOfferId(s.name, opslagIds()), a = id ? getAdapter(id) : undefined;
  return { bedrijf: a?.name ?? (s.eigen ? `Eigen machine ${s.eigen}` : s.name), plek: a?.storage?.regions.find((r) => r.id === s.region)?.label ?? "", stap: a?.storage?.priceStep ?? null };
}
const tel = (sql: string) => { try { return db.prepare(sql).get() as { aantal: number; bytes: number | null }; } catch { return { aantal: 0, bytes: 0 }; } };

export function soortenRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/opslagsoorten";
  /** Alleen de leider mag schrijven, en alleen als de eigenaar hier zelf over gaat. */
  const mag = (klant = false): ClusterService => {
    const svc = kern();
    if (!svc?.db || !svc.cfg.stores.length) throw fout(400, "Deze cloud heeft geen opslag buiten je server. Er valt dan niets te verdelen.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (!klant && beheerd(svc)) throw fout(409, "Je aanbieder regelt waar je cloud draait.");
    return svc;
  };

  app.get(pad, async (req) => {
    const svc = kern(), slim = opties(getSetting).slim, altijd = { opties: opties(getSetting), log: logboek().slice(0, 5) };
    if (!svc?.db || !svc.cfg.stores.length) return { enabled: false, ...altijd };
    if (beheerd(svc)) return { enabled: false, beheerd: true, vanzelf: vanzelfStand(svc), ...altijd };
    const eigen = keuzes(svc), v = voorkeur(svc), stores = svc.cfg.stores, prijs = (naam: string) => (stores.find((s) => s.name === naam)?.eigen ? 0 : svc.gewonePrijs(naam)), reken = rekenVan(svc);
    // Zonder profiel geldt de standaard, behalve als hij uit staat of het eerst vraagt: dan verandert er in de opslag niets.
    const p = profielTempo(svc), volgt = p !== undefined ? p : ["uit", "vraag"].includes(leesVanzelf(svc)?.stand ?? "") ? null : STANDAARD;
    const bij = (k: Keuze) => per100(eenKopie(svc) ? null : tempoBij(k, volgt), stores, prijs, reken);
    // De goedkope soort is er wel, maar met wat eruit halen kost niet goedkoper. Weten we een prijs niet, dan zeggen we niets.
    const duurder = (s: StoreConfig) => { const t = SOORTEN.map((x) => tempoSoort(svc, x)).find(Boolean) ?? tempoBij({ wijze: "goedkoop", dagen: 90 }, null); return !s.zuinig && !!betaaldeKlasse(s) && reken.scheelt(s, "zuinig", 1e9, t) !== null && !reken.loont(s, 1e9, t); };
    const wacht = (t: Tempo) => ({ gewoon: t.dagen, groot: wachtVoor(t, GROOT, undefined, slim), soms: wachtVoor(t, 0, { laatst: 0, dagen: 3 }, slim), vaak: wachtVoor(t, 0, { laatst: 0, dagen: 10 }, slim) });
    return {
      enabled: true, ...altijd, dagen: DAGEN, profiel: v ? PROFIELEN.find((p) => p.id === v.profiel)?.naam ?? null : OPSLAGPROFIELEN.find((p) => p.trede === opslagTrede(svc))?.naam ?? null, eenKopie: eenKopie(svc) || stores.length < 2, werkopslag: stores.some((s) => s.purpose === "replica"),
      soorten: SOORTEN.map((id) => { const t = tempoSoort(svc, id) ?? null; return { id, ...(eigen?.[id] ?? { wijze: "profiel", dagen: 90 }), geldt: t, wacht: t && wacht(t) }; }),
      wijzen: Object.fromEntries(WIJZEN.map((w) => [w, bij({ wijze: w, dagen: 90 })])),
      opslagen: stores.map((s) => ({ naam: s.name, doel: s.purpose, ...plek(s), prijs: { gewoon: prijs(s.name), zuinig: klasse(s, "zuinig")?.prijs ?? null, archief: klasse(s, "archief")?.prijs ?? null, ophalen: klasse(s, "zuinig")?.ophalen ?? null, uitArchief: klasse(s, "archief")?.ophalen ?? null }, duurder: duurder(s), heeft: { zuinig: !!klasse(s, "zuinig"), archief: !!klasse(s, "archief"), gebouw: s.purpose === "replica" && !!klasse(s, "zuinig")?.gebouw }, proef: proefVan(svc, s) })),
      stand: svc.verdeling, vanzelf: vanzelfStand(svc), nood: noodOverzicht(svc),
      gemeten: tel("SELECT COUNT(*) AS aantal, 0 AS bytes FROM bestand_gebruik").aantal, klein: tel("SELECT COUNT(*) AS aantal, SUM(bytes) AS bytes FROM opslag_klein").aantal,
      vast: db.prepare("SELECT f.id, f.name AS naam, f.is_folder AS map, v.wijze FROM opslag_vast v JOIN files f ON f.id = v.file_id WHERE v.user_id = ? AND f.deleted_at IS NULL ORDER BY f.name LIMIT 50").all(uid(req)),
    };
  });

  app.put<{ Body: Keuzes }>(pad, { schema: { body: object(Object.fromEntries(SOORTEN.map((s) => [s, KEUZE])), [...SOORTEN]) } }, async (req) => {
    const svc = mag();
    const oud = keuzes(svc), anders = SOORTEN.filter((s: Soort) => { const a = oud?.[s] ?? { wijze: "profiel", dagen: 90 }, b = req.body[s]; return a.wijze !== b.wijze || (b.wijze !== "profiel" && b.wijze !== "snel" && a.dagen !== b.dagen); });
    if (!anders.length) return { ok: true };
    setSetting("opslag_soorten", JSON.stringify(Object.fromEntries(SOORTEN.map((s: Soort) => [s, req.body[s]]))));
    noteerKeuze(uid(req), anders.map((s) => ({ wat: s, naar: req.body[s].wijze === "goedkoop" || req.body[s].wijze === "archief" ? `${req.body[s].wijze}:${req.body[s].dagen}` : req.body[s].wijze })));
    nuOveral(svc);
    return { ok: true };
  });

  const NIET: Record<Reden, string> = {
    pakket: "Vanzelf ruimte maken zit niet in je pakket. Je aanbieder kan het aanzetten.",
    prijs: "Ophalen uit deze opslag kan je aanbieder geld kosten. Daarom kan dit hier niet aan.",
    een: "Je koos voor één back-up. Van je servers gaat dan niets af, want er moet altijd een tweede kopie zijn.",
    plek: "Je opslag staat op één plek. Van je servers gaat pas iets af als er een kopie op twee plekken staat.",
    versie: "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.",
  };
  const eisKan = (svc: ClusterService) => { const r = waaromNiet(svc); if (r && !magAan(svc)) throw fout(409, NIET[r]); };
  const eisZelf = () => { if (runtime.featureMissing(ZELF_FEATURE)) throw fout(409, NIET.versie); };
  /** Vanzelf, eerst vragen of niet. Wie het zelf aanzet hoeft niet op een datum te wachten; loopt de bedenktijd al, dan blijft die staan. */
  app.put<{ Body: { stand: StandKeuze } }>(`${pad}/vanzelf`, { schema: { body: object({ stand: { type: "string", enum: ["aan", "vraag", "uit"] } }, ["stand"]) } }, async (req) => {
    const svc = mag(true), { stand } = req.body;
    if (stand === "vraag" && beheerd(svc)) throw fout(409, "Bij jouw cloud kan dit alleen aan of uit.");
    if (leesVanzelf(svc)?.stand === stand) return { ok: true };
    if (stand !== "uit") eisKan(svc);
    if (stand === "vraag") eisZelf();
    zetVanzelf(svc, { stand, vanaf: stand === "aan" ? Date.now() : 0 });
    if (stand !== "aan") zetOpdracht(svc, null); // wat nog liep stopt ook
    noteerKeuze(uid(req), [{ wat: "vanzelf", naar: stand }]);
    nuOveral(svc);
    return { ok: true };
  });

  /** Per server wat eraf is en wat terugkwam; met `kan` ook hoeveel er nu af kan. */
  app.get<{ Querystring: { kan?: string } }>(`${pad}/servers`, async (req) => {
    const svc = kern();
    if (!svc?.db || !svc.cfg.stores.length || beheerd(svc)) return { servers: [] };
    return { servers: await ruimteOveral(svc, req.query.kan === "1") };
  });
  const echt = (svc: ClusterService, id: string) => { const n = svc.nodes("kind = 'data' AND status IN ('syncing','ready')").find((x) => x.id === id); if (!n) throw fout(404, "Deze server is er niet meer."); return n; };
  /** Doet deze server mee, of houdt hij alles op zijn schijf? */
  app.put<{ Body: { id: string; mee: boolean } }>(`${pad}/server`, { schema: { body: object({ id: { type: "string", maxLength: 100 }, mee: { type: "boolean" } }, ["id", "mee"]) } }, async (req) => {
    const svc = mag(), n = echt(svc, req.body.id);
    if (doetServerMee(svc, n.id) === req.body.mee) return { ok: true };
    eisZelf();
    zetServerMee(svc, n.id, req.body.mee, svc.nodes("status IN ('provisioning','syncing','ready')").map((x) => x.id));
    noteerKeuze(uid(req), [{ wat: "server", naar: req.body.mee ? "mee" : "houdt", naam: place(n) }]);
    nuOveral(svc);
    return { ok: true };
  });
  /** Eén keer ruimte maken, op alle servers of op één. Dit verandert niets aan wat je cloud daarna vanzelf doet. */
  app.post<{ Body: { hoeveel: Hoeveel; server?: string } }>(`${pad}/nu`, { schema: { body: object({ hoeveel: { type: "string", enum: [...HOEVEEL] }, server: { type: "string", maxLength: 100 } }, ["hoeveel"]) } }, async (req) => {
    const svc = mag(), { hoeveel, server } = req.body, n = server ? echt(svc, server) : null;
    eisKan(svc); eisZelf();
    if (n && !doetServerMee(svc, n.id)) throw fout(409, "Deze server houdt alles op zijn schijf. Laat hem eerst meedoen.");
    zetOpdracht(svc, { at: Date.now(), hoeveel, server: n?.id ?? null });
    noteerKeuze(uid(req), [{ wat: "nu", naar: hoeveel, ...(n ? { naam: place(n) } : {}) }]);
    nuOveral(svc);
    return { ok: true };
  });

  app.put<{ Body: Partial<Opties> }>(`${pad}/opties`, { schema: { body: object(Object.fromEntries(Object.keys(OPTIES).map((k) => [k, { type: "boolean" }]))) } }, async (req) => {
    const svc = kern(), nu = opties(getSetting), anders = (Object.keys(req.body) as (keyof Opties)[]).filter((k) => req.body[k] !== nu[k]);
    if (svc && !svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (anders.length) { setSetting(OPTIE, JSON.stringify({ ...nu, ...req.body })); noteerKeuze(uid(req), anders.map((k) => ({ wat: k, naar: req.body[k] ? "aan" : "uit" }))); svc?.verdeelNu(); }
    return { ok: true };
  });
}
