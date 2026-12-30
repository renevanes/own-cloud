// taal: niet vertalen (alleen vragen aan de database en kenmerken van bestanden, geen tekst voor mensen)
/**
 * Telt wat er bij iemand weggaat of verandert, van welk toestel of programma het ook komt (de app, een mailprogramma, een computer). Triggers op deze
 * databaseverbinding geven het door, net als bij stand.ts. Alleen in het geheugen en per minuut, want het gaat om het laatste uur. Neemt een andere server
 * het over, dan begint het tellen daar opnieuw. Wat ermee gebeurt staat in index.ts.
 */
import fs from "node:fs";
import { absData } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { isVanzelf, programma, type Programma } from "./door.js";
import { kernNaam, KOP, naastElkaar, onleesbaar } from "./kern.js";

export const MIN = 60_000, UUR = 60 * MIN;
/** weg: naar de prullenbak, of meteen weg waar geen prullenbak is. leeg: uit de prullenbak. anders: nieuwe inhoud in een bestand. stuk: daarna niet meer te lezen. */
export type Wat = "weg" | "leeg" | "anders" | "stuk";
export type Telling = Record<Wat, Record<string, number>>;
export const niets = (): Telling => ({ weg: {}, leeg: {}, anders: {}, stuk: {} });
export const som = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
export function erbij(in_: Telling, uit: Telling): Telling {
  for (const w of Object.keys(uit) as Wat[]) for (const [soort, n] of Object.entries(uit[w])) in_[w][soort] = (in_[w][soort] ?? 0) + n;
  return in_;
}

/** `los`: wat er nog niet in de database staat. */
interface Stand { minuten: Map<number, Telling>; los: Telling; door: Map<string, Programma>; mail: Map<number, { folder: string; op: number }> }
const per = new Map<number, Stand>();
/** Zoveel in een uur is het minste waar we iets mee doen; index.ts kijkt daarna naar wat iemand koos. */
export const MINST = 100, STUK = 20;
export const bron: { kijk: (user: number) => void } = { kijk: () => {} };
const straks = new Set<number>();
const nuKijken = (user: number) => { try { bron.kijk(user); } catch (e) { console.error("ineens veel:", (e as Error).message); } };
function wek(user: number, meteen: boolean) {
  // We zitten midden in het schrijven: pas daarna kijken. Worden bestanden onleesbaar, dan telt elke tel; bij de rest is één keer per seconde genoeg.
  if (meteen) setImmediate(nuKijken, user);
  if (straks.has(user)) return;
  straks.add(user); setTimeout(() => { straks.delete(user); nuKijken(user); }, 1000).unref();
}

export function tel(user: number, wat: Wat, soort: string, nu = Date.now()) {
  const s = per.get(user) ?? { minuten: new Map(), los: niets(), door: new Map(), mail: new Map() }, minuut = Math.floor(nu / MIN), t = s.minuten.get(minuut) ?? niets();
  if (!s.minuten.has(minuut)) for (const m of s.minuten.keys()) if (m <= minuut - 60) s.minuten.delete(m);
  per.set(user, s); s.minuten.set(minuut, t);
  for (const x of [t, s.los]) x[wat][soort] = (x[wat][soort] ?? 0) + 1;
  const p = programma(); if (p && s.door.size < 10) s.door.set(`${p.soort}:${p.id}`, p);
  const { alles } = laatsteUur(user, nu);
  if (som(alles.stuk) >= STUK || som(alles.weg) + som(alles.anders) >= MINST || som(alles.leeg) >= MINST) wek(user, wat === "stuk" && som(alles.stuk) === STUK);
}
/** Alles van het laatste uur, en wanneer het begon. */
export function laatsteUur(user: number, nu = Date.now()): { alles: Telling; van: number } {
  const alles = niets(), vanaf = Math.floor(nu / MIN) - 60; let van = nu;
  for (const [m, t] of per.get(user)?.minuten ?? []) if (m > vanaf) { erbij(alles, t); van = Math.min(van, m * MIN); }
  return { alles, van };
}
/** Wat er sinds de vorige keer bij kwam. Daarna is het van de vrager. */
export function pak(user: number) {
  const s = per.get(user); if (!s) return null;
  const uit = { los: s.los, door: [...s.door.values()], mail: [...s.mail].map(([id, m]) => ({ id, folder: m.folder })) };
  s.los = niets(); s.mail.clear(); return uit;
}
export const bezig = () => per.keys();
/** Elke minuut: wie een uur niets deed hoeft hier niet meer te staan, en van oude mail hoeven we niet te weten waar hij stond. */
export function ruim(nu = Date.now()) {
  for (const [user, s] of per) {
    for (const [id, m] of s.mail) if (m.op < nu - UUR) s.mail.delete(id);
    for (const m of s.minuten.keys()) if (m <= Math.floor(nu / MIN) - 60) s.minuten.delete(m);
    if (!s.minuten.size) per.delete(user);
  }
}
/** Alles vergeten, of alleen van deze persoon: na het terugzetten begint het tellen opnieuw. */
export const vergeet = (user?: number) => { if (user === undefined) per.clear(); else per.delete(user); };

