import { notitiesOverBinnen } from "../betekenis/index.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { requireAuth, uid } from "../auth.js";
import { getUser } from "../users.js";
import { withSharing } from "../sharing.js";
import { integer, object, string } from "../apiContract.js";
import { inOmgevingSql, metOmgeving, plaatsNieuw, plekVan } from "../omgevingen/index.js";
import { bewaarNu } from "../samen/index.js";
import "./samen.js";
import { onthoudVersie } from "./versies.js";
import { herhaalt } from "./herhaal.js";
import { lijstjesVan, NOTITIEVOLGORDE, type Notitievolgorde } from "./notitielijst.js";
import { erbij } from "../delen/erbij.js";
import { bewaarDagen } from "../prullenbak.js";
import { blocked, checkZone, complete, formatDay, parseDay } from "./store.js";
import { mensenIn, metTeam, STANDEN, teamKlaar, teamRoutes, zetTeam, type Stand } from "./team.js";
import { notitieAccessSql, resourceAccess, takenAccessSql } from "../delen/toegang.js";
import { stopDelen } from "../delen/stoppen.js";
import { fail, type TaskRow, REPEATS, type Repeat } from "./basis.js";
import { plat } from "../plat.js";

const MAX_TASKS = 20_000, MAX_NOTES = 10_000, MAX_LISTS = 100, MAX_TIME = 7_258_118_400_000;
const orNull = (schema: unknown) => ({ anyOf: [schema, { type: "null" }] });
const boolean = { type: "boolean" }, day = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const page = { vanaf: integer(0), aantal: integer(1, 200) };
const DAY = 864e5;

function title(input: string): string {
  const t = input.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!t) throw fail(400, "Schrijf eerst op wat je wilt doen");
  return t;
}

const KIJKEN = "Je mag hier alleen kijken";
/** Taken en notities horen bij één gebruiker. Een takenlijst of notitie kan gedeeld zijn (src/sharing.ts); een taak in een lijst is altijd van de eigenaar van die lijst. */
function setup(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
}

// ───────── Taken ─────────

export const taskView = (t: TaskRow) => ({ id: t.id, titel: t.title, notitie: t.note, lijst: t.list_id, datum: t.due, herinnering: t.remind_at, herhaal: t.repeat, klaar: t.done_at, gewijzigd: t.updated });

type TaskBody = { titel?: string; notitie?: string; lijst?: number | null; datum?: string | null; herinnering?: number | null; herhaal?: Repeat; tz?: string; voor?: number | null; stand?: Stand };
const taskBody = { titel: string(500), notitie: string(20_000), lijst: orNull(integer(1)), datum: orNull(day), herinnering: orNull(integer(1, MAX_TIME)), herhaal: { enum: REPEATS }, tz: string(100), voor: { ...integer(1), type: ["integer", "null"] }, stand: { enum: STANDEN } };

