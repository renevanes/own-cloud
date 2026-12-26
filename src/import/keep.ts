/**
 * Notities uit Google Keep en taken uit Google Tasks, zoals ze in een Google-export (Takeout) zitten: Keep als één JSON-bestand per
 * notitie, Tasks als één Tasks.json met alle lijsten. Wat er al is (zelfde moment gemaakt) slaan we over, dus opnieuw importeren kan altijd.
 */
import { binnenIn } from "../omgevingen/binnen.js";
import { db } from "../db.js";
import { blocked, formatDay } from "../taken/store.js";

const MAX_TASKS = 20_000, MAX_NOTES = 10_000;
export interface Lijstjes { added: number; skipped: number; failed: number }
export const NOTITIE = /(^|\/)(Google )?Keep\/[^/]+\.json$/i, TAKEN = /(^|\/)(Tasks|Taken)\.json$/i;
/** Plaatjes en geluid bij een notitie: die kan een notitie hier niet tonen, dus die komen in Bestanden (bestanden.ts). */
export const NOTITIE_BIJLAGE = /(^|\/)(Google )?Keep\/[^/]+\.(jpe?g|png|gif|webp|3gp|amr|m4a|aac|mp4)$/i;

type Json = Record<string, unknown>;
const tekst = (v: unknown, max: number) => (typeof v === "string" ? v.normalize("NFC").replace(/\r\n/g, "\n").slice(0, max) : "");
const lijst = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === "object") : []);
const usec = (v: unknown) => { const n = Math.floor(Number(v) / 1000); return n > 0 && n < 7_258_118_400_000 ? n : null; };
const iso = (v: unknown) => { const n = typeof v === "string" ? Date.parse(v) : NaN; return n > 0 ? n : null; };
const lees = (json: string): Json => { let j; try { j = JSON.parse(json); } catch { /* zie hieronder */ } if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("niet leesbaar"); return j; };
const aantal = (table: string, u: number) => db.prepare(`SELECT COUNT(*) FROM ${table} WHERE user_id = ?`).pluck().get(u) as number;

export function importKeep(json: string, u: number, uit: Lijstjes, binnen = binnenIn(u)) {
  const n = lees(json);
  if (n.isTrashed === true) return;
  const punten = lijst(n.listContent).map((i) => `${i.isChecked === true ? "☑" : "☐"} ${tekst(i.text, 5000)}`);
  const labels = lijst(n.labels).map((l) => tekst(l.name, 100).trim()).filter(Boolean).map((l) => `#${l.replace(/\s+/g, "-")}`);
  const links = lijst(n.annotations).map((a) => tekst(a.url, 2000)).filter((x) => /^https?:/.test(x));
  let body = [tekst(n.textContent, 200_000), punten.join("\n")].filter(Boolean).join("\n");
  const bijlagen = lijst(n.attachments).map((a) => tekst(a.filePath, 200)).filter(Boolean);
  const extra = [...(bijlagen.length ? [`Bestanden, map Google Keep: ${bijlagen.join(", ")}`] : []), ...links.filter((l) => !body.includes(l)), labels.join(" ")].filter(Boolean).join("\n");
  if (extra) body = body ? `${body}\n\n${extra}` : extra;
  body = body.slice(0, 200_000);
  const title = tekst(n.title, 500).replace(/\s+/g, " ").trim();
  if (!title && !body.trim()) return;
  if (blocked()) throw new Error(blocked()!);
  const updated = usec(n.userEditedTimestampUsec), created = usec(n.createdTimestampUsec) ?? updated;
  const er = created ? db.prepare("SELECT 1 FROM user_notes WHERE user_id = ? AND created = ?").get(u, created) : db.prepare("SELECT 1 FROM user_notes WHERE user_id = ? AND title = ? AND body = ?").get(u, title, body);
  if (er) { uit.skipped++; return; }
  if (aantal("user_notes", u) >= MAX_NOTES) { uit.failed++; return; }
  const nu = Date.now();
  const r = db.prepare("INSERT INTO user_notes (user_id, title, body, pinned, created, updated) VALUES (?,?,?,?,?,?)").run(u, title, body, n.isPinned === true ? 1 : 0, created ?? nu, updated ?? created ?? nu);
  binnen.zet("notitie", Number(r.lastInsertRowid));
  uit.added++;
}

/** De eigen eerste lijst van Google wordt "Mijn taken"; andere lijsten houden hun naam. Af blijft af. */
export function importTasks(json: string, u: number, uit: Lijstjes, binnen = binnenIn(u)) {
  const j = lees(json);
  if (blocked()) throw new Error(blocked()!);
  db.transaction(() => {
    let ruimte = MAX_TASKS - aantal("tasks", u);
    lijst(j.items).forEach((l, i) => {
      const items = lijst(l.items).filter((t) => t.deleted !== true && tekst(t.title, 500).trim());
      if (!items.length) return;
      let listId: number | null = binnen.lijst();
      const naam = tekst(l.title, 100).replace(/\s+/g, " ").trim();
      if (i > 0 && naam) {
        const er = db.prepare("SELECT id FROM task_lists WHERE user_id = ? AND name = ? ORDER BY id").pluck().get(u, naam) as number | undefined;
        if (er !== undefined) listId = er;
        else if (aantal("task_lists", u) < 100) { listId = Number(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(u, naam, Date.now()).lastInsertRowid); binnen.zet("takenlijst", listId); }
      }
      for (const t of items) {
        const title = tekst(t.title, 500).replace(/\s+/g, " ").trim(), created = iso(t.created) ?? iso(t.updated), nu = Date.now();
        const wanneer = iso(t.due) ?? iso(lijst(t.scheduled_time).find((s) => s.current === true)?.start ?? lijst(t.scheduled_time)[0]?.start);
        const due = wanneer ? formatDay(wanneer) : null, klaar = t.status === "completed" ? iso(t.completed) ?? iso(t.updated) ?? nu : null;
        const er = created ? db.prepare("SELECT 1 FROM tasks WHERE user_id = ? AND created = ? AND title = ?").get(u, created, title) : db.prepare("SELECT 1 FROM tasks WHERE user_id = ? AND title = ? AND due IS ?").get(u, title, due);
        if (er) { uit.skipped++; continue; }
        if (ruimte-- <= 0) { uit.failed++; continue; }
        db.prepare("INSERT INTO tasks (user_id, list_id, title, note, due, repeat, tz, done_at, created, updated) VALUES (?,?,?,?,?,'','Europe/Amsterdam',?,?,?)")
          .run(u, listId, title, tekst(t.notes, 20_000), due, klaar, created ?? nu, iso(t.updated) ?? created ?? nu);
        uit.added++;
      }
    });
  })();
}
