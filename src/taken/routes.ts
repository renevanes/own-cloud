import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { blocked, checkZone, complete, fail, formatDay, parseDay, REPEATS, TRASH_DAYS, type Repeat, type TaskRow } from "./store.js";

const MAX_TASKS = 20_000, MAX_NOTES = 10_000, MAX_LISTS = 100, MAX_TIME = 7_258_118_400_000;
const orNull = (schema: unknown) => ({ anyOf: [schema, { type: "null" }] });
const boolean = { type: "boolean" }, day = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const like = (term: string) => `%${term.normalize("NFC").trim().replace(/[\\%_]/g, "\\$&")}%`;
const page = { vanaf: integer(0), aantal: integer(1, 200) };
const DAY = 864e5;

function title(input: string): string {
  const t = input.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!t) throw fail(400, "Schrijf eerst op wat je wilt doen");
  return t;
}

/** Taken en notities horen bij één gebruiker; delen kan (nog) niet. */
function setup(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
}

// ───────── Taken ─────────

export const taskView = (t: TaskRow) => ({ id: t.id, titel: t.title, notitie: t.note, lijst: t.list_id, datum: t.due, herinnering: t.remind_at, herhaal: t.repeat, klaar: t.done_at, gewijzigd: t.updated });

type TaskBody = { titel?: string; notitie?: string; lijst?: number | null; datum?: string | null; herinnering?: number | null; herhaal?: Repeat; tz?: string };
const taskBody = { titel: string(500), notitie: string(20_000), lijst: orNull(integer(1)), datum: orNull(day), herinnering: orNull(integer(1, MAX_TIME)), herhaal: { enum: REPEATS }, tz: string(100) };

