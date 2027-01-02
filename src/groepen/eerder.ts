/**
 * Een groep die een lid zelf maakte is om samen te delen; over de mensen erin beslist de beheerder pas als de eigenaar van de cloud dat aanzet
 * (`groepBeslist`). Een nieuwe groep krijgt dat bij het maken. Groepen die leden eerder maakten, staan in het logboek van de cloud: die vinden we hier.
 * Dit is een ronde en geen migratie, want alleen de leider mag dit schrijven. Wat er al staat blijft zoals de eigenaar het koos.
 */
import { runtime } from "../cluster/runtime.js";
import { db, setSetting } from "../db.js";
import { OWNER_ID } from "../users.js";
import { beslistSleutel } from "./index.js";

export function eerderRonde() {
  if (!runtime.isLeader() || runtime.featuresBlocked()) return;
  const l = db.prepare(`SELECT g.user_id FROM groepen g WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.key = ? || g.user_id)
    AND EXISTS (SELECT 1 FROM cloud_log l WHERE l.over = g.user_id AND l.soort = 'groep-bij' AND l.wie <> ? AND l.at >= ?)`).pluck().all(beslistSleutel(""), OWNER_ID, Date.UTC(2027, 0, 1)) as number[];
  for (const id of l) setSetting(beslistSleutel(id), "0");
}
