/** Het prikbord en de vaste gegevens van het gezin: huisarts, school, wifi, verzekering. Sommige gegevens zijn alleen voor ouders. */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { db } from "../db.js";
import { meld } from "../meldingen/index.js";
import { DAG_PATROON, dagVan, fout, gezinSetup, netjes, thuis, type Thuis } from "./basis.js";

const MAX = 200;
export const SOORTEN = ["zorg", "school", "huis", "verzekering", "club", "anders"] as const;
interface Gegeven { id: string; soort: string; naam: string; waarde: string; notitie: string; ouders: number }
export const briefjes = (t: Pick<Thuis, "id" | "leden">, aantal = MAX) => (db.prepare("SELECT id,tekst,door,tot,gemaakt FROM prikbord WHERE user_id=? AND (tot IS NULL OR tot>=?) ORDER BY gemaakt DESC, id LIMIT ?").all(t.id, dagVan(), aantal) as { id: string; tekst: string; door: number; tot: string | null; gemaakt: number }[])
  .map((b) => ({ ...b, van: t.leden.find((l) => l.id === b.door)?.naam ?? "" }));

export function prikbordRoutes(app: FastifyInstance) {
  gezinSetup(app);
  const vol = (tabel: "prikbord" | "gezin_gegevens", groep: number) => { if ((db.prepare(`SELECT COUNT(*) FROM ${tabel} WHERE user_id=?`).pluck().get(groep) as number) >= MAX) throw fout(400, "Het is vol. Haal eerst iets weg."); };
  const tekstVan = (s: string) => { const t = s.normalize("NFC").replace(/\r/g, "").trim().slice(0, 1000); if (!t) throw fout(400, "Schrijf eerst iets op"); return t; };
  const tot = { ...DAG_PATROON, type: ["string", "null"] };
  app.get("/api/gezin/prikbord", async (req) => { const t = thuis(req); return { ik: t.ik, ouder: t.ouder, briefjes: briefjes(t) }; });
  app.post<{ Body: { tekst: string; tot?: string | null } }>("/api/gezin/prikbord", { schema: { body: object({ tekst: string(1000), tot }, ["tekst"]) } }, async (req) => {
    const t = thuis(req), tekst = tekstVan(req.body.tekst), nr = crypto.randomUUID(); 
    db.prepare("DELETE FROM prikbord WHERE user_id=? AND tot<?").run(t.id, dagVan()); vol("prikbord", t.id);
    db.prepare("INSERT INTO prikbord VALUES (?,?,?,?,?,?)").run(nr, t.id, tekst, t.ik, req.body.tot ?? null, Date.now());
    const naam = t.leden.find((l) => l.id === t.ik)!.naam;
    for (const l of t.leden) if (l.id !== t.ik) meld(l.id, "gezin.prikbord", { titel: `${naam} hing een briefje op`, tekst: tekst.slice(0, 200), link: "thuis/prikbord", sleutel: `prik:${nr}` });
    return { id: nr };
  });
  /** Je eigen briefje, of als ouder dat van een ander. */
  const briefje = (t: Thuis, nr: string) => {
    const b = db.prepare("SELECT id,door FROM prikbord WHERE id=? AND user_id=?").get(nr, t.id) as { id: string; door: number } | undefined;
    if (!b) throw fout(404, "Dit briefje hangt er niet meer");
    if (b.door !== t.ik && !t.ouder) throw fout(403, "Dit briefje is van een ander");
    return b;
  };
  app.patch<{ Params: { id: string }; Body: { tekst?: string; tot?: string | null } }>("/api/gezin/prikbord/:id", { schema: { body: object({ tekst: string(1000), tot }) } }, async (req) => {
    const b = briefje(thuis(req), req.params.id);
    if (req.body.tekst !== undefined) db.prepare("UPDATE prikbord SET tekst=? WHERE id=?").run(tekstVan(req.body.tekst), b.id);
    if (req.body.tot !== undefined) db.prepare("UPDATE prikbord SET tot=? WHERE id=?").run(req.body.tot, b.id);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/gezin/prikbord/:id", async (req) => { db.prepare("DELETE FROM prikbord WHERE id=?").run(briefje(thuis(req), req.params.id).id); return { ok: true }; });

  // ───────── Vaste gegevens ─────────
  const velden = { soort: { type: "string", enum: SOORTEN }, naam: string(120), waarde: string(500), notitie: string(2000), ouders: { type: "boolean" } };
  type Body = { soort?: string; naam?: string; waarde?: string; notitie?: string; ouders?: boolean };
  const gegeven = (t: Thuis, nr: string) => { const g = db.prepare("SELECT id,soort,naam,waarde,notitie,ouders FROM gezin_gegevens WHERE id=? AND user_id=?").get(nr, t.id) as Gegeven | undefined; if (!g || g.ouders && !t.ouder) throw fout(404, "Dit staat er niet meer bij"); return g; };
  const net = (t: Thuis, b: Body, oud?: Gegeven) => {
    const r = { soort: b.soort ?? oud?.soort ?? "anders", naam: b.naam === undefined ? oud?.naam ?? "" : netjes(b.naam, 120), waarde: b.waarde === undefined ? oud?.waarde ?? "" : netjes(b.waarde, 500), notitie: (b.notitie ?? oud?.notitie ?? "").trim(), ouders: b.ouders === undefined ? oud?.ouders ?? 0 : Number(b.ouders) };
    if (!r.naam) throw fout(400, "Vul een naam in");
    if (r.ouders && !t.ouder) throw fout(403, "Dit kan alleen een ouder");
    return r;
  };
  app.get("/api/gezin/gegevens", async (req) => { const t = thuis(req); return { ouder: t.ouder, items: (db.prepare(`SELECT id,soort,naam,waarde,notitie,ouders FROM gezin_gegevens WHERE user_id=? ${t.ouder ? "" : "AND ouders=0"} ORDER BY naam COLLATE NOCASE`).all(t.id) as Gegeven[]).map((g) => ({ ...g, ouders: !!g.ouders })) }; });
  app.post<{ Body: Body }>("/api/gezin/gegevens", { schema: { body: object(velden, ["naam"]) } }, async (req) => {
    const t = thuis(req), r = net(t, req.body), nr = crypto.randomUUID(); vol("gezin_gegevens", t.id);
    db.prepare("INSERT INTO gezin_gegevens VALUES (?,?,?,?,?,?,?,?)").run(nr, t.id, r.soort, r.naam, r.waarde, r.notitie, r.ouders, Date.now()); return { id: nr };
  });
  app.patch<{ Params: { id: string }; Body: Body }>("/api/gezin/gegevens/:id", { schema: { body: object(velden) } }, async (req) => {
    const t = thuis(req), g = gegeven(t, req.params.id), r = net(t, req.body, g);
    db.prepare("UPDATE gezin_gegevens SET soort=?,naam=?,waarde=?,notitie=?,ouders=?,gewijzigd=? WHERE id=?").run(r.soort, r.naam, r.waarde, r.notitie, r.ouders, Date.now(), g.id); return { id: g.id };
  });
  app.delete<{ Params: { id: string } }>("/api/gezin/gegevens/:id", async (req) => { db.prepare("DELETE FROM gezin_gegevens WHERE id=?").run(gegeven(thuis(req), req.params.id).id); return { ok: true }; });
}
