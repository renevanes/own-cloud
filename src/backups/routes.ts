/**
 * Het scherm Back-ups: kiezen hoe lang back-ups blijven en in welke soort opslag, losse back-ups maken en vasthouden, en zien wat er staat. Alleen voor de
 * eigenaar. Het rekenen staat in cluster/bewaarschema.ts, het uitvoeren in cluster/uitdunronde.ts en cluster/lossebackups.ts, wat het scherm ziet in overzicht.ts.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { inhoud, vergeetInhoud } from "../cluster/backupkaart.js";
import { UREN, zetSchema, zetUren } from "../cluster/backupkeuzes.js";
import { DAG, KEUZES, KORT, LANG, TREDEN, doetMee, leesSchema } from "../cluster/bewaarschema.js";
import { kan as kanLangslot, MAANDEN, zetLangslot } from "../cluster/langslot.js";
import { HOOGUIT, lijst as losse, losRonde, magWeg, type Los } from "../cluster/lossebackups.js";
import { clusterService } from "../cluster/routes.js";
import { runtime } from "../cluster/runtime.js";
import type { ClusterService } from "../cluster/service.js";
import { kenmerk } from "../cluster/stores.js";
import { FEATURES } from "../cluster/updates.js";
import { weggegooid } from "../cluster/weggegooidronde.js";
import { plekNaam } from "../zekerheid/opslagplek.js";
import { ontdooi } from "./archief.js";
import { lijst, overzicht, voorbeeld } from "./overzicht.js";

export const BACKUPS_FEATURE = "backups-v1";
FEATURES.push(BACKUPS_FEATURE);

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
const getal = (keuzes: readonly number[]) => ({ type: "integer", enum: [...keuzes] });
const SCHEMA = object({ alles: getal(KEUZES.alles), ...Object.fromEntries(TREDEN.map((t) => [t, getal(KEUZES[t])])), kort: { type: "string", enum: [...KORT] }, lang: { type: "string", enum: [...LANG] } }, ["alles", ...TREDEN, "kort", "lang"]);
const PLEK = { type: "string", pattern: "^[0-9a-f]{16}$" }, NAAM = { type: "string", pattern: "^\\d+-\\d+-\\d+$", maxLength: 60 };
/** Hooguit zestien jaar vooruit; langer is "altijd". */
const TOT = integer(0, 7_258_118_400_000), VER = 16 * 366 * DAG;

