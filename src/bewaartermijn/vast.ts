/**
 * Wat nu niet weg mag: een bestand of map die iemand tot een datum vastzette, en alles waarvan de bewaartermijn nog loopt en dat zo lang moet blijven.
 * Staat los van de rest, want alles wat iets weggooit vraagt het hier: Bestanden (bestanden/bewaard.ts en store.ts) en Mail (`magMailWeg`).
 *
 * Voor een bestand telt de termijn van de dichtstbijzijnde map erboven. Voor mail met meer labels telt de langste.
 */
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { blijftTot, grens, type Daarna, type Loop } from "./kern.js";

export const FEATURE = "bewaartermijn-v1";
export interface Regel extends Loop { id: string; user_id: number; soort: "map" | "label" | "mailmap"; ding: string; vast: 0 | 1 | 2; daarna: Daarna; open: number; door: number; gemaakt: number; gewijzigd: number }
/** `anders`: de inhoud mag ook niet veranderen. `map`: het ligt vast door deze map erboven, dus eruit halen kan ook niet. */
export interface Slot { tot: string; anders: boolean; map: number | null }

const kan = () => !runtime.featureMissing(FEATURE);
export const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
export const regelsVan = (user: number, soort: Regel["soort"]) => db.prepare("SELECT * FROM bewaarregels WHERE user_id = ? AND soort = ?").all(user, soort) as Regel[];

// ───────── Bestanden ─────────

/** Het item zelf en alle mappen erboven, van dichtbij naar ver. */
const omhoog = (id: number) => db.prepare("WITH RECURSIVE t(id, n) AS (SELECT ?, 0 UNION SELECT f.parent_id, t.n + 1 FROM files f JOIN t ON f.id = t.id WHERE f.parent_id IS NOT NULL AND t.n < 100) SELECT id FROM t ORDER BY n").pluck().all(id) as number[];
/** Alles onder `id`, zonder in een map te gaan die zelf een termijn heeft. */
export const ONDER = (over: string) => `WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT f.id FROM files f JOIN t ON f.parent_id = t.id WHERE f.deleted_at IS NULL AND f.id NOT IN (${over || "0"}))`;
export const MOMENT = { wijziging: "f.updated", jaar: "f.updated", komst: "f.created" } as const;

/** Wat er in `id` zit (of `id` zelf) en onder deze termijn valt: tot wanneer blijft het nieuwste? null = alles mag weg. */
function nogVast(r: Regel, id: number, alle: Regel[], vandaag: string): string | null {
  const andere = alle.filter((x) => x.id !== r.id && Number(x.ding) !== id).map((x) => Number(x.ding)).join(",");
  const nieuwst = db.prepare(`${ONDER(andere)} SELECT MAX(${MOMENT[r.vanaf]}) FROM t JOIN files f ON f.id = t.id WHERE f.is_folder = 0 AND f.deleted_at IS NULL`).pluck().get(id) as number | null;
  return nieuwst !== null && nieuwst >= grens(r, vandaag) ? blijftTot(r, nieuwst) : null;
}
/** Wat dit bestand of deze map, met alles erin, tegenhoudt. null = vrij. */
export function slotOp(f: { id: number; user_id: number }, vandaag = dagHier()): Slot | null {
  if (!kan()) return null;
  const los = db.prepare("SELECT file_id, tot FROM vastgezet WHERE user_id = ? AND tot >= ?").all(f.user_id, vandaag) as { file_id: number; tot: string }[], regels = regelsVan(f.user_id, "map");
  if (!los.length && !regels.some((r) => r.vast)) return null;
  const op = omhoog(f.id), plek = new Map(op.map((id, n) => [id, n]));
  let uit: Slot | null = null;
  const erbij = (tot: string | null, anders: boolean, map: number | null) => { if (tot) uit = { tot: uit && uit.tot > tot ? uit.tot : tot, anders: anders || !!uit?.anders, map: uit?.map ?? map }; };
  for (const v of los) {
    if (plek.has(v.file_id)) erbij(v.tot, true, v.file_id === f.id ? null : v.file_id);
    else if (omhoog(v.file_id).includes(f.id)) erbij(v.tot, true, null);
  }
  const boven = regels.filter((r) => plek.has(Number(r.ding))).sort((a, b) => plek.get(Number(a.ding))! - plek.get(Number(b.ding))!)[0];
  if (boven?.vast) erbij(nogVast(boven, f.id, regels, vandaag), boven.vast === 2, Number(boven.ding) === f.id ? null : Number(boven.ding));
  for (const r of regels) if (r.vast && r !== boven && omhoog(Number(r.ding)).includes(f.id)) erbij(nogVast(r, Number(r.ding), regels, vandaag), r.vast === 2, null);
  return uit;
}
const datum = (dag: string) => new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
/** Gooit een fout als dit niet weg mag, of (met `anders`) als de inhoud niet mag veranderen. */
export function magBestand(f: { id: number; user_id: number; is_folder: number }, anders = false) {
  const s = slotOp(f); if (!s || (anders && !s.anders)) return; const tot = datum(s.tot);
  if (anders) throw fout(423, `Dit bestand ligt vast tot en met ${tot}. Tot die tijd kan er niets anders in komen. Bij Bewaartermijnen zie je waarom.`);
  if (f.is_folder) throw fout(423, `In deze map ligt iets vast tot en met ${tot}. Daarom kan hij niet weg. Bij Bewaartermijnen zie je waarom.`);
  throw fout(423, s.map ? `Dit bestand ligt vast tot en met ${tot}, door de map waar het in staat. Daarom kan het niet weg.` : `Dit bestand ligt vast tot en met ${tot}. Daarom kan het niet weg.`);
}
/** Wat vastligt door de map waar het in staat, blijft in die map. */
export function magVerhuizen(f: { id: number; user_id: number }, naar: number | null) {
  const s = slotOp(f); if (!s?.map || (naar !== null && omhoog(naar).includes(s.map))) return;
  throw fout(423, `Dit ligt vast tot en met ${datum(s.tot)}, door de map waar het in staat. Verplaatsen kan alleen binnen die map.`);
}

