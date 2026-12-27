/**
 * Soorten opslag: per soort gegevens (foto's, mail, bestanden) kiezen of het snel, goedkoop of in het archief staat, met wat elke soort
 * opslag kost, wat de cloud daar verder slim aan doet, en wie wat wanneer veranderde (web/features/opslagsoorten.js). De regels staan in
 * lagen.ts, het uitvoeren in verdelen.ts, de schakelaars in opslag/opties.ts.
 *
 * Instellingen: opslag_soorten, opslag_opties en opslag_log. Zonder eigen keuze volgt elke soort het profiel.
 */
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { uid } from "../auth.js";
import { db, getSetting, setSetting } from "../db.js";
import { LOG, OPTIE, OPTIES, opties, type Opties } from "../opslag/opties.js";
import { getUser } from "../users.js";
import { getAdapter } from "./adapters.js";
import { PROFIELEN } from "./afweging.js";
import { storeOfferId } from "./costs.js";
import { DAGEN, GROOT, SOORTEN, WIJZEN, aanbieder, klasse, per100, tempoBij, wachtdagen, type Keuze, type Keuzes, type Soort } from "./lagen.js";
import { voorkeur } from "./profiel.js";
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
  const id = aanbieder(s) ?? storeOfferId(s.name, ["scaleway", "upcloud", "hetzner", "exoscale", "ovh", "aws", "google"]), a = id ? getAdapter(id) : undefined;
  return { bedrijf: a?.name ?? (s.eigen ? `Eigen machine ${s.eigen}` : s.name), plek: a?.storage?.regions.find((r) => r.id === s.region)?.label ?? "", stap: a?.storage?.priceStep ?? null };
}
const tel = (sql: string) => { try { return db.prepare(sql).get() as { aantal: number; bytes: number | null }; } catch { return { aantal: 0, bytes: 0 }; } };

export function soortenRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/opslagsoorten";
  const beheerd = (svc: ClusterService) => Object.values(svc.cfg.providers).some((p) => p.api);

  app.get(pad, async (req) => {
    const svc = kern(), slim = opties(getSetting).slim, altijd = { opties: opties(getSetting), log: logboek().slice(0, 5) };
    if (!svc?.db || !svc.cfg.stores.length) return { enabled: false, ...altijd };
    if (beheerd(svc)) return { enabled: false, beheerd: true, ...altijd };
    const eigen = keuzes(svc), v = voorkeur(svc), stores = svc.cfg.stores, prijs = (naam: string) => (stores.find((s) => s.name === naam)?.eigen ? 0 : svc.gewonePrijs(naam));
    const bij = (k: Keuze) => per100(eenKopie(svc) ? null : tempoBij(k, profielTempo(svc) ?? null), stores, prijs);
    const wacht = (d: number) => ({ gewoon: d, groot: wachtdagen(d, GROOT, undefined, slim), soms: wachtdagen(d, 0, { laatst: 0, dagen: 3 }, slim), vaak: wachtdagen(d, 0, { laatst: 0, dagen: 10 }, slim) });
    return {
      enabled: true, ...altijd, dagen: DAGEN, profiel: v ? PROFIELEN.find((p) => p.id === v.profiel)?.naam ?? null : null, eenKopie: eenKopie(svc) || stores.length < 2, werkopslag: stores.some((s) => s.purpose === "replica"),
      soorten: SOORTEN.map((id) => { const t = tempoSoort(svc, id) ?? null; return { id, ...(eigen?.[id] ?? { wijze: "profiel", dagen: 90 }), geldt: t, wacht: t && wacht(t.dagen) }; }),
      wijzen: Object.fromEntries(WIJZEN.map((w) => [w, bij({ wijze: w, dagen: 90 })])),
      opslagen: stores.map((s) => ({ naam: s.name, doel: s.purpose, ...plek(s), prijs: { gewoon: prijs(s.name), zuinig: klasse(s, "zuinig")?.prijs ?? null, archief: klasse(s, "archief")?.prijs ?? null }, heeft: { zuinig: !!klasse(s, "zuinig"), archief: !!klasse(s, "archief") } })),
      stand: svc.verdeling,
      gemeten: tel("SELECT COUNT(*) AS aantal, 0 AS bytes FROM bestand_gebruik").aantal, klein: tel("SELECT COUNT(*) AS aantal, SUM(bytes) AS bytes FROM opslag_klein").aantal,
      vast: db.prepare("SELECT f.id, f.name AS naam, f.is_folder AS map, v.wijze FROM opslag_vast v JOIN files f ON f.id = v.file_id WHERE v.user_id = ? AND f.deleted_at IS NULL ORDER BY f.name LIMIT 50").all(uid(req)),
    };
  });

  app.put<{ Body: Keuzes }>(pad, { schema: { body: object(Object.fromEntries(SOORTEN.map((s) => [s, KEUZE])), [...SOORTEN]) } }, async (req) => {
    const svc = kern();
    if (!svc?.db) throw fout(400, "Deze cloud heeft geen opslag buiten je server. Er valt dan niets te verdelen.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (beheerd(svc)) throw fout(409, "Je aanbieder regelt waar je cloud draait.");
    const oud = keuzes(svc), anders = SOORTEN.filter((s: Soort) => { const a = oud?.[s] ?? { wijze: "profiel", dagen: 90 }, b = req.body[s]; return a.wijze !== b.wijze || (b.wijze !== "profiel" && b.wijze !== "snel" && a.dagen !== b.dagen); });
    if (!anders.length) return { ok: true };
    setSetting("opslag_soorten", JSON.stringify(Object.fromEntries(SOORTEN.map((s: Soort) => [s, req.body[s]]))));
    noteerKeuze(uid(req), anders.map((s) => ({ wat: s, naar: req.body[s].wijze === "goedkoop" || req.body[s].wijze === "archief" ? `${req.body[s].wijze}:${req.body[s].dagen}` : req.body[s].wijze })));
    svc.verdeelNu();
    return { ok: true };
  });

  app.put<{ Body: Partial<Opties> }>(`${pad}/opties`, { schema: { body: object(Object.fromEntries(Object.keys(OPTIES).map((k) => [k, { type: "boolean" }]))) } }, async (req) => {
    const svc = kern(), nu = opties(getSetting), anders = (Object.keys(req.body) as (keyof Opties)[]).filter((k) => req.body[k] !== nu[k]);
    if (svc && !svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (anders.length) { setSetting(OPTIE, JSON.stringify({ ...nu, ...req.body })); noteerKeuze(uid(req), anders.map((k) => ({ wat: k, naar: req.body[k] ? "aan" : "uit" }))); svc?.verdeelNu(); }
    return { ok: true };
  });
}
