/** Wat er in een omgeving kan horen: hoe het heet, wat iemand heeft, en hoe er een bij komt als een omgeving er nog geen heeft. */
import { db } from "../db.js";
import { groepenVan } from "../groepen/index.js";
import { mijnPostvakken, postvak } from "../postvakken/toegang.js";
import type { DingSoort, Omgeving } from "./index.js";
import { resourceAccess } from "../delen/toegang.js";

/** `eigenaar` = van wie het is (jij, een ander of een groep). `nieuw` = hier kun jij iets nieuws in zetten en het is van jou. */
export interface Ding { id: number | string; naam: string; eigenaar: number; nieuw?: boolean }
/** `mag` = hoort dit ding bij jou, als het niet in de lijst staat (losse foto's zijn er te veel). `na` = wat er meegaat als je het verplaatst. */
interface Kind { lijst: (me: number) => Ding[]; mag?: (me: number, id: number | string) => boolean; na?: (me: number, id: number, omgeving: number) => void; maak?: (me: number, o: Omgeving) => number }

const gedeeld = (kind: string) => `(SELECT resource_id FROM resource_shares WHERE kind = '${kind}' AND member_id = ? AND status = 'accepted')`;
export const DINGEN: Record<DingSoort, Kind> = {
  postvak: { lijst: (me) => mijnPostvakken(me).map((id) => ({ id, naam: id === me ? "Mijn postvak" : postvak(id)?.name ?? "", eigenaar: id })) },
  gesprek: { lijst: () => [], mag: (me, id) => mijnPostvakken(me).includes(Number(String(id).split(":")[0])) },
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
  // Alles wat bovenaan staat hoort ergens; wat in een map zit, gaat met die map mee. In de lijst alleen de mappen.
  bestand: {
    lijst: (me) => db.prepare(`SELECT id, name AS naam, user_id AS eigenaar FROM files WHERE is_folder = 1 AND deleted_at IS NULL AND ((user_id = ? AND parent_id IS NULL) OR id IN ${gedeeld("file")}) ORDER BY user_id != ?, name COLLATE NOCASE, id`).all(me, me, me) as Ding[],
    mag: (me, id) => !!db.prepare(`SELECT 1 FROM files WHERE id = ? AND deleted_at IS NULL AND ((user_id = ? AND parent_id IS NULL) OR id IN ${gedeeld("file")})`).get(id, me, me),
  },
  adresboek: {
    // 0 = je eigen contacten, zonder adresboek.
    lijst: (me) => [{ id: 0, naam: "Mijn contacten", eigenaar: me, nieuw: true }, ...(db.prepare(`SELECT id, name AS naam, user_id AS eigenaar FROM adresboeken WHERE user_id = ? OR id IN ${gedeeld("addressbook")} ORDER BY user_id != ?, name COLLATE NOCASE, id`)
      .all(me, me, me) as Ding[]).map((b) => ({ ...b, nieuw: b.eigenaar === me }))],
    maak: (me, o) => Number(db.prepare("INSERT INTO adresboeken (user_id, name, gemaakt) VALUES (?,?,?)").run(me, o.naam, Date.now()).lastInsertRowid),
  },
  wiki: { lijst: (me) => db.prepare(`SELECT id, name AS naam, user_id AS eigenaar FROM wiki_ruimtes WHERE deleted_at IS NULL AND (user_id = ? OR id IN ${gedeeld("wiki")}) ORDER BY user_id != ?, name COLLATE NOCASE, id`).all(me, me, me) as Ding[] },
  album: {
    lijst: (me) => db.prepare(`SELECT id, name AS naam, user_id AS eigenaar FROM albums WHERE user_id = ? OR id IN ${gedeeld("album")} ORDER BY user_id != ?, name COLLATE NOCASE, id`).all(me, me, me) as Ding[],
    na: (me, id, omgeving) => {
      db.prepare(`INSERT INTO omgeving_plek (user_id, soort, ding, omgeving_id) SELECT p.user_id, 'foto', CAST(p.id AS TEXT), ? FROM album_photos ap JOIN photos p ON p.id = ap.photo_id WHERE ap.album_id = ? AND p.user_id = ?
        ON CONFLICT(user_id, soort, ding) DO UPDATE SET omgeving_id = excluded.omgeving_id`).run(omgeving, id, me);
    },
  },
  foto: { lijst: () => [], mag: (me, id) => !!db.prepare("SELECT 1 FROM photos WHERE id = ? AND user_id = ?").get(id, me) },
  notitie: { lijst: () => [], mag: (me, id) => resourceAccess("note", id, me) },
  // Een map op je telefoon: nieuwe foto's daaruit komen in deze omgeving (src/photos/routes.ts).
  telefoonmap: { lijst: (me) => (db.prepare("SELECT ding FROM omgeving_plek WHERE user_id = ? AND soort = 'telefoonmap' ORDER BY ding").pluck().all(me) as string[]).map((naam) => ({ id: naam, naam, eigenaar: me })), mag: (_me, id) => typeof id === "string" && !!id },
  // Opslag bij een andere dienst die daar blijft staan en hier te zien is (src/gdrive/elders.ts), en albums uit een andere cloud (src/verbonden/albums.ts).
  elders: { lijst: (me) => db.prepare("SELECT koppeling_id AS id, mapnaam AS naam, user_id AS eigenaar, gemaakt FROM gdrive_bron WHERE user_id = ? AND koppeling_id IN (SELECT koppeling_id FROM gdrive_elders) UNION ALL SELECT id, naam, user_id, gemaakt FROM verbonden_delingen WHERE user_id = ? AND soort = 'album' AND stand = 'ja' ORDER BY 4, 1").all(me, me) as Ding[] },
  groep: { lijst: (me) => groepenVan(me).map((g) => ({ id: g.id, naam: g.naam, eigenaar: g.id })) },
};