/** Tabel, hoe het heet, en of het eerst naar de prullenbak gaat. */
const TABELLEN: [tabel: string, soort: string, prullenbak: boolean][] = [
  ["files", "bestanden", true], ["photos", "fotos", true], ["user_notes", "notities", true], ["tasks", "taken", true], ["kluis_items", "kluis", true], ["events", "afspraken", false], ["contacts", "contacten", false],
];
let klaar = false;
export function installIneens() {
  if (klaar) return;
  klaar = true;
  // Een volger past alleen toe wat de leider al telde.
  const mag = () => !isVanzelf() && (!runtime.enabled || runtime.isLeader());
  db.function("_ineens", (user: unknown, wat: unknown, soort: unknown) => { if (mag()) tel(Number(user), String(wat) as Wat, String(soort)); return null; });
  db.function("_ineens_mail", (user: unknown, id: unknown, folder: unknown) => {
    if (mag()) { tel(Number(user), "weg", "mail"); const m = per.get(Number(user))!.mail; if (m.size < 200_000 && folder !== "spam") m.set(Number(id), { folder: String(folder), op: Date.now() }); }
    return null;
  });
  const trigger = (naam: string, op: string, als: string, doe: string) => db.exec(`CREATE TEMP TRIGGER "_ineens_${naam}" AFTER ${op} WHEN ${als} BEGIN SELECT ${doe}; END`); // taal: niet vertalen
  for (const [tabel, soort, bak] of TABELLEN) {
    const echt = tabel === "files" ? "OLD.is_folder = 0" : "1";
    if (bak) trigger(`${tabel}_weg`, `UPDATE OF deleted_at ON main."${tabel}"`, `NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND ${echt}`, `_ineens(NEW.user_id, 'weg', '${soort}')`);
    if (bak) trigger(`${tabel}_leeg`, `DELETE ON main."${tabel}"`, `OLD.deleted_at IS NOT NULL AND ${echt}`, `_ineens(OLD.user_id, 'leeg', '${soort}')`);
    trigger(`${tabel}_meteen`, `DELETE ON main."${tabel}"`, `${bak ? "OLD.deleted_at IS NULL" : "1"} AND ${echt}`, `_ineens(OLD.user_id, 'weg', '${soort}')`);
  }
  trigger("mail_weg", 'UPDATE OF folder ON main."messages"', "NEW.folder = 'trash' AND OLD.folder <> 'trash'", "_ineens_mail(NEW.user_id, NEW.id, OLD.folder)");
  trigger("mail_leeg", 'DELETE ON main."messages"', "OLD.folder = 'trash'", "_ineens(OLD.user_id, 'leeg', 'mail')");
  trigger("mail_meteen", 'DELETE ON main."messages"', "OLD.folder <> 'trash'", "_ineens(OLD.user_id, 'weg', 'mail')");
}

/** Het begin van een bestand op deze schijf; leeg als het hier niet staat. */
export function kopVan(rel: string | null): Buffer {
  if (!rel) return Buffer.alloc(0);
  let fd = -1; const b = Buffer.alloc(KOP);
  try { fd = fs.openSync(absData(rel), "r"); return b.subarray(0, fs.readSync(fd, b, 0, KOP, 0)); } catch { return Buffer.alloc(0); } finally { if (fd >= 0) fs.closeSync(fd); }
}
/** Staat het echte bestand ernaast, of lag het er tot voor kort? */
export const naast = (user: number, map: number | null, naam: string, id: number, nu = Date.now()) => !!db.prepare("SELECT 1 FROM files WHERE user_id = ? AND parent_id IS ? AND name = ? AND is_folder = 0 AND id <> ? AND (deleted_at IS NULL OR deleted_at > ?)").get(user, map, naam, id, nu - UUR);
/**
 * Er kwam een bestand binnen (addFile in bestanden/store.ts). `was`: wat er stond, bij nieuwe inhoud in een bestaand bestand.
 * Zet iemand iets onleesbaars in de map van een ander, dan telt het voor allebei: de een moet het terug kunnen zetten, bij de ander moet het programma stoppen.
 */
export function bestandNa(f: { id: number; eigenaar: number; map: number | null; naam: string; pad: string; was?: string | null }) {
  if (isVanzelf()) return;
  const kop = kopVan(f.pad), over = f.was !== undefined, stuk = over ? onleesbaar(f.naam, kop) && !onleesbaar(f.naam, kopVan(f.was!)) : naastElkaar(f.naam, kop) && naast(f.eigenaar, f.map, kernNaam(f.naam)!, f.id);
  for (const user of new Set([f.eigenaar, programma()?.user ?? f.eigenaar])) { if (over) tel(user, "anders", "bestanden"); if (stuk) tel(user, "stuk", "bestanden"); }
}
