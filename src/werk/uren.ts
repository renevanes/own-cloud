/**
 * Uren en ritten. Je houdt ze bij met de stopwatch, vult ze zelf in, of neemt ze over uit je agenda en je afgevinkte taken.
 *
 * Uren met hetzelfde moment in `gefactureerd` gingen samen op één factuur; die maak je in je eigen boekhouding. Het tarief staat bij de
 * regel zelf, zodat een nieuw tarief oude uren niet verandert.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { hier, plaatsUur } from "../omgevingen/zaken.js";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { utcToWall, wallToUtc } from "../calendar/recurrence.js";
import { checkZone, formatDay, parseDay } from "../taken/store.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { dek } from "./afspraken.js";
import { csv, fail, keuzesVan, OPEN_UREN, werkSetup, zetKeuzes, type WerkKeuzes } from "./basis.js";
import { gedeeldMet, gedeeldProject, magNog, samenBij, teruggekregen, wachtOpAkkoord, ZELF_UREN, zetSamen } from "./samen.js";
import { alleKlanten, klantAfspraken, klantVan, projectVan } from "./klanten.js";
import { takenAccessSql } from "../delen/toegang.js";

/** werk mag op een factuur; reis ook, tegen je eigen reistarief; admin en werving zijn voor jezelf, maar tellen wel mee voor je jaardoel. */
export const UREN_SOORTEN = ["werk", "reis", "admin", "werving"] as const;
export type UrenSoort = (typeof UREN_SOORTEN)[number];
const soortVan = (id: string) => (db.prepare("SELECT soort FROM uren_soort WHERE uren_id = ?").pluck().get(id) as UrenSoort | undefined) ?? "werk";
const zetSoort = (r: { id: string; user_id: number }, s: UrenSoort) => { if (s === "werk") db.prepare("DELETE FROM uren_soort WHERE uren_id = ?").run(r.id); else db.prepare("INSERT INTO uren_soort (uren_id,user_id,soort) VALUES (?,?,?) ON CONFLICT(uren_id) DO UPDATE SET soort=excluded.soort").run(r.id, r.user_id, s); };
const eigen = (s: UrenSoort) => s === "admin" || s === "werving";

const DAG = 864e5, MIN = 60_000, MAX_DAG = 1440;
interface UrenRij { id: string; user_id: number; klant_id: string | null; project_id: string | null; dag: string; minuten: number; tekst: string; declarabel: number; tarief: number | null; gefactureerd: number | null; bron: string | null; gemaakt: number; /** Uit de tabellen ernaast (UREN). */ s_soort: UrenSoort | null; s_afspraak: string | null; s_factuur: string | null; s_samen: number }
/** Uren met wat er in andere tabellen bij staat: in één vraag, want een lijst telt er zo honderden. */
const UREN = "SELECT uren.*, (SELECT soort FROM uren_soort WHERE uren_id = uren.id) AS s_soort, (SELECT afspraak_id FROM uren_dekking WHERE uren_id = uren.id) AS s_afspraak, (SELECT factuur_id FROM factuur_bron WHERE soort = 'uur' AND ding = uren.id) AS s_factuur, EXISTS (SELECT 1 FROM uren_samen s WHERE s.uren_id = uren.id OR s.kopie_id = uren.id) AS s_samen FROM uren";
interface RitRij { id: string; user_id: number; klant_id: string | null; dag: string; van: string; naar: string; meters: number; retour: number; tekst: string; tarief: number; gemaakt: number }

/** In centen, op de cent afgerond per regel: zo telt het op zoals op een factuur. */
const bedrag = (r: Pick<UrenRij, "minuten" | "tarief" | "declarabel">) => (r.declarabel ? Math.round((r.minuten * (r.tarief ?? 0)) / 60) : 0);
const ritMeters = (r: RitRij) => r.meters * (r.retour ? 2 : 1), ritBedrag = (r: RitRij) => Math.round((ritMeters(r) * r.tarief) / 1000);
/** Op welke factuur staat dit? Uren kunnen ook alleen klaargezet zijn voor een boekhouding ergens anders; dan is er geen. */
const opFactuur = (soort: "uur" | "rit", id: string) => (db.prepare("SELECT factuur_id FROM factuur_bron WHERE soort = ? AND ding = ?").pluck().get(soort, id) as string | undefined) ?? null;
const view = (r: UrenRij) => ({ id: r.id, klant: r.klant_id, project: r.project_id, dag: r.dag, minuten: r.minuten, tekst: r.tekst, declarabel: !!r.declarabel, tarief: r.tarief, bedrag: bedrag(r), soort: r.s_soort ?? "werk", afspraak: r.s_afspraak, gefactureerd: r.gefactureerd, factuur: r.gefactureerd ? r.s_factuur : null, ...(r.s_samen ? samenBij(r.id) : {}) });
const ritView = (r: RitRij) => ({ id: r.id, klant: r.klant_id, dag: r.dag, van: r.van, naar: r.naar, meters: r.meters, retour: !!r.retour, tekst: r.tekst, tarief: r.tarief, bedrag: ritBedrag(r), factuur: opFactuur("rit", r.id) });