export function takenRoutes(app: FastifyInstance) {
  setup(app);
  /** Een taak die je mag zien, of met `write` ook mag wijzigen. */
  const own = (req: FastifyRequest, id: unknown, write = false) => {
    const t = db.prepare(`SELECT * FROM tasks t WHERE id = ? AND ${takenAccessSql("t")}`).get(Number(id), uid(req), uid(req)) as TaskRow | undefined;
    if (!t) throw fail(404, "Deze taak bestaat niet meer");
    if (write && t.user_id !== uid(req) && !resourceAccess("tasklist", t.list_id, uid(req), true)) throw fail(403, KIJKEN);
    return t;
  };
  const list = (req: FastifyRequest, id: unknown, mag: "zien" | "schrijven" | "eigenaar" = "zien") => {
    const l = db.prepare("SELECT id, name, user_id FROM task_lists WHERE id = ?").get(Number(id)) as { id: number; name: string; user_id: number } | undefined;
    if (!l || !resourceAccess("tasklist", l.id, uid(req))) throw fail(404, "Deze lijst bestaat niet meer");
    if (mag === "schrijven" && !resourceAccess("tasklist", l.id, uid(req), true)) throw fail(403, KIJKEN);
    if (mag === "eigenaar" && l.user_id !== uid(req)) throw fail(403, "Alleen de eigenaar kan deze lijst wijzigen");
    return l;
  };

  const compleet = (t: TaskRow) => metTeam([taskView(t)])[0];
  teamRoutes(app, own);

  /** Vult aan wat er niet in staat en controleert het geheel. */
  function merged(req: FastifyRequest, b: TaskBody, old?: TaskRow) {
    const next = {
      title: b.titel === undefined ? old!.title : title(b.titel), note: b.notitie ?? old?.note ?? "",
      list_id: b.lijst === undefined ? old?.list_id ?? null : b.lijst, due: b.datum === undefined ? old?.due ?? null : b.datum,
      remind_at: b.herinnering === undefined ? old?.remind_at ?? null : b.herinnering, repeat: b.herhaal ?? old?.repeat ?? "",
      tz: b.tz === undefined ? old?.tz ?? "Europe/Amsterdam" : checkZone(b.tz),
    };
    // In een lijst van een ander is de taak ook van die ander; haal je hem eruit, dan wordt hij van jou.
    const user_id = next.list_id === null ? uid(req) : list(req, next.list_id, "schrijven").user_id;
    if (user_id !== old?.user_id && (db.prepare("SELECT COUNT(*) FROM tasks WHERE user_id = ?").pluck().get(user_id) as number) >= MAX_TASKS) throw fail(400, "Je hebt te veel taken. Verwijder eerst wat oude taken.");
    if (next.due !== null) parseDay(next.due);
    if (next.repeat && !next.due) throw fail(400, "Kies een datum als de taak moet herhalen");
    // Een taak van de 31e die nu op 28 februari staat, blijft een taak van de 31e.
    let repeatDay = next.repeat ? Number(next.due!.slice(8)) : null;
    if (repeatDay && old?.repeat === next.repeat && old.repeat_day! > repeatDay && formatDay(parseDay(next.due!) + DAY).endsWith("-01")) repeatDay = old.repeat_day;
    return { ...next, user_id, repeat_day: repeatDay, reminded_at: old && next.remind_at === old.remind_at ? old.reminded_at : null };
  }

  app.get("/api/taken/lijsten", async (req) => {
    const me = uid(req), count = db.prepare("SELECT COUNT(*) FROM tasks WHERE user_id = ? AND list_id IS ? AND done_at IS NULL AND deleted_at IS NULL").pluck();
    const lists = db.prepare(`SELECT id, name, user_id AS ownerId FROM task_lists l WHERE user_id = ? OR EXISTS (SELECT 1 FROM resource_shares s WHERE s.kind='tasklist' AND s.resource_id=l.id AND s.member_id=? AND s.status='accepted')
      ORDER BY user_id != ?, name COLLATE NOCASE, id`).all(me, me, me) as { id: number; name: string; ownerId: number }[];
    // eigenaar = de naam van wie de lijst is, als dat een ander is. Eerst je eigen lijsten.
    return [{ id: null, naam: "Mijn taken", open: count.get(me, null) }, ...withSharing("tasklist", lists, me).map((l) => ({ id: l.id, naam: l.name, open: count.get(l.ownerId, l.id),
      gedeeld: l.shared, beheer: l.beheer, eigenaar: l.ownerName, schrijven: resourceAccess("tasklist", l.id, me, true), deling: l.shareId,
      mensen: l.shared || l.shareId ? mensenIn(l.id, l.ownerId).map((id) => ({ id, naam: getUser(id)?.name ?? "" })) : [] }))];
  });
  app.post<{ Body: { naam: string } }>("/api/taken/lijsten", { schema: { body: object({ naam: string(100) }, ["naam"]) } }, async (req) => {
    const naam = title(req.body.naam);
    if ((db.prepare("SELECT COUNT(*) FROM task_lists WHERE user_id = ?").pluck().get(uid(req)) as number) >= MAX_LISTS) throw fail(400, `Je kunt hooguit ${MAX_LISTS} lijsten maken`);
    const id = Number(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(uid(req), naam, Date.now()).lastInsertRowid);
    plaatsNieuw(req, uid(req), "takenlijst", id);
    return { id, naam };
  });
  app.patch<{ Params: { id: string }; Body: { naam: string } }>("/api/taken/lijsten/:id", { schema: { body: object({ naam: string(100) }, ["naam"]) } }, async (req) => {
    const l = list(req, req.params.id, "eigenaar"), naam = title(req.body.naam);
    db.prepare("UPDATE task_lists SET name = ? WHERE id = ?").run(naam, l.id);
    return { id: l.id, naam };
  });
  /** De taken in de lijst blijven bestaan: ze gaan naar "Mijn taken". */
  app.delete<{ Params: { id: string } }>("/api/taken/lijsten/:id", async (req) => {
    const l = list(req, req.params.id, "eigenaar");
    db.transaction(() => {
      stopDelen("tasklist", l.id);
      db.prepare("UPDATE tasks SET list_id = NULL WHERE list_id = ?").run(l.id);
      db.prepare("DELETE FROM task_lists WHERE id = ?").run(l.id);
    })();
    return { ok: true };
  });

  /**
   * Eén bladzijde taken. lijst = nummer of "geen" (Mijn taken); tot = met een datum tot en met die dag; klaar = wat af is.
   * voor = "mij" (staat op jouw naam) of "anderen" (wat jij uitdeelde of in jouw lijst op naam van een ander staat).
   * Wat je alleen mag bekijken, staat alleen in de lijst zelf: in de overzichten staat wat jij kunt doen.
   */
  /** `zonder` = alleen wat geen datum heeft; `sorteer=lijst` zet de taken per lijst bij elkaar, met Mijn taken voorop. */
  app.get<{ Querystring: { lijst?: string; van?: string; tot?: string; zonder?: string; sorteer?: "datum" | "lijst"; q?: string; klaar?: string; voor?: string; vanaf?: number; aantal?: number; omgeving?: number } }>("/api/taken", {
    schema: { querystring: object({ lijst: { type: "string", pattern: "^(geen|[1-9]\\d{0,14})$" }, van: day, tot: day, zonder: string(5), sorteer: { enum: ["datum", "lijst"] }, q: string(200), klaar: string(5), voor: { enum: ["mij", "anderen"] }, omgeving: integer(0), ...page }) },
  }, async (req) => {
    const q = req.query, where = [takenAccessSql("t", !q.lijst && q.voor !== "anderen"), "deleted_at IS NULL", q.klaar ? "done_at IS NOT NULL" : "done_at IS NULL"], params: unknown[] = [uid(req), uid(req)];
    if (q.lijst === "geen") where.push("list_id IS NULL");
    else if (q.lijst) { where.push("list_id = ?"); params.push(list(req, q.lijst).id); }
    if (!q.lijst) where.push(inOmgevingSql(uid(req), q.omgeving, "takenlijst", "COALESCE(t.list_id, 0)", "t.user_id"));
    if (q.voor === "mij") { where.push("EXISTS (SELECT 1 FROM taak_team k WHERE k.task_id = t.id AND k.wie = ?)"); params.push(uid(req)); }
    if (q.voor === "anderen") { where.push("EXISTS (SELECT 1 FROM taak_team k WHERE k.task_id = t.id AND k.wie <> ? AND (k.door = ? OR t.user_id = ?))"); params.push(uid(req), uid(req), uid(req)); }
    if (q.van) { where.push("due >= ?"); params.push(q.van); }
    if (q.tot) { where.push("due <= ?"); params.push(q.tot); }
    if (q.zonder) where.push("due IS NULL");
    if (q.q?.trim()) { where.push("instr(plat(concat_ws(' ', title, note)), ?)"); params.push(plat(q.q).trim()); }
    const sql = `FROM tasks t WHERE ${where.join(" AND ")}`;
    const rows = db.prepare(`SELECT * ${sql} ORDER BY ${q.klaar ? "done_at DESC, id DESC" : `${q.sorteer === "lijst" ? "list_id IS NOT NULL, (SELECT l.name FROM task_lists l WHERE l.id = t.list_id) COLLATE NOCASE, list_id, " : ""}due IS NULL, due, remind_at IS NULL, remind_at, id`} LIMIT ? OFFSET ?`).all(...params, q.aantal ?? 100, q.vanaf ?? 0) as TaskRow[];
    return { totaal: db.prepare(`SELECT COUNT(*) ${sql}`).pluck().get(...params) as number, items: metTeam(rows.map(taskView)) };
  });

  /** Voor de telefoon: open herinneringen van het afgelopen etmaal en de komende maand. De telefoon zet zelf de wekker. */
  app.get("/api/taken/herinneringen", async (req) => (db.prepare(`SELECT id, title, due, remind_at FROM tasks t WHERE ${takenAccessSql("t", true)} AND remind_at BETWEEN ? AND ? AND done_at IS NULL AND deleted_at IS NULL
    ORDER BY remind_at, id LIMIT 200`).all(uid(req), uid(req), Date.now() - DAY, Date.now() + 31 * DAY) as TaskRow[]).map((t) => ({ id: t.id, titel: t.title, datum: t.due, herinnering: t.remind_at })));

  app.get<{ Params: { id: string } }>("/api/taken/:id", async (req) => { const t = own(req, req.params.id); return { ...compleet(t), ...(t.deleted_at ? { weg: t.deleted_at } : {}) }; });
  app.post<{ Body: TaskBody }>("/api/taken", { schema: { body: object(taskBody, ["titel"]) } }, async (req) => {
    const n = merged(req, req.body), now = Date.now();
    // Kan `voor` niet, dan komt de taak er ook niet.
    return db.transaction(() => {
      const r = db.prepare(`INSERT INTO tasks (user_id, list_id, title, note, due, remind_at, repeat, repeat_day, tz, created, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(n.user_id, n.list_id, n.title, n.note, n.due, n.remind_at, n.repeat, n.repeat_day, n.tz, now, now);
      const t = own(req, r.lastInsertRowid);
      if (t.list_id !== null) erbij("tasklist", t.list_id, [t.id], uid(req));
      zetTeam(uid(req), t, req.body);
      return compleet(t);
    })();
  });
  app.patch<{ Params: { id: string }; Body: TaskBody }>("/api/taken/:id", { schema: { body: object(taskBody) } }, async (req) => {
    const t = own(req, req.params.id, true), n = merged(req, req.body, t);
    return db.transaction(() => {
      // Naar een lijst van een ander, of eruit: eerst los van de oude lijst, zodat ook die bij iedereen ververst (src/stand.ts).
      if (n.user_id !== t.user_id) db.prepare("UPDATE tasks SET list_id = NULL WHERE id = ?").run(t.id);
      db.prepare("UPDATE tasks SET user_id=@user_id, list_id=@list_id, title=@title, note=@note, due=@due, remind_at=@remind_at, reminded_at=@reminded_at, repeat=@repeat, repeat_day=@repeat_day, tz=@tz, updated=@updated WHERE id=@id")
        .run({ ...n, updated: Date.now(), id: t.id });
      const nu = own(req, t.id);
      if (nu.list_id !== null && nu.list_id !== t.list_id) erbij("tasklist", nu.list_id, [t.id], uid(req));
      zetTeam(uid(req), nu, req.body);
      return compleet(nu);
    })();
  });
  /** Afvinken, of weer openzetten. Twee keer afvinken doet niets extra's: `datum` is de keer die je afvinkt. */
  app.post<{ Params: { id: string }; Body: { klaar: boolean; datum?: string | null } }>("/api/taken/:id/klaar", {
    schema: { body: object({ klaar: boolean, datum: orNull(day) }, ["klaar"]) },
  }, async (req) => {
    const t = own(req, req.params.id, true);
    if (!req.body.klaar) { db.prepare("UPDATE tasks SET done_at = NULL, updated = ? WHERE id = ?").run(Date.now(), t.id); return compleet(own(req, t.id)); }
    if (t.done_at || t.deleted_at || (req.body.datum !== undefined && req.body.datum !== t.due)) return compleet(t);
    const nu = complete(t);
    teamKlaar(uid(req), nu);
    return compleet(nu);
  });
  app.delete<{ Params: { id: string } }>("/api/taken/:id", async (req) => {
    db.prepare("UPDATE tasks SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ?").run(Date.now(), own(req, req.params.id, true).id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/taken/:id/terugzetten", async (req) => {
    const t = own(req, req.params.id, true);
    db.prepare("UPDATE tasks SET deleted_at = NULL WHERE id = ?").run(t.id);
    return compleet(own(req, t.id));
  });
}

// ───────── Notities ─────────

interface NoteRow { id: number; user_id: number; title: string; body: string; pinned: number; created: number; updated: number; deleted_at: number | null }

export function notitieRoutes(app: FastifyInstance) {
  setup(app);
  const own = (req: FastifyRequest, id: unknown, mag: "zien" | "schrijven" | "eigenaar" = "zien") => {
    const me = uid(req), n = db.prepare(`SELECT * FROM user_notes n WHERE id = ? AND ${notitieAccessSql("n")}`).get(Number(id), me, me) as NoteRow | undefined;
    if (!n) throw fail(404, "Deze notitie bestaat niet meer");
    if (mag === "schrijven" && n.user_id !== me && !resourceAccess("note", n.id, me, true)) throw fail(403, KIJKEN);
    if (mag === "eigenaar" && n.user_id !== me) throw fail(403, "Alleen de eigenaar van deze notitie kan dit");
    return n;
  };
  /** Van wie de notitie is (null = van jou), of je hem deelt, en wat je ermee mag. Bovenaan zetten is alleen van de eigenaar. */
  const delen = (req: FastifyRequest, n: NoteRow) => {
    const [d] = withSharing("note", [{ id: n.id, ownerId: n.user_id }], uid(req)), eigen = n.user_id === uid(req);
    return { ...short(n), vast: eigen && !!n.pinned, eigenaar: d.ownerName, gedeeld: d.shared, schrijven: eigen || resourceAccess("note", n.id, uid(req), true), omgeving: plekVan(uid(req), "notitie", n.id, n.user_id)?.id, deling: d.shareId, herhaal: herhaalt(n.id) };
  };
  /** Zonder de tekst zelf: antwoorden op wijzigingen worden bewaard om dubbel werk te voorkomen. */
  const short = (n: NoteRow) => ({ id: n.id, titel: n.title, vast: !!n.pinned, gewijzigd: n.updated, gemaakt: n.created, weg: n.deleted_at });

  app.get<{ Querystring: { q?: string; prullenbak?: string; sorteer?: Notitievolgorde; vanaf?: number; aantal?: number; omgeving?: number } }>("/api/notities", {
    schema: { querystring: object({ q: string(200), prullenbak: string(5), sorteer: { enum: Object.keys(NOTITIEVOLGORDE) }, omgeving: integer(0), ...page }) },
  }, async (req) => {
    const q = req.query, me = uid(req), where = [notitieAccessSql("n"), `deleted_at IS ${q.prullenbak ? "NOT " : ""}NULL`], params: unknown[] = [me, me];
    // Op de woorden zelf, en (als dat aan staat) ook op notities die er in andere woorden over gaan.
    const over = q.q?.trim() && !q.prullenbak ? await notitiesOverBinnen(me, q.q, 2500) : [], z = plat(q.q).trim(), RAAK = "instr(plat(concat_ws(' ', title, body)), ?) > 0";
    if (z) { where.push(`(${RAAK} OR n.id IN (SELECT value FROM json_each(?)))`); params.push(z, JSON.stringify(over)); }
    where.push(inOmgevingSql(me, q.omgeving, "notitie", "n.id", "n.user_id"));
    const sql = `FROM user_notes n WHERE ${where.join(" AND ")}`;
    // Zoeken leest de tekst van elke notitie: dat gaat naast de cloud.
    const lees = (sql: string) => (z ? ernaast(sql) : db.prepare(sql));
    const rows = await lees(`SELECT id, user_id, title, (pinned AND user_id = ?) AS pinned, created, updated, deleted_at, substr(body, 1, 400) AS body${metOmgeving(me, "notitie", "n.id", "n.user_id")} ${sql} ORDER BY ${over.length ? `${RAAK} DESC, ` : ""}${q.prullenbak ? "deleted_at DESC" : `pinned DESC, ${NOTITIEVOLGORDE[q.sorteer ?? "gewijzigd"]}`}, id DESC LIMIT ? OFFSET ?`)
      .all(me, ...params, ...(over.length ? [z] : []), q.aantal ?? 100, q.vanaf ?? 0) as (NoteRow & { omgeving?: number })[];
    const lijstjes = lijstjesVan(rows.map((n) => n.id)), van = withSharing("note", rows.map((n) => ({ id: n.id, ownerId: n.user_id })), me);
    return { totaal: await lees(`SELECT COUNT(*) ${sql}`).pluck().get(...params) as number, bewaarDagen: bewaarDagen(me), items: rows.map((n, i) => ({ ...short(n), ...(n.omgeving ? { omgeving: n.omgeving } : {}), eigenaar: van[i].ownerName, gedeeld: van[i].shared, begin: n.body.replace(/\s+/g, " ").trim().slice(0, 160), kaart: n.body.trim(), ...(lijstjes.has(n.id) ? { lijstje: lijstjes.get(n.id) } : {}) })) };
  });
  app.get<{ Params: { id: string } }>("/api/notities/:id", async (req) => { const n = own(req, req.params.id); return { ...delen(req, n), tekst: n.body }; });

  app.post<{ Body: { titel?: string; tekst?: string } }>("/api/notities", { schema: { body: object({ titel: string(500), tekst: string(200_000) }) } }, async (req) => {
    const titel = (req.body.titel ?? "").trim(), tekst = req.body.tekst ?? "", now = Date.now();
    if (!titel && !tekst.trim()) throw fail(400, "De notitie is nog leeg");
    if ((db.prepare("SELECT COUNT(*) FROM user_notes WHERE user_id = ?").pluck().get(uid(req)) as number) >= MAX_NOTES) throw fail(400, "Je hebt te veel notities. Verwijder eerst wat oude notities.");
    const r = db.prepare("INSERT INTO user_notes (user_id, title, body, created, updated) VALUES (?,?,?,?,?)").run(uid(req), titel, tekst, now, now);
    plaatsNieuw(req, uid(req), "notitie", Number(r.lastInsertRowid));
    return delen(req, own(req, r.lastInsertRowid));
  });
  /** `basis` = het moment van de versie die je aan het bewerken was. Is de notitie intussen elders gewijzigd, dan wordt er niets overschreven. */
  app.patch<{ Params: { id: string }; Body: { titel?: string; tekst?: string; vast?: boolean; basis?: number } }>("/api/notities/:id", {
    schema: { body: object({ titel: string(500), tekst: string(200_000), vast: boolean, basis: integer() }) },
  }, async (req) => {
    const b = req.body, text = b.titel !== undefined || b.tekst !== undefined; if (text) bewaarNu("notitie", Number(req.params.id)); // typt er iemand in, dan is dit niet meer de nieuwste
    const n = own(req, req.params.id, b.vast === undefined ? "schrijven" : "eigenaar");
    if (text && b.basis === undefined) throw fail(400, "Haal eerst de nieuwste versie op");
    if (text && b.basis !== n.updated) throw fail(409, "Deze notitie is intussen ergens anders gewijzigd");
    if (n.deleted_at) throw fail(409, "Deze notitie ligt in de prullenbak");
    // Vastzetten is geen wijziging van de tekst: wie de notitie elders open heeft, kan gewoon verder.
    db.transaction(() => {
      if (b.titel !== undefined && b.titel.trim() !== n.title || b.tekst !== undefined && b.tekst !== n.body) onthoudVersie(n, [uid(req)]);
      db.prepare("UPDATE user_notes SET title = ?, body = ?, pinned = ?, updated = ? WHERE id = ?")
        .run(b.titel?.trim() ?? n.title, b.tekst ?? n.body, (b.vast ?? !!n.pinned) ? 1 : 0, text ? Math.max(Date.now(), n.updated + 1) : n.updated, n.id);
    })();
    return delen(req, own(req, n.id));
  });
  /** Naar de prullenbak; wat daar al ligt gaat definitief weg. */
  app.delete<{ Params: { id: string } }>("/api/notities/:id", async (req) => {
    bewaarNu("notitie", Number(req.params.id)); const n = own(req, req.params.id, "eigenaar");
    if (n.deleted_at) db.transaction(() => { stopDelen("note", n.id); db.prepare("DELETE FROM user_notes WHERE id = ?").run(n.id); })();
    else db.prepare("UPDATE user_notes SET deleted_at = ? WHERE id = ?").run(Date.now(), n.id);
    return { ok: true, prullenbak: !n.deleted_at };
  });
  app.post<{ Params: { id: string } }>("/api/notities/:id/terugzetten", async (req) => {
    const n = own(req, req.params.id, "eigenaar");
    db.prepare("UPDATE user_notes SET deleted_at = NULL WHERE id = ?").run(n.id);
    return delen(req, own(req, n.id));
  });
}
