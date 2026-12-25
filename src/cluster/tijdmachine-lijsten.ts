/**
 * Tijdmachine voor contacten, notities en taken: wat was er toen dat nu weg of anders is, en gekozen dingen terugzetten.
 * `past` is de back-up van toen, `main` de gegevens van nu; alles alleen van de gebruiker die ernaar vraagt.
 */
import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { db } from "../db.js";

type Rij = Record<string, unknown>;
export interface Gekozen { contacts?: string[]; notes?: number[]; tasks?: number[] }

export function lijstenVerschil(cur: Database.Database, u: number) {
  return {
    contacts: cur.prepare(`
      SELECT p.id, p.name, p.email, p.phone, CASE WHEN c.id IS NULL THEN 'verwijderd' ELSE 'gewijzigd' END AS reason
        FROM past.contacts p LEFT JOIN main.contacts c ON c.id = p.id AND c.user_id = p.user_id
       WHERE p.user_id = ? AND (c.id IS NULL OR c.vcard != p.vcard) ORDER BY p.name COLLATE NOCASE LIMIT 500`).all(u) as Rij[],
    notes: cur.prepare(`
      SELECT p.id, p.title, substr(p.body, 1, 80) AS body, p.updated,
             CASE WHEN n.id IS NULL THEN 'verwijderd' WHEN n.deleted_at IS NOT NULL THEN 'in prullenbak' ELSE 'gewijzigd' END AS reason
        FROM past.user_notes p LEFT JOIN main.user_notes n ON n.id = p.id AND n.user_id = p.user_id
       WHERE p.user_id = ? AND p.deleted_at IS NULL AND (n.id IS NULL OR n.deleted_at IS NOT NULL OR n.title != p.title OR n.body != p.body)
       ORDER BY p.updated DESC LIMIT 500`).all(u) as Rij[],
    // Afvinken en de volgende keer van een herhalende taak horen bij gewoon gebruik; die tellen niet als wijziging.
    tasks: cur.prepare(`
      SELECT p.id, p.title, p.due, l.name AS list,
             CASE WHEN t.id IS NULL THEN 'verwijderd' WHEN t.deleted_at IS NOT NULL THEN 'in prullenbak' ELSE 'gewijzigd' END AS reason
        FROM past.tasks p LEFT JOIN main.tasks t ON t.id = p.id AND t.user_id = p.user_id LEFT JOIN past.task_lists l ON l.id = p.list_id
       WHERE p.user_id = ? AND p.deleted_at IS NULL AND (t.id IS NULL OR t.deleted_at IS NOT NULL OR t.title != p.title OR t.note != p.note
             OR (p.repeat = '' AND t.done_at IS NULL AND t.due IS NOT p.due))
       ORDER BY p.done_at IS NOT NULL, p.updated DESC LIMIT 500`).all(u) as Rij[],
  };
}

/** Binnen de transactie van het terugzetten. Een notitie die nu anders is blijft staan: de oude komt ernaast. */
export function lijstenTerug(past: Database.Database, me: number, gekozen: Gekozen) {
  const now = Date.now(), klaar = { contacts: 0, notes: 0, tasks: 0 };
  const toen = (table: string, id: unknown) => past.prepare(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`).get(id, me) as Rij | undefined;
  const nu = (table: string, id: unknown) => db.prepare(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`).get(id, me) as Rij | undefined;
  const erbij = (table: string, row: Rij) => {
    const cols = Object.keys(row);
    return Number(db.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c] as never)).lastInsertRowid);
  };
  for (const id of gekozen.contacts ?? []) {
    const r = toen("contacts", id); if (!r) continue;
    if (nu("contacts", id)) db.prepare("UPDATE contacts SET name=?, email=?, phone=?, vcard=?, revision=revision+1, updated=? WHERE id=?").run(r.name, r.email, r.phone, r.vcard, now, id);
    else erbij("contacts", { ...r, id: db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(id) ? crypto.randomUUID() : id, revision: Number(r.revision) + 1, updated: now });
    klaar.contacts++;
  }
  for (const id of gekozen.notes ?? []) {
    const r = toen("user_notes", id), n = r && nu("user_notes", id); if (!r) continue;
    if (n?.deleted_at && n.title === r.title && n.body === r.body) db.prepare("UPDATE user_notes SET deleted_at = NULL WHERE id = ?").run(id);
    else { const { id: _, ...rest } = r; erbij("user_notes", { ...rest, pinned: 0, updated: now, deleted_at: null }); }
    klaar.notes++;
  }
  /** De lijst van toen, of anders een lijst met die naam. */
  const lijst = (id: unknown): number | null => {
    if (id === null || nu("task_lists", id)) return id as number | null;
    const l = toen("task_lists", id); if (!l) return null;
    const zelfde = db.prepare("SELECT id FROM task_lists WHERE user_id = ? AND name = ? ORDER BY id").pluck().get(me, l.name) as number | undefined;
    return zelfde ?? erbij("task_lists", { user_id: me, name: l.name, created: now });
  };
  for (const id of gekozen.tasks ?? []) {
    const r = toen("tasks", id); if (!r) continue;
    // Een herinnering die al voorbij is, gaat niet alsnog af.
    const { id: _, ...rest } = r, row: Rij = { ...rest, list_id: lijst(r.list_id), updated: now, deleted_at: null, reminded_at: r.reminded_at ?? (Number(r.remind_at) < now && r.remind_at !== null ? now : null) };
    if (nu("tasks", id)) { const cols = Object.keys(row); db.prepare(`UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).run(...cols.map((c) => row[c] as never), id); }
    else erbij("tasks", row);
    klaar.tasks++;
  }
  return klaar;
}