const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, uuid = { type: "string", pattern: "^[0-9a-f-]{36}$" }, uuidLeeg = { ...uuid, type: ["string", "null"] }, ja = { type: "boolean" };
type UrenBody = { klant?: string | null; project?: string | null; dag?: string; minuten?: number; tekst?: string; declarabel?: boolean; soort?: UrenSoort; bron?: string };
const urenBody = { klant: uuidLeeg, project: uuidLeeg, dag, minuten: integer(1, MAX_DAG), tekst: string(2000), declarabel: ja, soort: { enum: UREN_SOORTEN }, bron: { type: "string", pattern: "^(agenda:\\d{1,15}@\\d{1,15}|taak:\\d{1,15}|jira:[a-z0-9.-]{1,60}:\\d{1,20})$" } };
type RitBody = { klant?: string | null; dag?: string; van?: string; naar?: string; meters?: number; retour?: boolean; tekst?: string };
const ritBody = { klant: uuidLeeg, dag, van: string(200), naar: string(200), meters: integer(100, 5_000_000), retour: ja, tekst: string(500) };

/** Klopt het project bij de klant, en welk tarief geldt er? Project gaat voor klant, klant voor je gewone tarief. */
function bij(me: number, klantId: string | null, projectId: string | null, soort: UrenSoort = "werk") {
  // Het project van een ander: dan zijn het jouw uren, en rekent hij ze af.
  if (projectId && !klantId && gedeeldProject(me, projectId)) return { klant: null, project: null, tarief: null, samen: projectId };
  const p = projectId ? projectVan(me, projectId) : null, k = klantId || p ? klantVan(me, klantId ?? p!.klant_id) : null;
  if (p && p.klant_id !== k!.id) throw fail(400, "Dit project hoort bij een andere klant");
  const vol = p?.tarief ?? k?.tarief ?? (keuzesVan(me).tarief || null);
  return { klant: k?.id ?? null, project: p?.id ?? null, tarief: soort === "reis" && vol !== null ? Math.round((vol * keuzesVan(me).reis) / 100) : vol, samen: null };
}
export function voegUren(me: number, b: UrenBody, inReeks = false): UrenRij {
  const soort = b.soort ?? "werk", x = bij(me, b.klant ?? null, b.project ?? null, soort), nu = Date.now(), id = crypto.randomUUID(); parseDay(b.dag!);
  if (b.bron && db.prepare("SELECT 1 FROM uren WHERE user_id = ? AND bron = ?").get(me, b.bron)) throw fail(409, "Deze uren staan er al");
  db.prepare("INSERT INTO uren (id,user_id,klant_id,project_id,dag,minuten,tekst,declarabel,tarief,bron,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, me, x.klant, x.project, b.dag, b.minuten, (b.tekst ?? "").trim(), !eigen(soort) && (b.declarabel ?? !!x.klant) ? 1 : 0, x.tarief, b.bron ?? null, nu, nu);
  zetSoort({ id, user_id: me }, soort); plaatsUur(me, "uur", id, x.klant); if (x.klant && !inReeks) dek(me, x.klant); if (x.samen) zetSamen(me, id, x.samen);
  return urenVan(me, id);
}
const urenVan = (me: number, id: string): UrenRij => { const r = db.prepare(`${UREN} WHERE id = ? AND user_id = ?`).get(id, me) as UrenRij | undefined; if (!r) throw fail(404, "Deze uren bestaan niet meer"); return r; };
const VAST = "Deze uren staan al op een factuur. Zet ze eerst weer open.";

/** Afspraken met een klant en afgevinkte taken van een klant waar je nog geen uren voor schreef. */
export function voorstellenUren(me: number, van: string, tot: string, tz: string, nu = Date.now()) {
  const klanten = alleKlanten(me), a = wallToUtc(parseDay(van), tz), b = Math.min(nu, wallToUtc(parseDay(tot) + DAG, tz));
  const weg = new Set([...db.prepare("SELECT bron FROM uren WHERE user_id = ? AND bron IS NOT NULL").pluck().all(me) as string[], ...db.prepare("SELECT bron FROM uren_overslaan WHERE user_id = ?").pluck().all(me) as string[]]);
  const dagVan = (ms: number) => formatDay(utcToWall(ms, tz));
  const agenda = klantAfspraken(me, klanten, a, b).filter((x) => !x.heleDag && x.eind <= nu && x.begin >= a && x.eind > x.begin)
    .map((x) => ({ bron: `agenda:${x.id}@${x.begin}`, dag: dagVan(x.begin), minuten: Math.min(MAX_DAG, Math.max(1, Math.round((x.eind - x.begin) / MIN))) as number | null, tekst: x.titel, klant: x.klant!, op: x.begin }));
  const taken = (db.prepare(`SELECT t.id, t.title, t.done_at, x.klant_id FROM klant_koppelingen x JOIN tasks t ON t.id = x.ding WHERE x.user_id = ? AND x.soort = 'taak' AND ${takenAccessSql("t")} AND t.deleted_at IS NULL AND t.done_at >= ? AND t.done_at < ?`).all(me, me, me, a, b) as { id: number; title: string; done_at: number; klant_id: string }[])
    .map((t) => ({ bron: `taak:${t.id}`, dag: dagVan(t.done_at), minuten: null, tekst: t.title, klant: t.klant_id, op: t.done_at }));
  const mijn = new Set(klanten.map((k) => k.id));
  return [...agenda, ...taken].filter((x) => mijn.has(x.klant) && !weg.has(x.bron)).sort((x, y) => x.op - y.op).slice(0, 100);
}

export function urenRoutes(app: FastifyInstance) {
  werkSetup(app);
  type Id = { Params: { id: string } };
  const periode = { van: dag, tot: dag, klant: uuid }, waar = (me: number, q: { van?: string; tot?: string; klant?: string }, soort: "uur" | "rit" = "uur") => {
    const w = ["user_id = ?"], p: unknown[] = [me];
    if (q.van) { w.push("dag >= ?"); p.push(q.van); } if (q.tot) { w.push("dag <= ?"); p.push(q.tot); } if (q.klant) { w.push("klant_id = ?"); p.push(q.klant); }
    const t = soort === "uur" ? "uren" : "ritten"; return { sql: w.join(" AND ") + (q.klant ? "" : hier(me, soort, `${t}.id`, `${t}.klant_id`)), p };
  };

  app.get<{ Querystring: { van?: string; tot?: string; klant?: string; open?: string; vanaf?: number; aantal?: number } }>("/api/uren", { schema: { querystring: object({ ...periode, open: string(1), vanaf: integer(0), aantal: integer(1, 500) }) } }, async (req) => {
    const w = waar(uid(req), req.query), sql = `WHERE ${w.sql}${req.query.open ? ` AND ${OPEN_UREN}` : ""}`;
    const t = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(minuten),0) AS minuten, COALESCE(SUM(CASE WHEN declarabel = 1 THEN minuten ELSE 0 END),0) AS declarabel FROM uren ${sql}`).get(...w.p) as { n: number; minuten: number; declarabel: number };
    const rijen = db.prepare(`${UREN} ${sql} ORDER BY dag DESC, gemaakt DESC, id LIMIT ? OFFSET ?`).all(...w.p, req.query.aantal ?? 200, req.query.vanaf ?? 0) as UrenRij[];
    const zelf = db.prepare(`SELECT COALESCE(SUM(minuten),0) FROM uren ${sql} AND ${ZELF_UREN}`).pluck().get(...w.p) as number;
    return { totaal: t.n, minuten: t.minuten, zelf, declarabel: t.declarabel, items: rijen.map(view) };
  });
  /** Eén regel: zo ziet een toestel dat zonder verbinding wijzigde of er intussen iets veranderde. */
  app.get<Id>("/api/uren/:id", async (req) => view(urenVan(uid(req), req.params.id)));
  // Alleen de gekozen regels uit de voorvertoning komen hier. Controleer bij het boeken opnieuw.
  type Jira = { klant: string; project?: string | null; site: string; proef: boolean; items: { id: string; dag: string; minuten: number; tekst: string }[] };
  const regel = object({ id: { type: "string", pattern: "^\\d{1,20}$" }, dag, minuten: integer(1, MAX_DAG), tekst: string(2000) }, ["id", "dag", "minuten", "tekst"]);
  app.post<{ Body: Jira }>("/api/uren/jira", { schema: { body: object({ klant: uuid, project: uuidLeeg, site: { type: "string", pattern: "^[a-z0-9.-]{1,60}$" }, proef: ja, items: { ...list(regel, 200), minItems: 1 } }, ["klant", "site", "proef", "items"]) } }, async (req) => {
    const me = uid(req), { klant, project, site, proef, items } = req.body;
    bij(me, klant, project ?? null);
    return db.transaction(() => {
      const gezien = new Set<string>(), bestaat = db.prepare("SELECT 1 FROM uren WHERE user_id = ? AND bron = ?");
      const nieuw = items.filter((r) => {
        parseDay(r.dag);
        if (gezien.has(r.id) || bestaat.get(me, `jira:${site}:${r.id}`)) return false;
        gezien.add(r.id); return true;
      });
      if (!proef && nieuw.length) {
        for (const r of nieuw) voegUren(me, { klant, project, dag: r.dag, minuten: r.minuten, tekst: r.tekst, bron: `jira:${site}:${r.id}` }, true);
        dek(me, klant);
      }
      return { ids: nieuw.map((r) => r.id), minuten: nieuw.reduce((n, r) => n + r.minuten, 0), overgeslagen: items.length - nieuw.length };
    })();
  });

  app.post<{ Body: UrenBody }>("/api/uren", { schema: { body: object(urenBody, ["dag", "minuten"]) } }, async (req) => view(voegUren(uid(req), req.body)));
  app.patch<Id & { Body: UrenBody }>("/api/uren/:id", { schema: { body: object(Object.fromEntries(Object.entries(urenBody).filter(([k]) => k !== "bron"))) } }, async (req) => {
    const me = uid(req), r = urenVan(me, req.params.id), b = { ...req.body }, oud = soortVan(r.id), soort = b.soort ?? oud, bijAnder = samenBij(r.id).project ?? null; if (r.gefactureerd) throw fail(409, VAST); magNog(r.id);
    // Blijven ze bij hetzelfde project van een ander, dan kan dat ook als het intussen klaar is.
    if (bijAnder && b.project === bijAnder && !b.klant) { delete b.project; delete b.klant; }
    const ander = b.klant !== undefined || b.project !== undefined || (b.soort !== undefined && b.soort !== oud), x = ander ? bij(me, b.klant === undefined ? r.klant_id : b.klant, b.project === undefined ? (b.klant === undefined ? r.project_id : null) : b.project, soort) : null;
    const naarAnder = x?.samen ?? (b.klant === undefined && b.project === undefined ? bijAnder : null);
    if (b.dag) parseDay(b.dag);
    // Zelfde klant en project: dan blijft ook het tarief van toen staan.
    const zelfde = !x || x.klant === r.klant_id && x.project === r.project_id && soort === oud;
    db.prepare("UPDATE uren SET klant_id=?, project_id=?, dag=?, minuten=?, tekst=?, declarabel=?, tarief=?, gewijzigd=? WHERE id=?")
      .run(zelfde ? r.klant_id : x!.klant, zelfde ? r.project_id : x!.project, b.dag ?? r.dag, b.minuten ?? r.minuten, b.tekst?.trim() ?? r.tekst, !eigen(soort) && (b.declarabel ?? (eigen(oud) ? !!(zelfde ? r.klant_id : x!.klant) : !!r.declarabel)) ? 1 : 0, zelfde ? r.tarief : x!.tarief, Date.now(), r.id);
    if (naarAnder || bijAnder) zetSamen(me, r.id, naarAnder);
    zetSoort(r, soort); const na = urenVan(me, r.id); for (const k of new Set([r.klant_id, na.klant_id])) if (k) dek(me, k);
    return view(na);
  });
  app.delete<Id>("/api/uren/:id", async (req) => { const r = urenVan(uid(req), req.params.id); if (r.gefactureerd) throw fail(409, VAST); magNog(r.id, true); const soort = soortVan(r.id), ander = samenBij(r.id).project; zetSamen(r.user_id, r.id, null); zetSoort(r, "werk"); db.prepare("DELETE FROM uren WHERE id = ?").run(r.id); if (r.klant_id) dek(r.user_id, r.klant_id); return { ok: true, terug: { ...(soort === "werk" ? {} : { soort }), klant: r.klant_id, project: ander ?? r.project_id, dag: r.dag, minuten: r.minuten, tekst: r.tekst, declarabel: !!r.declarabel, ...(r.bron ? { bron: r.bron } : {}) } }; });

  // ───────── Weekstaat ─────────
  /** Een hele week in één keer. Een vak zonder `id` is nieuw; met `minuten` 0 gaat het weg. Alles of niets. */
  type Vak = UrenBody & { id?: string; dag: string; minuten: number };
  app.put<{ Body: { items: Vak[] } }>("/api/uren/week", { schema: { body: object({ items: list(object({ id: uuid, klant: uuidLeeg, project: uuidLeeg, dag, minuten: integer(0, MAX_DAG), tekst: string(2000), soort: { enum: UREN_SOORTEN } }, ["dag", "minuten"]), 300) }, ["items"]) } }, async (req) => {
    const me = uid(req);
    db.transaction(() => {
      for (const { id, ...v } of req.body.items) {
        if (!id) { if (v.minuten) voegUren(me, v); continue; }
        const r = urenVan(me, id), ander = samenBij(id).project; if (r.gefactureerd) throw fail(409, VAST); magNog(id, !v.minuten); if (ander) zetSamen(me, id, v.minuten ? ander : null);
        if (v.minuten) db.prepare("UPDATE uren SET minuten = ?, gewijzigd = ? WHERE id = ?").run(v.minuten, Date.now(), id); else { zetSoort(r, "werk"); db.prepare("DELETE FROM uren WHERE id = ?").run(id); }
        if (r.klant_id) dek(me, r.klant_id);
      }
    })();
    return { ok: true };
  });

  // ───────── Voorstellen uit agenda en taken ─────────
  app.get<{ Querystring: { van: string; tot: string; tz?: string } }>("/api/uren/voorstellen", { schema: { querystring: object({ van: dag, tot: dag, tz: string(100) }, ["van", "tot"]) } }, async (req) => {
    if (parseDay(req.query.tot) - parseDay(req.query.van) > 100 * DAG) throw fail(400, "Kies een kortere periode");
    return { items: voorstellenUren(uid(req), req.query.van, req.query.tot, checkZone(req.query.tz || "Europe/Amsterdam")) };
  });
  app.post<{ Body: { bron: string; terug?: boolean } }>("/api/uren/overslaan", { schema: { body: object({ bron: urenBody.bron, terug: ja }, ["bron"]) } }, async (req) => {
    db.prepare(req.body.terug ? "DELETE FROM uren_overslaan WHERE user_id = ? AND bron = ?" : "INSERT OR IGNORE INTO uren_overslaan (user_id, bron) VALUES (?,?)").run(uid(req), req.body.bron); return { ok: true };
  });

  // ───────── Stopwatch: loopt door op de server, dus ook als je je telefoon weglegt ─────────
  const klok = (me: number) => { const r = db.prepare("SELECT * FROM uren_klok WHERE user_id = ?").get(me) as { begin: number; klant_id: string | null; project_id: string | null; tekst: string } | undefined; if (!r) return null; const g = !r.klant_id && r.project_id ? gedeeldProject(me, r.project_id) : undefined; return { begin: r.begin, klant: r.klant_id, project: r.klant_id || g ? r.project_id : null, tekst: r.tekst, ...(g ? { samen: `${g.klant}, ${g.naam}` } : {}) }; };
  app.get("/api/uren/klok", async (req) => ({ loopt: klok(uid(req)), keuzes: keuzesVan(uid(req)), samen: gedeeldMet(uid(req)), wacht: wachtOpAkkoord(uid(req)), terug: teruggekregen(uid(req)) }));
  app.post<{ Body: { klant?: string | null; project?: string | null; tekst?: string; begin?: number } }>("/api/uren/klok", { schema: { body: object({ klant: uuidLeeg, project: uuidLeeg, tekst: string(2000), begin: integer(0, 7_258_118_400_000) }) } }, async (req) => {
    const me = uid(req), x = bij(me, req.body.klant ?? null, req.body.project ?? null), nu = Date.now(), al = klok(me);
    // Loopt hij al, dan verandert alleen waar je mee bezig bent. Eerder begonnen kan, later niet.
    const begin = Math.min(nu, req.body.begin ?? al?.begin ?? nu); if (nu - begin > DAG) throw fail(400, "De stopwatch kan hooguit een dag terug beginnen");
    db.prepare("INSERT INTO uren_klok (user_id,begin,klant_id,project_id,tekst) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET begin=excluded.begin, klant_id=excluded.klant_id, project_id=excluded.project_id, tekst=excluded.tekst").run(me, begin, x.klant, x.project ?? x.samen, req.body.tekst?.trim() ?? al?.tekst ?? "");
    return { loopt: klok(me) };
  });
  app.post<{ Body: { tz?: string; weg?: boolean } }>("/api/uren/klok/stop", { schema: { body: object({ tz: string(100), weg: ja }) } }, async (req) => {
    const me = uid(req), l = klok(me); if (!l) throw fail(409, "De stopwatch loopt niet");
    const tz = checkZone(req.body.tz || "Europe/Amsterdam"), stap = keuzesVan(me).afronden || 1, precies = Math.max(1, Math.round((Date.now() - l.begin) / MIN));
    return db.transaction(() => {
      db.prepare("DELETE FROM uren_klok WHERE user_id = ?").run(me);
      if (req.body.weg) return { uren: null };
      return { uren: view(voegUren(me, { klant: l.klant, project: l.project, tekst: l.tekst, dag: formatDay(utcToWall(l.begin, tz)), minuten: Math.min(MAX_DAG, Math.ceil(precies / stap) * stap) })), lang: precies > 12 * 60 };
    })();
  });

  // ───────── Klaarzetten voor je factuur ─────────
  /** Zonder `ids`: alle open uren van deze klant tot en met die dag. */
  app.post<{ Body: { klant: string; tot?: string; ids?: string[] } }>("/api/uren/afrekenen", { schema: { body: object({ klant: uuid, tot: dag, ids: list(uuid, 2000) }, ["klant"]) } }, async (req) => {
    const me = uid(req), k = klantVan(me, req.body.klant), ids = req.body.ids && new Set(req.body.ids);
    return db.transaction(() => {
      const rijen = (db.prepare(`${UREN} WHERE user_id = ? AND klant_id = ? AND ${OPEN_UREN} AND dag <= ? ORDER BY dag, gemaakt`).all(me, k.id, req.body.tot ?? "9999-12-31") as UrenRij[]).filter((r) => !ids || ids.has(r.id));
      if (!rijen.length) throw fail(409, "Er staan geen open uren meer voor deze klant");
      const laatste = db.prepare("SELECT COALESCE(MAX(gefactureerd),0) FROM uren WHERE user_id = ?").pluck().get(me) as number, moment = Math.max(Date.now(), laatste + 1), zet = db.prepare("UPDATE uren SET gefactureerd = ? WHERE id = ?");
      for (const r of rijen) zet.run(moment, r.id);
      return { moment, aantal: rijen.length, minuten: rijen.reduce((n, r) => n + r.minuten, 0), bedrag: rijen.reduce((n, r) => n + bedrag(r), 0), items: rijen.map(view) };
    })();
  });
  app.post<{ Body: { moment: number } }>("/api/uren/heropenen", { schema: { body: object({ moment: integer(1) }, ["moment"]) } }, async (req) => {
    if (db.prepare("SELECT 1 FROM factuur_bron b JOIN uren u ON b.soort = 'uur' AND b.ding = u.id WHERE u.user_id = ? AND u.gefactureerd = ? LIMIT 1").get(uid(req), req.body.moment)) throw fail(409, "Deze uren staan op een factuur. Haal ze daar van de factuur, of maak een creditfactuur.");
    const n = db.prepare("UPDATE uren SET gefactureerd = NULL WHERE user_id = ? AND gefactureerd = ?").run(uid(req), req.body.moment).changes;
    if (!n) throw fail(404, "Deze uren staan al weer open"); return { ok: true, aantal: n };
  });

  /** Voor je boekhouding of je klant. factuur = alleen de uren die toen samen zijn klaargezet. */
  app.get<{ Querystring: { van?: string; tot?: string; klant?: string; factuur?: number; soort?: "uren" | "ritten" } }>("/api/uren/export.csv", { schema: { querystring: object({ ...periode, factuur: integer(1), soort: { enum: ["uren", "ritten"] } }) } }, async (req, reply) => {
    const me = uid(req), w = waar(me, req.query, req.query.soort === "ritten" ? "rit" : "uur"), taal = taalVan(req), zeg = (s: string) => vertaalBericht(taal, s, { los: true });
    const naam = new Map(alleKlanten(me, true).map((k) => [k.id, k])), project = new Map((db.prepare("SELECT id, naam FROM klant_projecten WHERE user_id = ?").all(me) as { id: string; naam: string }[]).map((p) => [p.id, p.naam]));
    const rit = req.query.soort === "ritten", koppen = rit ? ["Datum", "Klant", "Van", "Naar", "Retour", "Kilometers", "Per kilometer", "Bedrag", "Omschrijving"] : ["Datum", "Klant", "Klantnummer", "Project", "Omschrijving", "Uren", "Declarabel", "Uurtarief", "Bedrag", "Gefactureerd"];
    const rijen = rit
      ? (db.prepare(`SELECT * FROM ritten WHERE ${w.sql} ORDER BY dag, gemaakt`).all(...w.p) as RitRij[]).map((r) => [r.dag, naam.get(r.klant_id ?? "")?.naam ?? "", r.van, r.naar, zeg(r.retour ? "Ja" : "Nee"), ritMeters(r) / 1000, r.tarief / 100, ritBedrag(r) / 100, r.tekst])
      : (db.prepare(`${UREN} WHERE ${w.sql}${req.query.factuur ? " AND gefactureerd = ?" : ""} ORDER BY dag, gemaakt`).all(...w.p, ...(req.query.factuur ? [req.query.factuur] : [])) as UrenRij[])
        .map((r) => [r.dag, naam.get(r.klant_id ?? "")?.naam ?? "", naam.get(r.klant_id ?? "")?.nummer ?? "", project.get(r.project_id ?? "") ?? "", r.tekst, Math.round(r.minuten / 0.6) / 100, zeg(r.declarabel ? "Ja" : "Nee"), (r.tarief ?? 0) / 100, bedrag(r) / 100, r.gefactureerd ? new Date(r.gefactureerd).toISOString().slice(0, 10) : ""]);
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="${rit ? "ritten" : "uren"}.csv"`).send(csv([koppen.map(zeg), ...rijen]));
  });

  // ───────── Ritten ─────────
  const ritVan = (req: FastifyRequest) => { const r = db.prepare("SELECT * FROM ritten WHERE id = ? AND user_id = ?").get((req.params as { id: string }).id, uid(req)) as RitRij | undefined; if (!r) throw fail(404, "Deze rit bestaat niet meer");
    if (db.prepare("SELECT 1 FROM factuur_bron WHERE soort = 'rit' AND ding = ?").get(r.id)) throw fail(409, "Deze rit staat al op een factuur."); return r; };
  const bewaarRit = (me: number, b: RitBody, oud?: RitRij) => {
    const n = { klant: b.klant === undefined ? oud?.klant_id ?? null : b.klant && klantVan(me, b.klant).id, dag: b.dag ?? oud!.dag, van: (b.van ?? oud!.van).trim(), naar: (b.naar ?? oud!.naar).trim(), meters: b.meters ?? oud!.meters, retour: (b.retour ?? !!oud?.retour) ? 1 : 0, tekst: (b.tekst ?? oud?.tekst ?? "").trim(), id: oud?.id ?? crypto.randomUUID() };
    parseDay(n.dag); if (!n.van || !n.naar) throw fail(400, "Vul in waar je vandaan kwam en waar je heen ging");
    if (oud) db.prepare("UPDATE ritten SET klant_id=@klant, dag=@dag, van=@van, naar=@naar, meters=@meters, retour=@retour, tekst=@tekst WHERE id=@id").run(n);
    else db.prepare("INSERT INTO ritten (id,user_id,klant_id,dag,van,naar,meters,retour,tekst,tarief,gemaakt) VALUES (@id,@me,@klant,@dag,@van,@naar,@meters,@retour,@tekst,@tarief,@nu)").run({ ...n, me, tarief: keuzesVan(me).km, nu: Date.now() }), plaatsUur(me, "rit", n.id, n.klant || null);
    return ritView(db.prepare("SELECT * FROM ritten WHERE id = ?").get(n.id) as RitRij);
  };
  app.get<{ Querystring: { van?: string; tot?: string; klant?: string } }>("/api/ritten", { schema: { querystring: object(periode) } }, async (req) => {
    const me = uid(req), w = waar(me, req.query, "rit"), rijen = db.prepare(`SELECT * FROM ritten WHERE ${w.sql} ORDER BY dag DESC, gemaakt DESC LIMIT 500`).all(...w.p) as RitRij[];
    // Vaste routes hoef je maar één keer in te vullen.
    const vaak = db.prepare("SELECT van, naar, meters, COUNT(*) AS n FROM ritten WHERE user_id = ? GROUP BY van, naar ORDER BY n DESC, MAX(dag) DESC LIMIT 5").all(me);
    return { meters: rijen.reduce((n, r) => n + ritMeters(r), 0), bedrag: rijen.reduce((n, r) => n + ritBedrag(r), 0), items: rijen.map(ritView), vaak };
  });
  app.post<{ Body: RitBody }>("/api/ritten", { schema: { body: object(ritBody, ["dag", "van", "naar", "meters"]) } }, async (req) => bewaarRit(uid(req), req.body));
  app.patch<Id & { Body: RitBody }>("/api/ritten/:id", { schema: { body: object(ritBody) } }, async (req) => bewaarRit(uid(req), req.body, ritVan(req)));
  app.delete<Id>("/api/ritten/:id", async (req) => { db.prepare("DELETE FROM ritten WHERE id = ?").run(ritVan(req).id); return { ok: true }; });

  // ───────── Inzicht en keuzes ─────────
  app.get<{ Querystring: { jaar: number } }>("/api/uren/inzicht", { schema: { querystring: object({ jaar: integer(2000, 2100) }, ["jaar"]) } }, async (req) => {
    const me = uid(req), jaar = `${req.query.jaar}-%`, bijUur = hier(me, "uur", "uren.id", "uren.klant_id"), rijen = db.prepare(`${UREN} WHERE user_id = ? AND dag LIKE ?${bijUur}`).all(me, jaar) as UrenRij[], ritten = db.prepare(`SELECT * FROM ritten WHERE user_id = ? AND dag LIKE ?${hier(me, "rit", "ritten.id", "ritten.klant_id")}`).all(me, jaar) as RitRij[];
    const maanden = Array.from({ length: 12 }, () => ({ minuten: 0, declarabel: 0, bedrag: 0 })), per = new Map<string | null, { klant: string | null; minuten: number; declarabel: number; bedrag: number }>();
    for (const r of rijen) {
      let k = per.get(r.klant_id); if (!k) per.set(r.klant_id, (k = { klant: r.klant_id, minuten: 0, declarabel: 0, bedrag: 0 }));
      for (const doel of [maanden[Number(r.dag.slice(5, 7)) - 1], k]) { doel.minuten += r.minuten; if (r.declarabel) doel.declarabel += r.minuten; doel.bedrag += bedrag(r); }
    }
    const open = db.prepare(`${UREN} WHERE user_id = ? AND ${OPEN_UREN}${bijUur}`).all(me) as UrenRij[];
    return { minuten: db.prepare(`SELECT COALESCE(SUM(minuten),0) FROM uren WHERE user_id = ? AND dag LIKE ? AND ${ZELF_UREN}${bijUur}`).pluck().get(me, jaar) as number, doel: keuzesVan(me).jaardoel, maanden, klanten: [...per.values()].sort((a, b) => b.minuten - a.minuten),
      open: { minuten: open.reduce((n, r) => n + r.minuten, 0), bedrag: open.reduce((n, r) => n + bedrag(r), 0) }, ritten: { meters: ritten.reduce((n, r) => n + ritMeters(r), 0), bedrag: ritten.reduce((n, r) => n + ritBedrag(r), 0) } };
  });
  app.put<{ Body: Partial<WerkKeuzes> }>("/api/uren/keuzes", { schema: { body: object({ tarief: integer(0, 10_000_000), km: integer(0, 1000), jaardoel: integer(0, 8784), afronden: { enum: [1, 5, 6, 10, 15, 30] }, reis: integer(0, 100) }) } }, async (req) => zetKeuzes(uid(req), req.body));
}
