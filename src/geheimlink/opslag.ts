/**
 * Geheim versturen: een tekst of bestand met een link die vanzelf ophoudt. Wat er bewaard wordt.
 *
 * Het toestel van de afzender versleutelt alles (web/shared/geheimlink.js, daar staat ook de opzet). De sleutel staat alleen in de link, achter het hekje, en
 * dat stuk stuurt een browser nooit mee. Deze kant kan de inhoud dus niet lezen, ook niet in een back-up van later. Wat hier wel te zien is: hoe groot het
 * ongeveer is, wanneer het gemaakt en geopend werd, en de naam die je het zelf in je lijst geeft.
 */
import crypto from "node:crypto";
import { fail } from "../bestanden/basis.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db, getSetting, setSetting } from "../db.js";
import { wisDelen } from "../kluis/deel.js";
import { removeUnreferencedFiles } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";

export const DEEL = "geheimlink", GEHEIM_FEATURE = "geheimlink-v1", UUR = 3600_000;
FEATURES.push(GEHEIM_FEATURE);
const sleutelKeuzes = (me: number) => `geheimlink:${me}`;
registreerVertrek({ id: DEEL, naam: "Geheimen met een link", eigen: true, tabellen: ["geheimlinks", "geheimlink_keren"], wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key = ?").run(sleutelKeuzes(wie)); } });

export interface Geheim {
  id: string; user_id: number; token_hash: string; soort: "tekst" | "bestand"; naam: string; kop: string | null; bewijs: string; slot: number; toon: number;
  delen: number; klaar: number; max: number | null; opened: number; last_opened: number | null; created: number; expires: number;
}
/** Delen van 2 MB: samen 500 MB (web/shared/geheimlink.js). De pagina van de ander houdt alles vast tot het wordt opgeslagen. */
export const MAX_DELEN = 250, MAX_GEHEIMEN = 100;
export const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(GEHEIM_FEATURE) ? "Je servers worden nog bijgewerkt. Een geheim versturen kan zodra alle dataservers de nieuwste versie draaien." : null);
export const haal = (id: string) => db.prepare("SELECT * FROM geheimlinks WHERE id = ?").get(id) as Geheim | undefined;
/** Zo vaak geopend als het mocht. */
export const isOp = (g: Pick<Geheim, "max" | "opened">) => g.max !== null && g.opened >= g.max;

// ───────── Wat je standaard kiest ─────────

/** `uren` null = zo lang als een link bij jou standaard werkt; `keer` null = zo vaak als nodig. */
export interface Keuzes { uren: number | null; keer: number | null; verberg: boolean; toon: boolean }
export const keuzesVan = (me: number): Keuzes => { let k = {}; try { k = JSON.parse(getSetting(sleutelKeuzes(me)) ?? "{}"); } catch { /* dan de gewone */ } return { uren: null, keer: 1, verberg: false, toon: true, ...k }; };
export const zetKeuzes = (me: number, k: Keuzes) => setSetting(sleutelKeuzes(me), JSON.stringify(k));

// ───────── Openen ─────────

export const OP = "Dit is al geopend, en vaker kan het niet.", WEG = "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.";
/** Zo lang mag dezelfde pagina het nog eens ophalen als de verbinding wegviel. Een groot bestand kost tijd: 20 seconden per deel van 2 MB erbij. */
const nogEven = (g: Geheim) => (g.soort === "tekst" ? 10 * 60_000 : UUR + g.delen * 20_000);
const nummer = (id: string, kaart: string) => sha(`${id}:${kaart}`);
/**
 * Eén keer openen. `kaart` bedenkt de pagina van de ontvanger zelf en houdt hij voor zich: komt het antwoord niet aan, dan vraagt diezelfde pagina het nog
 * eens zonder dat het weer telt. `telt` is onwaar als de afzender zijn eigen link bekijkt.
 */
export const open = (id: string, kaart: string, telt: boolean, nu = Date.now()) => db.transaction((): { g: Geheim; nieuw: boolean } => {
  const g = haal(id), nr = nummer(id, kaart), tot = db.prepare("SELECT tot FROM geheimlink_keren WHERE id = ?").pluck().get(nr) as number | undefined;
  if (!g || !g.klaar || g.expires <= nu) throw fail(404, WEG);
  if (g.kop && tot !== undefined && tot > nu) return { g, nieuw: false };
  if (!g.kop || (telt && isOp(g))) throw fail(410, OP);
  db.prepare("INSERT INTO geheimlink_keren (id,link_id,user_id,op,tot) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET op = excluded.op, tot = excluded.tot").run(nr, id, g.user_id, nu, nu + nogEven(g));
  if (telt) db.prepare("UPDATE geheimlinks SET opened = opened + 1, last_opened = ? WHERE id = ?").run(nu, id);
  return { g: haal(id)!, nieuw: telt };
})();
export const magDeel = (id: string, kaart: string, nu = Date.now()) => !!db.prepare("SELECT 1 FROM geheimlink_keren WHERE id = ? AND tot > ?").get(nummer(id, kaart), nu);

// ───────── Weg ─────────

/** Helemaal weg: de link werkt meteen niet meer. In een oude back-up staat het nog wel, maar zonder de link kan niemand het lezen. */
export function wis(ids: string[]) {
  const gone: string[] = [];
  db.transaction(() => { for (const id of ids) { gone.push(...wisDelen(id)); db.prepare("DELETE FROM geheimlink_keren WHERE link_id = ?").run(id); db.prepare("DELETE FROM geheimlinks WHERE id = ?").run(id); } })();
  removeUnreferencedFiles(gone);
}
/** Alleen de inhoud. In je lijst blijft staan dat en wanneer het geopend is, tot de link zou aflopen. */
function maakLeeg(ids: string[]) {
  const gone: string[] = [];
  db.transaction(() => { for (const id of ids) { gone.push(...wisDelen(id)); db.prepare("UPDATE geheimlinks SET kop = NULL WHERE id = ?").run(id); } })();
  removeUnreferencedFiles(gone);
}
/** Elke minuut: wat voorbij is of half bleef steken gaat weg, en wat op is wordt leeggemaakt. */
export function geheimRonde(nu = Date.now()) {
  if (!runtime.isLeader() || dicht()) return;
  const ids = (sql: string, ...w: number[]) => db.prepare(`${sql} LIMIT 50`).pluck().all(...w) as string[];
  const weg = ids("SELECT id FROM geheimlinks WHERE expires <= ?", nu), half = ids("SELECT id FROM geheimlinks WHERE klaar = 0 AND created < ?", nu - 24 * UUR);
  if (weg.length || half.length) wis([...new Set([...weg, ...half])]);
  const op = ids("SELECT id FROM geheimlinks g WHERE kop IS NOT NULL AND max IS NOT NULL AND opened >= max AND NOT EXISTS (SELECT 1 FROM geheimlink_keren k WHERE k.link_id = g.id AND k.tot > ?)", nu);
  if (op.length) maakLeeg(op);
  if (ids("SELECT id FROM geheimlink_keren WHERE tot <= ?", nu).length) db.prepare("DELETE FROM geheimlink_keren WHERE tot <= ?").run(nu);
}
