/** Wat er in een omgeving kan horen: hoe het heet, wat iemand heeft, en hoe er een bij komt als een omgeving er nog geen heeft. */
import { db } from "../db.js";
import { groepenVan } from "../groepen/index.js";
import { mijnPostvakken, postvak } from "../postvakken/toegang.js";
import type { DingSoort, Omgeving } from "./index.js";

/** `eigenaar` = van wie het is (jij, een ander of een groep). `nieuw` = hier kun jij iets nieuws in zetten en het is van jou. */
export interface Ding { id: number; naam: string; eigenaar: number; nieuw?: boolean }
interface Kind { lijst: (me: number) => Ding[]; maak?: (me: number, o: Omgeving) => number }

const gedeeld = (kind: string) => `(SELECT resource_id FROM resource_shares WHERE kind = '${kind}' AND member_id = ? AND status = 'accepted')`;
export const DINGEN: Record<DingSoort, Kind> = {
  postvak: { lijst: (me) => mijnPostvakken(me).map((id) => ({ id, naam: id === me ? "Mijn postvak" : postvak(id)?.name ?? "", eigenaar: id })) },
  agenda: {
    lijst: (me) => (db.prepare(`SELECT id, name AS naam, user_id AS eigenaar, id IN (SELECT calendar_id FROM agenda_volgen) AS volgt FROM calendars WHERE user_id = ? OR id IN ${gedeeld("calendar")} ORDER BY user_id != ?, id`)
      .all(me, me, me) as (Ding & { volgt: number })[]).map(({ volgt, ...a }) => ({ ...a, nieuw: a.eigenaar === me && !volgt })),
    maak: (me, o) => Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?,?,?)").run(o.naam, o.kleur, me).lastInsertRowid),
  },
  takenlijst: {
    // 0 = Mijn taken, de lijst zonder lijst.
    lijst: (me) => [{ id: 0, naam: "Mijn taken", eigenaar: me, nieuw: true }, ...(db.prepare(`SELECT id, name AS naam, user_id AS eigenaar FROM task_lists WHERE user_id = ? OR id IN ${gedeeld("tasklist")} ORDER BY user_id != ?, name COLLATE NOCASE, id`)
      .all(me, me, me) as Ding[]).map((l) => ({ ...l, nieuw: l.eigenaar === me }))],
    maak: (me, o) => Number(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(me, o.naam, Date.now()).lastInsertRowid),
  },
  groep: { lijst: (me) => groepenVan(me).map((g) => ({ id: g.id, naam: g.naam, eigenaar: g.id })) },
};
