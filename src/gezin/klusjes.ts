/**
 * Klusjes die vanzelf rouleren, en zakgeld. Met meer mensen bij een klusje schuift de beurt elke week door. Een beloning (geld of
 * sterren) komt er pas bij als een ouder het klusje goedkeurt. Zakgeld is alleen een boekje: er gaat nergens echt geld heen.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { meld } from "../meldingen/index.js";
import { DAG_PATROON, dagVan, fout, gezinDicht, gezinSetup, ledenLijst, maandag, netjes, ouder, plus, thuis, weekdag, type Thuis } from "./basis.js";

const MAX = 100;
export const RITMES = ["dag", "week", "eens"] as const;
interface Klus { id: string; user_id: number; naam: string; ritme: (typeof RITMES)[number]; dagen: string; wie: string; start: string; centen: number; sterren: number }
interface Gedaan { klus_id: string; dag: string; wie: number; goed: number }
export interface Beurt { id: string; naam: string; ritme: string; dag: string; wie: number | null; klaar: boolean; wacht: boolean; door: number | null; centen: number; sterren: number }

/** Wie er deze week aan de beurt is. Wie niet meer in het gezin zit, wordt overgeslagen. */
export function beurtVan(wie: number[], start: string, dag: string): number | null {
  if (!wie.length) return null;
  const weken = Math.round((Date.parse(maandag(dag)) - Date.parse(maandag(start))) / (7 * 864e5));
  return wie[((weken % wie.length) + wie.length) % wie.length];
}
const geldig = (k: Klus, leden: Set<number>) => (JSON.parse(k.wie) as number[]).filter((w) => leden.has(w));
/** Wat er op deze dag te doen is. Een klusje voor de hele week staat er elke dag tot het klaar is, een eenmalig klusje ook. */
export function klusjesOp(t: Pick<Thuis, "id" | "leden">, dag: string): Beurt[] {
  const leden = new Set(t.leden.map((l) => l.id)), gedaan = db.prepare("SELECT klus_id,dag,wie,goed FROM klus_gedaan WHERE klus_id=? AND dag=?");
  return (db.prepare("SELECT * FROM klusjes WHERE user_id=? ORDER BY gemaakt, id").all(t.id) as Klus[]).flatMap((k) => {
    if (dag < k.start || k.ritme === "dag" && !(JSON.parse(k.dagen) as number[]).includes(weekdag(dag))) return [];
    const sleutel = k.ritme === "dag" ? dag : k.ritme === "week" ? maandag(dag) : k.start, g = gedaan.get(k.id, sleutel) as Gedaan | undefined;
    if (k.ritme === "eens" && g?.goed && g && dag > dagVan()) return [];
    return [{ id: k.id, naam: k.naam, ritme: k.ritme, dag: sleutel, wie: beurtVan(geldig(k, leden), k.start, dag), klaar: !!g, wacht: !!g && !g.goed, door: g?.wie ?? null, centen: k.centen, sterren: k.sterren }];
  });
}
const boek = (groep: number, wie: number, centen: number, sterren: number, wat: string, door: number, at = Date.now()) =>
  db.prepare("INSERT INTO zakgeld (id,user_id,wie,centen,sterren,wat,door,at) VALUES (?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), groep, wie, centen, sterren, wat, door, at);
export const saldoVan = (groep: number, wie: number) => db.prepare("SELECT COALESCE(SUM(centen),0) AS centen, COALESCE(SUM(sterren),0) AS sterren FROM zakgeld WHERE user_id=? AND wie=?").get(groep, wie) as { centen: number; sterren: number };

/** Een klusje is klaar. Met een beloning wacht het op een ouder, behalve als die het zelf afvinkt. */
export function vinkKlusAf(t: Pick<Thuis, "id" | "leden" | "ik">, k: Beurt, wie: number, doorOuder: boolean) {
  const loont = k.centen > 0 || k.sterren > 0, goed = doorOuder || !loont, naam = t.leden.find((l) => l.id === wie)?.naam ?? "";
  db.transaction(() => {
    const r = db.prepare("INSERT OR IGNORE INTO klus_gedaan VALUES (?,?,?,?,?,?)").run(k.id, k.dag, t.id, wie, goed ? 1 : 0, Date.now());
    if (r.changes && goed && loont && wie !== t.ik) boek(t.id, wie, k.centen, k.sterren, k.naam, t.ik);
    if (r.changes && !goed) for (const o of t.leden) if (o.ouder) meld(o.id, "gezin.klus", { titel: `${naam} heeft een klusje klaar`, tekst: k.naam, link: "thuis/klusjes", sleutel: `klus:${k.id}:${k.dag}` });
  })();
}

/** Het vaste zakgeld. Was de cloud een tijd uit, dan komt elke gemiste week er alsnog bij. */
export function zakgeldRonde(vandaag = dagVan()) {
  if (!runtime.isLeader() || gezinDicht()) return;
  for (const v of db.prepare("SELECT * FROM zakgeld_vast WHERE volgende<=? AND centen>0").all(vandaag) as { user_id: number; wie: number; centen: number; volgende: string }[]) {
    if (!ledenLijst(v.user_id).some((l) => l.id === v.wie)) continue;
    let d = v.volgende, n = 0;
    db.transaction(() => {
      for (; d <= vandaag && n < 60; d = plus(d, 7), n++) boek(v.user_id, v.wie, v.centen, 0, "Zakgeld", 0, Date.parse(`${d}T08:00:00Z`));
      db.prepare("UPDATE zakgeld_vast SET volgende=? WHERE user_id=? AND wie=?").run(d, v.user_id, v.wie);
    })();
    meld(v.wie, "gezin.zakgeld", { titel: "Je zakgeld staat erbij", link: "thuis/zakgeld", eigen: true, sleutel: `zakgeld:${v.volgende}` });
  }
}

export function klusRoutes(app: FastifyInstance) {
  gezinSetup(app);
  const bedrag = { type: "integer", minimum: 0, maximum: 100_000 };
  const velden = { naam: string(120), ritme: { type: "string", enum: RITMES }, dagen: { type: "array", maxItems: 7, uniqueItems: true, items: { type: "integer", minimum: 0, maximum: 6 } }, wie: { type: "array", maxItems: 30, uniqueItems: true, items: integer(1) }, start: DAG_PATROON, centen: bedrag, sterren: { ...bedrag, maximum: 100 } };
  type Body = { naam?: string; ritme?: Klus["ritme"]; dagen?: number[]; wie?: number[]; start?: string; centen?: number; sterren?: number };
  const mijn = (groep: number, nr: string) => { const k = db.prepare("SELECT * FROM klusjes WHERE id=? AND user_id=?").get(nr, groep) as Klus | undefined; if (!k) throw fout(404, "Dit klusje bestaat niet meer"); return k; };
  const lid = (t: Thuis, wie: number) => { const l = t.leden.find((x) => x.id === wie); if (!l) throw fout(400, "Deze persoon zit niet in je gezin"); return l; };
  function net(t: Thuis, b: Body, oud?: Klus) {
    const r = { naam: b.naam === undefined ? oud?.naam ?? "" : netjes(b.naam, 120), ritme: b.ritme ?? oud?.ritme ?? "week", dagen: b.dagen ?? (oud ? JSON.parse(oud.dagen) as number[] : []), wie: b.wie ?? (oud ? JSON.parse(oud.wie) as number[] : []), start: b.start ?? oud?.start ?? dagVan(), centen: b.centen ?? oud?.centen ?? 0, sterren: b.sterren ?? oud?.sterren ?? 0 };
    if (!r.naam) throw fout(400, "Geef het klusje een naam");
    if (r.ritme === "dag" && !r.dagen.length) throw fout(400, "Kies op welke dagen");
    if (b.wie) for (const w of b.wie) lid(t, w);
    return r;
  }
  const alles = (t: Thuis, dag: string) => ({
    dag, ouder: t.ouder, leden: t.leden, klusjes: klusjesOp(t, dag),
    // Wat nog op goedkeuring wacht, ook van eerdere dagen.
    wacht: t.ouder ? db.prepare("SELECT g.klus_id AS id, g.dag, g.wie, k.naam, k.centen, k.sterren FROM klus_gedaan g JOIN klusjes k ON k.id=g.klus_id WHERE g.user_id=? AND g.goed=0 ORDER BY g.at").all(t.id) : [],
  });
  const dagUit = (req: { query: unknown }) => (req.query as { dag?: string }).dag ?? dagVan();
  const qs = { querystring: object({ dag: DAG_PATROON, gezin: string(20) }) };

  app.get("/api/gezin/klusjes", { schema: qs }, async (req) => alles(thuis(req), dagUit(req)));
  app.get("/api/gezin/klusjes/alle", async (req) => (db.prepare("SELECT * FROM klusjes WHERE user_id=? ORDER BY gemaakt, id").all(thuis(req).id) as Klus[]).map(({ user_id: _, ...k }) => ({ ...k, dagen: JSON.parse(k.dagen), wie: JSON.parse(k.wie) })));
  app.post<{ Body: Body }>("/api/gezin/klusjes", { schema: { body: object(velden, ["naam"]) } }, async (req) => {
    const t = ouder(req), r = net(t, req.body), nr = crypto.randomUUID();
    if ((db.prepare("SELECT COUNT(*) FROM klusjes WHERE user_id=?").pluck().get(t.id) as number) >= MAX) throw fout(400, `Je kunt hooguit ${MAX} klusjes maken`);
    db.prepare("INSERT INTO klusjes VALUES (?,?,?,?,?,?,?,?,?,?)").run(nr, t.id, r.naam, r.ritme, JSON.stringify(r.dagen), JSON.stringify(r.wie), r.start, r.centen, r.sterren, Date.now());
    return { id: nr };
  });
  app.patch<{ Params: { id: string }; Body: Body }>("/api/gezin/klusjes/:id", { schema: { body: object(velden) } }, async (req) => {
    const t = ouder(req), k = mijn(t.id, req.params.id), r = net(t, req.body, k);
    db.prepare("UPDATE klusjes SET naam=?,ritme=?,dagen=?,wie=?,start=?,centen=?,sterren=? WHERE id=?").run(r.naam, r.ritme, JSON.stringify(r.dagen), JSON.stringify(r.wie), r.start, r.centen, r.sterren, k.id);
    return { id: k.id };
  });
  app.delete<{ Params: { id: string } }>("/api/gezin/klusjes/:id", async (req) => { const k = mijn(ouder(req).id, req.params.id); db.transaction(() => { db.prepare("DELETE FROM klus_gedaan WHERE klus_id=?").run(k.id); db.prepare("DELETE FROM klusjes WHERE id=?").run(k.id); })(); return { ok: true }; });

  /** Klaar, of toch niet. Een kind vinkt af namens zichzelf; een ouder namens wie aan de beurt is, en keurt het meteen goed. */
  app.post<{ Params: { id: string }; Body: { dag: string; klaar: boolean } }>("/api/gezin/klusjes/:id/klaar", { schema: { body: object({ dag: DAG_PATROON, klaar: { type: "boolean" } }, ["dag", "klaar"]) } }, async (req) => {
    const t = thuis(req), k = mijn(t.id, req.params.id), { dag, klaar } = req.body, b = klusjesOp(t, dag).find((x) => x.id === k.id);
    if (!b) throw fout(400, "Dit klusje is er die dag niet");
    if (!klaar) {
      const g = db.prepare("SELECT * FROM klus_gedaan WHERE klus_id=? AND dag=?").get(k.id, b.dag) as Gedaan | undefined;
      if (g && !t.ouder && g.wie !== t.ik) throw fout(403, "Dit heeft een ander afgevinkt");
      if (g?.goed && (k.centen || k.sterren)) throw fout(409, "De beloning is al gegeven. Een ouder kan die bij Zakgeld weer afboeken.");
      db.prepare("DELETE FROM klus_gedaan WHERE klus_id=? AND dag=?").run(k.id, b.dag); return alles(t, dag);
    }
    vinkKlusAf(t, b, t.ouder ? b.wie ?? t.ik : t.ik, t.ouder);
    return alles(t, dag);
  });
  app.post<{ Params: { id: string }; Body: { dag: string; goed: boolean } }>("/api/gezin/klusjes/:id/keur", { schema: { body: object({ dag: DAG_PATROON, goed: { type: "boolean" } }, ["dag", "goed"]) } }, async (req) => {
    const t = ouder(req), k = mijn(t.id, req.params.id), { dag, goed } = req.body;
    db.transaction(() => {
      const g = db.prepare(goed ? "UPDATE klus_gedaan SET goed=1 WHERE klus_id=? AND dag=? AND goed=0 RETURNING *" : "DELETE FROM klus_gedaan WHERE klus_id=? AND dag=? AND goed=0 RETURNING *").get(k.id, dag) as Gedaan | undefined;
      if (!g) throw fout(409, "Dit is al gedaan");
      if (goed) { boek(t.id, g.wie, k.centen, k.sterren, k.naam, t.ik); meld(g.wie, "gezin.zakgeld", { titel: `Goed gedaan: ${k.naam}`, tekst: "Je beloning staat erbij.", link: "thuis/zakgeld", sleutel: `klusgoed:${k.id}:${dag}` }); }
    })();
    return alles(t, dagVan());
  });

  // ───────── Zakgeld ─────────
  const stand = (t: Thuis) => ({ ouder: t.ouder, mensen: t.leden.filter((l) => (t.ouder ? !l.ouder || heeftBoekje(t.id, l.id) : l.id === t.ik)).map((l) => {
    const v = db.prepare("SELECT centen,weekdag FROM zakgeld_vast WHERE user_id=? AND wie=?").get(t.id, l.id) as { centen: number; weekdag: number } | undefined;
    return { id: l.id, naam: l.naam, ...saldoVan(t.id, l.id), vast: v?.centen ? v : null };
  }) });
  const heeftBoekje = (groep: number, wie: number) => !!db.prepare("SELECT 1 FROM zakgeld WHERE user_id=? AND wie=? LIMIT 1").get(groep, wie);
  /** Een kind ziet alleen het eigen boekje. */
  app.get("/api/gezin/zakgeld", async (req) => stand(thuis(req)));
  app.get<{ Params: { wie: string }; Querystring: { vanaf?: number } }>("/api/gezin/zakgeld/:wie", { schema: { querystring: object({ vanaf: integer(0), gezin: string(20) }) } }, async (req) => {
    const t = thuis(req), wie = Number(req.params.wie); if (!t.ouder && wie !== t.ik) throw fout(403, "Dit kan alleen een ouder"); lid(t, wie);
    const r = db.prepare("SELECT id,centen,sterren,wat,at FROM zakgeld WHERE user_id=? AND wie=? ORDER BY at DESC, id LIMIT 21 OFFSET ?").all(t.id, wie, req.query.vanaf ?? 0) as unknown[];
    return { ...saldoVan(t.id, wie), regels: r.slice(0, 20), meer: r.length > 20 };
  });
  app.post<{ Params: { wie: string }; Body: { centen?: number; sterren?: number; wat: string } }>("/api/gezin/zakgeld/:wie", { schema: { body: object({ centen: { type: "integer", minimum: -1_000_000, maximum: 1_000_000 }, sterren: { type: "integer", minimum: -10_000, maximum: 10_000 }, wat: string(120) }, ["wat"]) } }, async (req) => {
    const t = ouder(req), wie = lid(t, Number(req.params.wie)).id, { centen = 0, sterren = 0 } = req.body;
    if (!centen && !sterren) throw fout(400, "Vul een bedrag of een aantal sterren in");
    boek(t.id, wie, centen, sterren, netjes(req.body.wat, 120) || (centen + sterren > 0 ? "Erbij" : "Eraf"), t.ik); return stand(t);
  });
  /** Elke week vanzelf erbij; 0 zet het uit. */
  app.put<{ Params: { wie: string }; Body: { centen: number; weekdag: number } }>("/api/gezin/zakgeld/:wie/vast", { schema: { body: object({ centen: bedrag, weekdag: { type: "integer", minimum: 0, maximum: 6 } }, ["centen", "weekdag"]) } }, async (req) => {
    const t = ouder(req), wie = lid(t, Number(req.params.wie)).id, { centen, weekdag: w } = req.body, nu = dagVan();
    const volgende = plus(nu, (w - weekdag(nu) + 7) % 7 || 7);
    db.prepare("INSERT INTO zakgeld_vast VALUES (?,?,?,?,?) ON CONFLICT(user_id,wie) DO UPDATE SET volgende=CASE WHEN weekdag=excluded.weekdag AND zakgeld_vast.centen>0 THEN volgende ELSE excluded.volgende END, centen=excluded.centen, weekdag=excluded.weekdag").run(t.id, wie, centen, w, volgende);
    return stand(t);
  });
}