/** Iemand gaat weg. Ligt er nog iets vast van de bestanden of mail die dan gewist worden? `mee`: wat naar een ander gaat, en daar vast blijft liggen. */
export function accountVast(user: number, mee: Set<string> = new Set()): boolean {
  if (!kan()) return false;
  const mail = !!db.prepare("SELECT 1 FROM bewaarregels WHERE user_id = ? AND vast > 0 AND soort <> 'map'").get(user), vandaag = dagHier();
  const bestanden = () => db.prepare("SELECT 1 FROM vastgezet v JOIN files f ON f.id = v.file_id WHERE v.user_id = ? AND v.tot >= ? LIMIT 1").get(user, vandaag) || regelsVan(user, "map").some((r, _i, alle) => r.vast && nogVast(r, Number(r.ding), alle, vandaag));
  return (!mee.has("mail") && mail) || (!mee.has("bestanden") && !!bestanden());
}
/** Iemand gaat weg en zijn bestanden of mail gaan naar een ander: wat vastligt blijft dat, en de termijnen gaan mee. Binnen een transactie aanroepen. */
export function termijnenMee(wat: "bestanden" | "mail", van: number, naar: number) {
  if (!kan()) return;
  for (const t of ["bewaarregels", "bewaar_verslag"]) for (const soort of wat === "bestanden" ? ["map"] : ["label", "mailmap"]) db.prepare(`UPDATE OR IGNORE ${t} SET user_id = ? WHERE user_id = ? AND soort = ?`).run(naar, van, soort);
  db.prepare("UPDATE bewaar_houd SET user_id = ? WHERE user_id = ? AND soort = ?").run(naar, van, wat === "bestanden" ? "bestand" : "mail");
  db.prepare(`UPDATE ${wat === "bestanden" ? "vastgezet" : "mail_weg"} SET user_id = ? WHERE user_id = ?`).run(naar, van);
}

// ───────── Mail ─────────

