// taal: niet vertalen, dit zijn alleen vragen aan de database
// Wat het scherm van de kopie aan de database vraagt (KopieDb.java). Apart, zodat de proeven precies deze vragen op een echte back-up doen
// (test/telefoonkopie.test.ts). Alles gaat alleen over de eigenaar zelf en de gedeelde postvakken waar die bij hoort: van de anderen in de cloud zit
// alles wel in de kopie, maar dit scherm laat het niet zien.
import { plat } from "/shared/plat.js";

const IK = 1;
export const BLAD = 40;

/** De postvakken: dat van jezelf, en gedeelde waar je bij hoort. */
export const vakken = () => ({ sql: "SELECT p.user_id AS id, COALESCE(p.address, u.name) AS naam FROM postvakken p JOIN postvak_leden l ON l.postvak_id = p.user_id AND l.user_id = ? JOIN users u ON u.id = p.user_id WHERE u.status = 'active' ORDER BY naam", waarden: [IK] });
export const mappen = (vak = IK) => ({ sql: "SELECT folder AS map, COUNT(*) AS aantal, SUM(is_read = 0) AS nieuw FROM messages WHERE user_id = ? GROUP BY folder", waarden: [vak] });

/** Een zoekwoord als patroon dat ook met accenten past: waar een accent op kan, mag elke letter staan. Wat te ruim is, valt er bij `past` uit. */
const patroon = (woord) => `%${plat(woord).replace(/[\\%_]/g, "\\$&").replace(/[aceinosuyz]/g, "_")}%`;
const woorden = (zoek) => plat(zoek).split(/\s+/).filter(Boolean).slice(0, 6);
const filter = (zoek, kolommen) => woorden(zoek).map((w) => ({ sql: ` AND (${kolommen.map((k) => `${k} LIKE ? ESCAPE '\\'`).join(" OR ")})`, waarden: kolommen.map(() => patroon(w)) }));
/** Staat elk woord er echt in? */
export const past = (zoek, ...tekst) => { const t = plat(tekst.join(" ")); return woorden(zoek).every((w) => t.includes(w)); };

export function mails({ vak = IK, map = "inbox", zoek = "", vanaf = 0, aantal = BLAD } = {}) {
  const f = filter(zoek, ["subject", "from_name", "from_addr", "to_addrs"]);
  return {
    // Bij zoeken alles behalve de prullenbak en spam, net als in je cloud.
    sql: `SELECT id, folder AS map, from_name, from_addr, to_addrs, subject, snippet, date, is_read FROM messages WHERE user_id = ?${zoek ? " AND folder NOT IN ('trash','spam')" : " AND folder = ?"}${f.map((x) => x.sql).join("")} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`,
    waarden: [vak, ...(zoek ? [] : [map]), ...f.flatMap((x) => x.waarden), aantal, vanaf],
  };
}
// Een rij groter dan 2 MB past niet door Android heen.
export const mail = (id) => ({ sql: "SELECT id, folder AS map, from_name, from_addr, to_addrs, cc_addrs, subject, date, substr(body_text, 1, 300000) AS tekst, substr(body_html, 1, 600000) AS html FROM messages WHERE id = ?", waarden: [id] });
export const bijlagen = (id) => ({ sql: "SELECT filename AS naam, mime, size, path AS pad FROM attachments WHERE message_id = ? ORDER BY id LIMIT 100", waarden: [id] });

/** Afspraken die in deze periode kunnen vallen; herhalingen rekent het scherm uit. */
export const afspraken = (van, tot) => ({ sql: "SELECT e.id, e.uid, e.calendar_id, e.title, substr(e.description, 1, 20000) AS description, e.location, e.start, e.\"end\", e.all_day, e.tz, e.rrule, e.exdates, e.reminder_min, c.color, c.name AS agenda FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE e.user_id = ? AND e.start < ? AND (e.rrule IS NOT NULL OR e.\"end\" >= ?) ORDER BY e.start LIMIT 5000", waarden: [IK, tot, van] });

export const contacten = () => ({ sql: "SELECT id, name AS naam, email, phone AS telefoon FROM contacts WHERE user_id = ? ORDER BY name COLLATE NOCASE LIMIT 20000", waarden: [IK] });
export const contact = (id) => ({ sql: "SELECT name AS naam, email, phone AS telefoon, substr(vcard, 1, 100000) AS vcard FROM contacts WHERE id = ?", waarden: [id] });

export const taken = () => ({ sql: "SELECT t.id, t.title AS titel, substr(t.note, 1, 20000) AS notitie, t.due AS dag, COALESCE(l.name, '') AS lijst FROM tasks t LEFT JOIN task_lists l ON l.id = t.list_id WHERE t.user_id = ? AND t.done_at IS NULL AND t.deleted_at IS NULL ORDER BY t.due IS NULL, t.due, t.id LIMIT 2000", waarden: [IK] });

export const notities = () => ({ sql: "SELECT id, title AS titel, substr(body, 1, 200) AS begin, updated AS gewijzigd FROM user_notes WHERE user_id = ? AND deleted_at IS NULL ORDER BY pinned DESC, updated DESC LIMIT 5000", waarden: [IK] });
export const notitie = (id) => ({ sql: "SELECT title AS titel, substr(body, 1, 500000) AS tekst, updated AS gewijzigd FROM user_notes WHERE id = ?", waarden: [id] });

export function bestanden({ map = null, zoek = "", vanaf = 0, aantal = BLAD } = {}) {
  const f = filter(zoek, ["name"]);
  return {
    sql: `SELECT id, name AS naam, is_folder AS is_map, size, path AS pad, updated AS gewijzigd FROM files WHERE user_id = ? AND deleted_at IS NULL${zoek ? "" : " AND parent_id IS ?"}${f.map((x) => x.sql).join("")} ORDER BY is_folder DESC, name COLLATE NOCASE LIMIT ? OFFSET ?`,
    waarden: [IK, ...(zoek ? [] : [map]), ...f.flatMap((x) => x.waarden), aantal, vanaf],
  };
}
export const map = (id) => ({ sql: "SELECT id, name AS naam, parent_id AS boven FROM files WHERE id = ?", waarden: [id] });

export const fotos = (vanaf = 0, aantal = 60) => ({ sql: "SELECT id, filename AS naam, mime, taken_at AS op, is_video AS film, path AS pad, thumb_path AS klein FROM photos WHERE user_id = ? AND deleted_at IS NULL ORDER BY taken_at DESC, id DESC LIMIT ? OFFSET ?", waarden: [IK, aantal, vanaf] });
export const aantallen = () => ({ sql: "SELECT (SELECT COUNT(*) FROM messages WHERE user_id = ? AND folder NOT IN ('trash','spam')) AS mail, (SELECT COUNT(*) FROM events WHERE user_id = ?) AS agenda, (SELECT COUNT(*) FROM contacts WHERE user_id = ?) AS contacten, (SELECT COUNT(*) FROM tasks WHERE user_id = ? AND done_at IS NULL AND deleted_at IS NULL) AS taken, (SELECT COUNT(*) FROM user_notes WHERE user_id = ? AND deleted_at IS NULL) AS notities, (SELECT COUNT(*) FROM files WHERE user_id = ? AND deleted_at IS NULL AND is_folder = 0) AS bestanden, (SELECT COUNT(*) FROM photos WHERE user_id = ? AND deleted_at IS NULL) AS fotos", waarden: Array(7).fill(IK) });