const beheerd = (svc: ClusterService) => Object.values(svc.cfg.providers).some((p) => p.api);
function eis(schrijf = false): ClusterService {
  const svc = clusterService();
  if (!svc?.db || !svc.stores.length) throw fout(400, "Deze cloud bewaart nog geen back-ups buiten je server");
  if (beheerd(svc)) throw fout(409, "Je aanbieder regelt de back-ups van deze cloud");
  if (schrijf && !svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
  if (schrijf && runtime.featureMissing(BACKUPS_FEATURE)) throw fout(503, "Je servers worden nog bijgewerkt. Probeer het over een paar minuten opnieuw.");
  return svc;
}
const meedoen = (svc: ClusterService, id: string) => { const s = svc.stores.find((x) => kenmerk(x.config) === id); if (!s || !doetMee(s)) throw fout(404, "Deze opslagplaats is er niet, of ruimt zelf op"); return s; };
/** Die van elke maand maakt en haalt je cloud zelf weg. */
const zoek = (svc: ClusterService, id: string): Los => { const r = losse(svc.db!).find((x) => x.id === id && !x.voorNiemand); if (!r) throw fout(404, "Deze losse back-up is er niet meer"); return r; };
function eindDatum(tot: number, nu = Date.now()) {
  if (tot && tot < nu + DAG) throw fout(400, "Kies een einddatum vanaf morgen");
  if (tot > nu + VER) throw fout(400, "Kies een einddatum binnen zestien jaar, of bewaar hem altijd");
  return tot;
}
/** Tot wanneer er ergens een slot op zit. */
const slotTot = (r: Los) => Math.max(0, ...Object.values(r.plekken).filter((p) => p.stand === "klaar" || p.stand === "dicht").map((p) => p.slotTot ?? 0));

export function backupsRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);

  app.get("/api/backups", async () => {
    const svc = clusterService();
    if (!svc?.db || !svc.stores.length) return { enabled: false };
    return beheerd(svc) ? { enabled: false, beheerd: true, weggegooid: weggegooid(svc, plekNaam(svc)) } : overzicht(svc);
  });
  app.get<{ Querystring: { voor?: number; alleen?: "ouder" | "los"; plek?: string } }>("/api/backups/lijst", { schema: { querystring: object({ voor: integer(1), alleen: { type: "string", enum: ["ouder", "los"] }, plek: PLEK }) } }, async (req) => lijst(eis(), req.query));
  app.post<{ Body: { schema: unknown; plek?: string } }>("/api/backups/voorbeeld", { schema: { body: object({ schema: SCHEMA, plek: PLEK }, ["schema"]) } }, async (req) => voorbeeld(eis(), leesSchema(req.body.schema)!, req.body.plek ?? null));

  app.put("/api/backups/schema", { schema: { body: SCHEMA } }, async (req) => { zetSchema(eis(true), leesSchema(req.body)!, null); return { ok: true }; });
  app.put<{ Params: { plek: string } }>("/api/backups/schema/:plek", { schema: { body: SCHEMA } }, async (req) => { const svc = eis(true); meedoen(svc, req.params.plek); zetSchema(svc, leesSchema(req.body)!, req.params.plek); return { ok: true }; });
  app.delete<{ Params: { plek: string } }>("/api/backups/schema/:plek", async (req) => { const svc = eis(true); meedoen(svc, req.params.plek); zetSchema(svc, null, req.params.plek); return { ok: true }; });
  app.put<{ Body: { uren: number } }>("/api/backups/uren", { schema: { body: object({ uren: getal([0, ...UREN]) }, ["uren"]) } }, async (req) => { zetUren(eis(true), req.body.uren || null); return { ok: true }; });
  /** Elke maand een back-up die niemand kan openen (cluster/langslot.ts). */
  app.put<{ Body: { maanden: number } }>("/api/backups/langslot", { schema: { body: object({ maanden: getal(MAANDEN) }, ["maanden"]) } }, async (req) => {
    const svc = eis(true); if (!kanLangslot()) throw fout(503, "Je servers worden nog bijgewerkt. Probeer het over een paar minuten opnieuw.");
    zetLangslot(svc, req.body.maanden); return { ok: true };
  });

  app.post<{ Body: { naam: string; reden?: string; tot?: number; laag?: Los["laag"]; slot?: boolean; plekken: string[]; bron?: string } }>("/api/backups/los", {
    schema: { body: object({ naam: { ...string(80), minLength: 1 }, reden: string(500), tot: TOT, laag: { type: "string", enum: [...LANG] }, slot: { type: "boolean" }, plekken: { ...list(PLEK, 20), minItems: 1 }, bron: NAAM }, ["naam", "plekken"]) },
  }, async (req) => {
    const svc = eis(true), b = req.body, naam = b.naam.trim(), nu = Date.now(), tot = eindDatum(b.tot ?? 0), er = losse(svc.db!).filter((r) => !r.voorNiemand), noem = plekNaam(svc);
    if (!naam) throw fout(400, "Geef deze back-up een naam");
    if (b.slot && !tot) throw fout(400, "Op slot zetten kan alleen met een einddatum");
    if (er.length >= HOOGUIT) throw fout(409, `Je hebt al ${HOOGUIT} losse back-ups. Haal er eerst een weg.`);
    const plekken = [...new Set(b.plekken)].map((id) => { const s = svc.stores.find((x) => kenmerk(x.config) === id); if (!s || s.purpose !== "backup") throw fout(404, "Deze opslagplaats is er niet, of is geen back-up"); return { id, s }; });
    if (b.bron) {
      if (er.some((r) => r.bestand === b.bron || r.bron === b.bron)) throw fout(409, "Deze back-up houd je al vast");
      const staan = (await Promise.all(svc.stores.map((s) => inhoud(svc, s).then((i) => i.stukken, () => [])))).flat().filter((x) => x.naam === b.bron);
      if (!staan.length) throw fout(404, "Deze back-up staat er niet meer");
      if (staan.every((x) => x.laag === "archief")) throw fout(409, "Deze back-up staat in het archief. Haal hem daar eerst uit.");
    }
    const id = crypto.randomUUID();
    svc.db!.prepare("INSERT INTO losse_backups (id, naam, reden, door, gevraagd, bron, tot, laag, slot, plekken) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, naam, (b.reden ?? "").trim(), uid(req), nu, b.bron ?? "", tot, b.laag ?? "gewoon", b.slot ? 1 : 0, JSON.stringify(Object.fromEntries(plekken.map((p) => [p.id, { naam: p.s.name, stand: "wacht" }]))));
    if (b.bron) svc.manifestDirty = true; // ook wie met zijn eigen sleutel opruimt weet dan meteen dat deze blijft
    void losRonde(svc).catch((e: Error) => console.error("losse back-ups:", e.message)); // meteen, niet pas bij de volgende ronde
    return { ok: true, id, plekken: plekken.map((p) => noem(p.s.name).naam) };
  });
  app.patch<{ Params: { id: string }; Body: { naam?: string; reden?: string; tot?: number } }>("/api/backups/los/:id", { schema: { body: object({ naam: { ...string(80), minLength: 1 }, reden: string(500), tot: TOT }) } }, async (req) => {
    const svc = eis(true), r = zoek(svc, req.params.id), b = req.body; if (magWeg(r)) throw fout(409, "Deze losse back-up wordt al weggehaald");
    const tot = b.tot === undefined || b.tot === r.tot ? r.tot : eindDatum(b.tot); if (tot && tot < slotTot(r)) throw fout(409, "Deze back-up staat langer op slot. Eerder weghalen kan niet.");
    svc.db!.prepare("UPDATE losse_backups SET naam = ?, reden = ?, tot = ? WHERE id = ?").run(b.naam?.trim() || r.naam, (b.reden ?? r.reden).trim(), tot, r.id); return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/backups/los/:id", async (req) => {
    const svc = eis(true), r = zoek(svc, req.params.id); if (slotTot(r) > Date.now()) throw fout(409, "Deze back-up staat op slot. Hij kan pas weg na zijn einddatum.");
    svc.db!.prepare("UPDATE losse_backups SET weg = ? WHERE id = ?").run(Date.now(), r.id); void losRonde(svc).catch((e: Error) => console.error("losse back-ups:", e.message)); return { ok: true };
  });

  app.post<{ Body: { plek: string; naam: string } }>("/api/backups/ontdooi", { schema: { body: object({ plek: PLEK, naam: NAAM }, ["plek", "naam"]) } }, async (req) => {
    if (!(await ontdooi(eis(true), req.body.plek, req.body.naam))) throw fout(404, "Deze back-up staat daar niet in het archief"); return { ok: true };
  });
  app.post("/api/backups/ververs", async () => { vergeetInhoud(eis()); return { ok: true }; });
}
