/** Wie waar bij mag: wat van jezelf is en wat met je gedeeld is. */
import { db } from "../db.js";

export type SharedKind = "calendar" | "album" | "file" | "tasklist" | "note" | "addressbook" | "wiki";
export const TABLE = { calendar: "calendars", album: "albums", file: "files", tasklist: "task_lists", note: "user_notes", addressbook: "adresboeken", wiki: "wiki_ruimtes" } as const;
const PRULLENBAK: SharedKind[] = ["file", "note", "wiki"];
export function resourceOwner(kind: SharedKind, id: unknown): number | null {
  return (db.prepare(`SELECT user_id FROM ${TABLE[kind]} WHERE id=?${PRULLENBAK.includes(kind) ? " AND deleted_at IS NULL" : ""}`).get(id) as { user_id: number } | undefined)?.user_id ?? null;
}
export function resourceAccess(kind: SharedKind, id: unknown, userId: number, write = false) {
  const owner = resourceOwner(kind, id);
  if (owner === null) return false;
  // Een agenda die iets volgt vult zichzelf: niemand wijzigt daar iets in, ook de eigenaar niet.
  if (write && kind === "calendar" && db.prepare("SELECT 1 FROM agenda_volgen WHERE calendar_id=?").get(id)) return false;
  if (owner === userId) return true;
  const row = db.prepare("SELECT role FROM resource_shares WHERE kind=? AND resource_id=? AND member_id=? AND status='accepted'").get(kind, id, userId) as { role: string } | undefined;
  return !!row && (!write || row.role === "write");
}
export const calendarAccessSql = (alias: string) => `(${alias}.user_id = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.kind='calendar' AND rs.resource_id=${alias}.calendar_id AND rs.member_id=? AND rs.status='accepted'))`;
export const gedeeld = (kind: SharedKind) => `(SELECT rs.resource_id FROM resource_shares rs WHERE rs.kind='${kind}' AND rs.member_id=? AND rs.status='accepted')`;
const vanAnder = (taak: string, ik: string) => `EXISTS (SELECT 1 FROM taak_team k WHERE k.task_id = ${taak}.id AND k.wie <> ${ik})`;
/**
 * Twee keer dezelfde gebruiker: taken van jezelf, en die in een lijst die met je gedeeld is. `doen` = alleen wat jij kunt doen: waar je
 * mag wijzigen, en niet wat een ander op zich nam (src/taken/team.ts).
 */
export const takenAccessSql = (alias: string, doen = false) => (doen
  ? `((${alias}.user_id = ? AND NOT ${vanAnder(alias, `${alias}.user_id`)}) OR ${alias}.id IN (SELECT ts.id FROM resource_shares rs JOIN tasks ts ON ts.list_id = rs.resource_id
      WHERE rs.kind='tasklist' AND rs.member_id=? AND rs.status='accepted' AND rs.role='write' AND NOT ${vanAnder("ts", "rs.member_id")}))`
  : `(${alias}.user_id = ? OR ${alias}.list_id IN ${gedeeld("tasklist")})`);
/** Twee keer dezelfde gebruiker: notities van jezelf en die met je gedeeld zijn (niet uit de prullenbak van de ander). */
export const notitieAccessSql = (alias: string) => `(${alias}.user_id = ? OR (${alias}.deleted_at IS NULL AND ${alias}.id IN ${gedeeld("note")}))`;
/** Wie er naast de eigenaar in een gedeelde takenlijst mag schrijven. */
export const lijstLeden = (lijst: number | null) => (lijst === null ? [] : db.prepare("SELECT member_id FROM resource_shares WHERE kind='tasklist' AND resource_id=? AND status='accepted' AND role='write'").pluck().all(lijst) as number[]);
/** Drie keer dezelfde gebruiker: van jezelf, in een album van jezelf, of in een album dat met je gedeeld is. */
export const photoAccessSql = (alias: string) => `(${alias}.user_id=? OR (${alias}.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM album_photos ap JOIN albums a ON a.id=ap.album_id WHERE ap.photo_id=${alias}.id AND (
      a.user_id=? OR EXISTS (SELECT 1 FROM resource_shares s WHERE s.kind='album' AND s.resource_id=a.id AND s.member_id=? AND s.status='accepted')))))`;
export function accessiblePhoto(id: unknown, userId: number) {
  return !!db.prepare(`SELECT 1 FROM photos p WHERE p.id=? AND ${photoAccessSql("p")}`).get(id, userId, userId, userId);
}