/** Welke van deze berichten nog niet weg mogen, met de laatste dag dat ze blijven. Wat al in de prullenbak of bij spam ligt, telt niet. */
export function mailVast(user: number, ids: number[], vandaag = dagHier()): Map<number, string> {
  const uit = new Map<number, string>(); if (!ids.length || !kan()) return uit;
  const labels = new Map(regelsVan(user, "label").map((r) => [r.ding, r])), mappen = new Map(regelsVan(user, "mailmap").map((r) => [r.ding, r]));
  if (![...labels.values(), ...mappen.values()].some((r) => r.vast)) return uit;
  const pak = db.prepare("SELECT folder, date, labels FROM messages WHERE id = ? AND user_id = ? AND folder NOT IN ('trash','spam')");
  for (const id of ids) {
    const m = pak.get(id, user) as { folder: string; date: number; labels: string } | undefined; if (!m) continue;
    const tot = totVoor(m, labels, mappen, vandaag); if (tot) uit.set(id, tot);
  }
  return uit;
}
/** De termijnen die voor een bericht gelden: die van zijn labels, en anders die van de map. */
export function regelsVoor(m: { folder: string; labels: string }, labels: Map<string, Regel>, mappen: Map<string, Regel>): Regel[] {
  const l = labels.size && m.labels !== "[]" ? (JSON.parse(m.labels) as string[]).flatMap((n) => labels.get(n) ?? []) : [], map = mappen.get(m.folder);
  return l.length ? l : map ? [map] : [];
}
const totVoor = (m: { folder: string; date: number; labels: string }, labels: Map<string, Regel>, mappen: Map<string, Regel>, vandaag: string) =>
  regelsVoor(m, labels, mappen).filter((r) => r.vast && m.date >= grens(r, vandaag)).map((r) => blijftTot(r, m.date)).sort().at(-1) ?? null;
/** Gooit een fout als er een bericht bij zit dat nog moet blijven. */
export function magMailWeg(user: number, ids: number[]) {
  const vast = mailVast(user, ids); if (!vast.size) return;
  const tot = [...vast.values()].sort().at(-1)!;
  throw fout(423, ids.length === 1 ? `Dit bericht ligt vast tot en met ${datum(tot)}. Daarom kan het niet weg.` : vast.size === 1 ? `Eén van deze berichten ligt vast tot en met ${datum(tot)}. Haal die uit je keuze.` : `${vast.size} van deze berichten liggen vast, het langst tot en met ${datum(tot)}. Haal die uit je keuze.`);
}
/** Mail verplaatsen: naar de prullenbak of spam is weg, en wat vastligt door de map waar het in staat blijft in die map. */
export function magMailNaar(user: number, ids: number[], map: string) {
  if (map === "trash" || map === "spam") return magMailWeg(user, ids);
  const vast = mailVast(user, ids); if (!vast.size) return;
  const labels = new Set(regelsVan(user, "label").map((r) => r.ding)), pak = db.prepare("SELECT folder, labels FROM messages WHERE id = ?");
  for (const [id, tot] of vast) { const m = pak.get(id) as { folder: string; labels: string }; if (m.folder !== map && !(JSON.parse(m.labels) as string[]).some((l) => labels.has(l))) throw fout(423, `Mail in deze map ligt vast, dit bericht tot en met ${datum(tot)}. Tot die tijd kan het niet naar een andere map.`); }
}
/** Een label eraf halen kan niet als het bericht juist daardoor vastligt. */
export function magLabelAf(user: number, ids: number[], label: string) {
  const r = kan() ? regelsVan(user, "label").find((x) => x.ding === label && x.vast) : undefined; if (!r) return;
  const g = grens(r, dagHier()), pak = db.prepare("SELECT 1 FROM messages WHERE id = ? AND user_id = ? AND date >= ? AND folder NOT IN ('trash','spam') AND EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE value = ?)");
  if (ids.some((id) => pak.get(id, user, g, label))) throw fout(423, "Door dit label ligt deze mail vast. Daarom kan het label er niet af.");
}
/** Het label krijgt een andere naam (dan gaat de termijn mee), of verdwijnt. */
export function labelAnders(user: number, van: string, naar: string | null) {
  if (!kan()) return;
  const r = regelsVan(user, "label").find((x) => x.ding === van); if (!r) return;
  const er = naar ? regelsVan(user, "label").find((x) => x.ding === naar) : undefined;
  if (r.vast && (!naar || er)) throw fout(423, "Dit label heeft een bewaartermijn waardoor mail vastligt. Haal eerst die termijn weg bij Bewaartermijnen.");
  if (naar && !er) db.prepare("UPDATE bewaarregels SET ding = ? WHERE id = ?").run(naar, r.id); else db.prepare("DELETE FROM bewaarregels WHERE id = ?").run(r.id);
}