export function takenRoutes(app: FastifyInstance) {
  setup(app);
  const own = (req: FastifyRequest, id: unknown) => {
    const t = db.prepare("SELECT * FROM tasks WHERE id = ? AND user_id = ?").get(Number(id), uid(req)) as TaskRow | undefined;
    if (!t) throw fail(404, "Deze taak bestaat niet meer");
    return t;
  };
  const list = (req: FastifyRequest, id: unknown) => {
    const l = db.prepare("SELECT id, name FROM task_lists WHERE id = ? AND user_id = ?").get(Number(id), uid(req)) as { id: number; name: string } | undefined;
    if (!l) throw fail(404, "Deze lijst bestaat niet meer");
    return l;
  };

  /** Vult aan wat er niet in staat en controleert het geheel. */
  function merged(req: FastifyRequest, b: TaskBody, old?: TaskRow) {
    const next = {
      title: b.titel === undefined ? old!.title : title(b.titel), note: b.notitie ?? old?.note ?? "",
      list_id: b.lijst === undefined ? old?.list_id ?? null : b.lijst, due: b.datum === undefined ? old?.due ?? null : b.datum,
      remind_at: b.herinnering === undefined ? old?.remind_at ?? null : b.herinnering, repeat: b.herhaal ?? old?.repeat ?? "",
      tz: b.tz === undefined ? old?.tz ?? "Europe/Amsterdam" : checkZone(b.tz),
    };
    if (next.list_id !== null) list(req, next.list_id);
    if (next.due !== null) parseDay(next.due);
    if (next.repeat && !next.due) throw fail(400, "Kies een datum als de taak moet herhalen");
    // Een taak van de 31e die nu op 28 februari staat, blijft een taak van de 31e.
    let repeatDay = next.repeat ? Number(next.due!.slice(8)) : null;
    if (repeatDay && old?.repeat === next.repeat && old.repeat_day! > repeatDay && formatDay(parseDay(next.due!) + DAY).endsWith("-01")) repeatDay = old.repeat_day;
    return { ...next, repeat_day: repeatDay, reminded_at: old && next.remind_at === old.remind_at ? old.reminded_at : null };
  }

  app.get("/api/taken/lijsten", async (req) => {
    const count = db.prepare("SELECT COUNT(*) FROM tasks WHERE user_id = ? AND list_id IS ? AND done_at IS NULL AND deleted_at IS NULL").pluck();
    const lists = db.prepare("SELECT id, name FROM task_lists WHERE user_id = ? ORDER BY name COLLATE NOCASE, id").all(uid(req)) as { id: number; name: string }[];
    return [{ id: null, naam: "Mijn taken", open: count.get(uid(req), null) }, ...lists.map((l) => ({ id: l.id, naam: l.name, open: count.get(uid(req), l.id) }))];
  });
  app.post<{ Body: { naam: string } }>("/api/taken/lijsten", { schema: { body: object({ naam: string(100) }, ["naam"]) } }, async (req) => {
    const naam = title(req.body.naam);
    if ((db.prepare("SELECT COUNT(*) FROM task_lists WHERE user_id = ?").pluck().get(uid(req)) as number) >= MAX_LISTS) throw fail(400, `Je kunt hooguit ${MAX_LISTS} lijsten maken`);
    return { id: Number(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(uid(req), naam, Date.now()).lastInsertRowid), naam };
  });
  app.patch<{ Params: { id: string }; Body: { naam: string } }>("/api/taken/lijsten/:id", { schema: { body: object({ naam: string(100) }, ["naam"]) } }, async (req) => {
    const l = list(req, req.params.id), naam = title(req.body.naam);
    db.prepare("UPDATE task_lists SET name = ? WHERE id = ?").run(naam, l.id);
    return { id: l.id, naam };
  });
  /** De taken in de lijst blijven bestaan: ze gaan naar "Mijn taken". */
  app.delete<{ Params: { id: string } }>("/api/taken/lijsten/:id", async (req) => {
    const l = list(req, req.params.id);
    db.transaction(() => {
      db.prepare("UPDATE tasks SET list_id = NULL WHERE list_id = ?").run(l.id);
      db.prepare("DELETE FROM task_lists WHERE id = ?").run(l.id);
    })();
    return { ok: true };
  });

  /**
   * Eén bladzijde taken. lijst = nummer of "geen" (Mijn taken); tot = met een datum tot en met die dag; klaar = wat af is.
   */
  app.get<{ Querystring: { lijst?: string; van?: string; tot?: string; q?: string; klaar?: string; vanaf?: number; aantal?: number } }>("/api/taken", {
    schema: { querystring: object({ lijst: { type: "string", pattern: "^(geen|[1-9]\\d{0,14})$" }, van: day, tot: day, q: string(200), klaar: string(5), ...page }) },
  }, async (req) => {
    const q = req.query, where = ["user_id = ?", "deleted_at IS NULL", q.klaar ? "done_at IS NOT NULL" : "done_at IS NULL"], params: unknown[] = [uid(req)];
    if (q.lijst === "geen") where.push("list_id IS NULL");
    else if (q.lijst) { where.push("list_id = ?"); params.push(list(req, q.lijst).id); }
    if (q.van) { where.push("due >= ?"); params.push(q.van); }
    if (q.tot) { where.push("due <= ?"); params.push(q.tot); }
    if (q.q?.trim()) { where.push("(title LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')"); params.push(like(q.q), like(q.q)); }
    const sql = `FROM tasks WHERE ${where.join(" AND ")}`;
    const rows = db.prepare(`SELECT * ${sql} ORDER BY ${q.klaar ? "done_at DESC, id DESC" : "due IS NULL, due, remind_at IS NULL, remind_at, id"} LIMIT ? OFFSET ?`).all(...params, q.aantal ?? 100, q.vanaf ?? 0) as TaskRow[];
    return { totaal: db.prepare(`SELECT COUNT(*) ${sql}`).pluck().get(...params) as number, items: rows.map(taskView) };
  });

  /** Voor de telefoon: open herinneringen van het afgelopen etmaal en de komende maand. De telefoon zet zelf de wekker. */
  app.get("/api/taken/herinneringen", async (req) => (db.prepare(`SELECT id, title, due, remind_at FROM tasks WHERE user_id = ? AND remind_at BETWEEN ? AND ? AND done_at IS NULL AND deleted_at IS NULL
    ORDER BY remind_at, id LIMIT 200`).all(uid(req), Date.now() - DAY, Date.now() + 31 * DAY) as TaskRow[]).map((t) => ({ id: t.id, titel: t.title, datum: t.due, herinnering: t.remind_at })));

  app.get<{ Params: { id: string } }>("/api/taken/:id", async (req) => taskView(own(req, req.params.id)));
  app.post<{ Body: TaskBody }>("/api/taken", { schema: { body: object(taskBody, ["titel"]) } }, async (req) => {
    const me = uid(req), n = merged(req, req.body), now = Date.now();
    if ((db.prepare("SELECT COUNT(*) FROM tasks WHERE user_id = ?").pluck().get(me) as number) >= MAX_TASKS) throw fail(400, "Je hebt te veel taken. Verwijder eerst wat oude taken.");
    const r = db.prepare(`INSERT INTO tasks (user_id, list_id, title, note, due, remind_at, repeat, repeat_day, tz, created, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(me, n.list_id, n.title, n.note, n.due, n.remind_at, n.repeat, n.repeat_day, n.tz, now, now);
    return taskView(own(req, r.lastInsertRowid));
  });
  app.patch<{ Params: { id: string }; Body: TaskBody }>("/api/taken/:id", { schema: { body: object(taskBody) } }, async (req) => {
    const t = own(req, req.params.id), n = merged(req, req.body, t);
    db.prepare("UPDATE tasks SET list_id=@list_id, title=@title, note=@note, due=@due, remind_at=@remind_at, reminded_at=@reminded_at, repeat=@repeat, repeat_day=@repeat_day, tz=@tz, updated=@updated WHERE id=@id")
      .run({ ...n, updated: Date.now(), id: t.id });
    return taskView(own(req, t.id));
  });
  /** Afvinken, of weer openzetten. Twee keer afvinken doet niets extra's: `datum` is de keer die je afvinkt. */
  app.post<{ Params: { id: string }; Body: { klaar: boolean; datum?: string | null } }>("/api/taken/:id/klaar", {
    schema: { body: object({ klaar: boolean, datum: orNull(day) }, ["klaar"]) },
  }, async (req) => {
    const t = own(req, req.params.id);
    if (!req.body.klaar) { db.prepare("UPDATE tasks SET done_at = NULL, updated = ? WHERE id = ?").run(Date.now(), t.id); return taskView(own(req, t.id)); }
    if (t.done_at || t.deleted_at || (req.body.datum !== undefined && req.body.datum !== t.due)) return taskView(t);
    return taskView(complete(t));
  });
  app.delete<{ Params: { id: string } }>("/api/taken/:id", async (req) => {
    db.prepare("UPDATE tasks SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ?").run(Date.now(), own(req, req.params.id).id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/taken/:id/terugzetten", async (req) => {
    const t = own(req, req.params.id);
    db.prepare("UPDATE tasks SET deleted_at = NULL WHERE id = ?").run(t.id);
    return taskView(own(req, t.id));
  });
}

// ───────── Notities ─────────

interface NoteRow { id: number; user_id: number; title: string; body: string; pinned: number; created: number; updated: number; deleted_at: number | null }

export function notitieRoutes(app: FastifyInstance) {
  setup(app);
  const own = (req: FastifyRequest, id: unknown) => {
    const n = db.prepare("SELECT * FROM user_notes WHERE id = ? AND user_id = ?").get(Number(id), uid(req)) as NoteRow | undefined;
    if (!n) throw fail(404, "Deze notitie bestaat niet meer");
    return n;
  };
  /** Zonder de tekst zelf: antwoorden op wijzigingen worden bewaard om dubbel werk te voorkomen. */
  const short = (n: NoteRow) => ({ id: n.id, titel: n.title, vast: !!n.pinned, gewijzigd: n.updated, weg: n.deleted_at });

  app.get<{ Querystring: { q?: string; prullenbak?: string; vanaf?: number; aantal?: number } }>("/api/notities", {
    schema: { querystring: object({ q: string(200), prullenbak: string(5), ...page }) },
  }, async (req) => {
    const q = req.query, where = ["user_id = ?", `deleted_at IS ${q.prullenbak ? "NOT " : ""}NULL`], params: unknown[] = [uid(req)];
    if (q.q?.trim()) { where.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')"); params.push(like(q.q), like(q.q)); }
    const sql = `FROM user_notes WHERE ${where.join(" AND ")}`;
    const rows = db.prepare(`SELECT id, title, pinned, updated, deleted_at, substr(body, 1, 300) AS body ${sql} ORDER BY ${q.prullenbak ? "deleted_at DESC" : "pinned DESC, updated DESC"}, id DESC LIMIT ? OFFSET ?`)
      .all(...params, q.aantal ?? 100, q.vanaf ?? 0) as NoteRow[];
    return { totaal: db.prepare(`SELECT COUNT(*) ${sql}`).pluck().get(...params) as number, bewaarDagen: TRASH_DAYS, items: rows.map((n) => ({ ...short(n), begin: n.body.replace(/\s+/g, " ").trim().slice(0, 160) })) };
  });
  app.get<{ Params: { id: string } }>("/api/notities/:id", async (req) => { const n = own(req, req.params.id); return { ...short(n), tekst: n.body }; });

  app.post<{ Body: { titel?: string; tekst?: string } }>("/api/notities", { schema: { body: object({ titel: string(500), tekst: string(200_000) }) } }, async (req) => {
    const titel = (req.body.titel ?? "").trim(), tekst = req.body.tekst ?? "", now = Date.now();
    if (!titel && !tekst.trim()) throw fail(400, "De notitie is nog leeg");
    if ((db.prepare("SELECT COUNT(*) FROM user_notes WHERE user_id = ?").pluck().get(uid(req)) as number) >= MAX_NOTES) throw fail(400, "Je hebt te veel notities. Verwijder eerst wat oude notities.");
    const r = db.prepare("INSERT INTO user_notes (user_id, title, body, created, updated) VALUES (?,?,?,?,?)").run(uid(req), titel, tekst, now, now);
    return short(own(req, r.lastInsertRowid));
  });
  /** `basis` = het moment van de versie die je aan het bewerken was. Is de notitie intussen elders gewijzigd, dan wordt er niets overschreven. */
  app.patch<{ Params: { id: string }; Body: { titel?: string; tekst?: string; vast?: boolean; basis?: number } }>("/api/notities/:id", {
    schema: { body: object({ titel: string(500), tekst: string(200_000), vast: boolean, basis: integer() }) },
  }, async (req) => {
    const n = own(req, req.params.id), b = req.body, text = b.titel !== undefined || b.tekst !== undefined;
    if (text && b.basis === undefined) throw fail(400, "Haal eerst de nieuwste versie op");
    if (text && b.basis !== n.updated) throw fail(409, "Deze notitie is intussen ergens anders gewijzigd");
    if (n.deleted_at) throw fail(409, "Deze notitie ligt in de prullenbak");
    // Vastzetten is geen wijziging van de tekst: wie de notitie elders open heeft, kan gewoon verder.
    db.prepare("UPDATE user_notes SET title = ?, body = ?, pinned = ?, updated = ? WHERE id = ?")
      .run(b.titel?.trim() ?? n.title, b.tekst ?? n.body, (b.vast ?? !!n.pinned) ? 1 : 0, text ? Math.max(Date.now(), n.updated + 1) : n.updated, n.id);
    return short(own(req, n.id));
  });
  /** Naar de prullenbak; wat daar al ligt gaat definitief weg. */
  app.delete<{ Params: { id: string } }>("/api/notities/:id", async (req) => {
    const n = own(req, req.params.id);
    if (n.deleted_at) db.prepare("DELETE FROM user_notes WHERE id = ?").run(n.id);
    else db.prepare("UPDATE user_notes SET deleted_at = ? WHERE id = ?").run(Date.now(), n.id);
    return { ok: true, prullenbak: !n.deleted_at };
  });
  app.post<{ Params: { id: string } }>("/api/notities/:id/terugzetten", async (req) => {
    const n = own(req, req.params.id);
    db.prepare("UPDATE user_notes SET deleted_at = NULL WHERE id = ?").run(n.id);
    return short(own(req, n.id));
  });
}
