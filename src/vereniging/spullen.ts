/**
 * Wat iemand van zichzelf met het bestuur deelt, zoals een eigen map of agenda. Gaat hij uit de groep, dan stopt dat delen (groepen/delen.ts) en zou het bestuur het kwijt
 * zijn. Daarom komt er eerst een kopie bij de groep. Wie weggaat houdt zijn eigen exemplaar; het bestuur kon er al bij, dus er gaat niets open wat dicht was.
 */
import { getFile } from "../bestanden/basis.js";
import { copyTree, freeName, treeSize } from "../bestanden/store.js";
import { db } from "../db.js";
import { TABLE, type SharedKind } from "../delen/toegang.js";
import { deelMetGroep, delingenVan, type Deling } from "../groepen/delen.js";
import { groepsmap } from "../groepen/routes.js";
import { bewaarNu } from "../samen/index.js";
import { reserveSpace } from "../work.js";

export interface Ding { soort: SharedKind; id: number; naam: string; /** Kan de cloud er een kopie van maken? */ kan: boolean }
/** Foto's, adresboeken en een wiki hangen vast aan hun eigenaar: die zet hij zelf over. */
const KAN: readonly SharedKind[] = ["file", "calendar", "tasklist", "note"];
const volgt = (id: number) => !!db.prepare("SELECT 1 FROM agenda_volgen WHERE calendar_id = ?").get(id); // een agenda die iets volgt vult zichzelf: een kopie zou stilstaan
function ding(d: Deling): Ding | null {
  const r = db.prepare(`SELECT * FROM ${TABLE[d.kind]} WHERE id = ?`).get(d.resource_id) as { name?: string; title?: string; body?: string; deleted_at?: number | null } | undefined; if (!r || r.deleted_at) return null;
  return { soort: d.kind, id: d.resource_id, naam: r.name || r.title || (r.body ?? "").trim().split("\n")[0].slice(0, 80), kan: KAN.includes(d.kind) && !(d.kind === "calendar" && volgt(d.resource_id)) };
}
export const spullenVan = (v: number, wie: number): Ding[] => delingenVan({ groep: v, owner: wie }).map(ding).filter((d): d is Ding => !!d);

const dubbel = (tabel: string, id: number, anders: Record<string, unknown>) => {
  const { id: _weg, ...r } = db.prepare(`SELECT * FROM ${tabel} WHERE id = ?`).get(id) as Record<string, unknown>, rij: Record<string, unknown> = { ...r, ...anders }, k = Object.keys(rij);
  return Number(db.prepare(`INSERT INTO ${tabel} (${k.map((x) => `"${x}"`).join(", ")}) VALUES (${k.map((x) => `@${x}`).join(", ")})`).run(rij).lastInsertRowid);
};
/** Zet van alles een kopie bij de groep, en deelt die met het bestuur. Aanroepen binnen een transactie: past het niet, dan verandert er niets. */
export function bewaarKopie(v: number, wie: number): number {
  const nu = Date.now(); let n = 0;
  for (const d of spullenVan(v, wie)) {
    if (!d.kan) continue; n++; const samen = (id: number) => deelMetGroep({ groep_id: v, kind: d.soort, resource_id: id, owner_id: v, role: "write" });
    if (d.soort === "file") {
      const f = getFile(d.id)!, map = groepsmap(v), vrij = reserveSpace(v, treeSize(f.id)), naam = freeName(v, map, f.name, !!f.is_folder);
      try { copyTree(f, v, map, naam); } finally { vrij(); }
    } else if (d.soort === "calendar") {
      const id = dubbel("calendars", d.id, { user_id: v }); samen(id);
      // Een losse keer van een reeks heet naar zijn reeks ("reeks#keer"): met hetzelfde voorvoegsel blijven ze bij elkaar.
      db.prepare(`INSERT INTO events (uid, calendar_id, title, description, location, start, end, all_day, tz, rrule, exdates, reminder_min, updated, user_id)
        SELECT ? || uid, ?, title, description, location, start, end, all_day, tz, rrule, exdates, reminder_min, ?, ? FROM events WHERE calendar_id = ?`).run(["bestuur", id, ""].join("-"), id, nu, v, d.id);
    } else if (d.soort === "tasklist") {
      const id = dubbel("task_lists", d.id, { user_id: v, created: nu }); samen(id);
      db.prepare(`INSERT INTO tasks (user_id, list_id, title, note, due, remind_at, reminded_at, repeat, repeat_day, tz, done_at, created, updated)
        SELECT ?, ?, title, note, due, remind_at, CASE WHEN remind_at <= ? THEN ? ELSE reminded_at END, repeat, repeat_day, tz, done_at, created, ? FROM tasks WHERE list_id = ? AND deleted_at IS NULL ORDER BY id`).run(v, id, nu, nu, nu, d.id);
    } else { bewaarNu("notitie", d.id); samen(dubbel("user_notes", d.id, { user_id: v, pinned: 0, created: nu, updated: nu })); }
  }
  return n;
}
