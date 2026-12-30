/** Wat er gebeurt als delen stopt. */
import type { SharedKind } from "./toegang.js";
import { db } from "../db.js";
import { uitTeam } from "../taken/team.js";

/** Zo heten ze bij de omgevingen (src/omgevingen). */
const PLEK: Partial<Record<SharedKind, string>> = { calendar: "agenda", tasklist: "takenlijst", album: "album", note: "notitie", addressbook: "adresboek", file: "bestand", wiki: "wiki" };
/** Het delen stopt omdat het ding zelf verdwijnt. */
export function stopDelen(kind: SharedKind, id: number) {
  if (PLEK[kind]) db.prepare("DELETE FROM omgeving_plek WHERE soort=? AND ding=?").run(PLEK[kind], String(id)); // een nummer kan opnieuw gebruikt worden
  for (const s of db.prepare("SELECT kind, resource_id, member_id FROM resource_shares WHERE kind=? AND resource_id=?").all(kind, id) as Deling[]) if (kind === "tasklist") uitTeam(id, s.member_id);
  for (const tabel of ["resource_shares", "groep_delingen"]) db.prepare(`DELETE FROM ${tabel} WHERE kind=? AND resource_id=?`).run(kind, id);
}
export type Deling = { kind: string; resource_id: number; member_id: number };
/** Delen stopt voor iemand. Album: de foto's die diegene er zelf in zette, gaan er weer uit (ze blijven in zijn eigen foto's). Takenlijst: hij doet er geen taken meer. */
export function doetNietMeerMee(share: Deling) {
  if (share.kind === "tasklist") uitTeam(share.resource_id, share.member_id);
  if (share.kind === "album") db.prepare("DELETE FROM album_photos WHERE album_id=? AND photo_id IN (SELECT id FROM photos WHERE user_id=?)").run(share.resource_id, share.member_id);
}
