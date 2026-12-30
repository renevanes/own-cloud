/**
 * De storingsdienst: wie er om de beurt oproepbaar is als het loket dicht is. Komt er dan een storing binnen met genoeg haast, dan krijgt die persoon een oproep. Pakt niemand
 * het op, dan gaat de oproep naar de volgende op de lijst, en als laatste naar iedereen achter het loket.
 *
 * - Een oproep is een melding met een link naar het ticket; "Ik pak het op" in het ticket stopt de rest. Of er op de telefoon iets gebeurt kiest iemand zelf (`team.oproep`).
 * - De beurten rekenen we uit, ze staan nergens opgeslagen. Neemt iemand iets over, dan staat dat er los overheen (ticket_dienst_over).
 * - Waar we op wijzen komt uit de Arbeidstijdenwet, "consignatie" (rijksoverheid.nl, bekeken op 30-12-2026). We houden niets tegen: in een cao kan iets anders staan.
 */
import { utcToWall, wallToUtc } from "../calendar/recurrence.js";
import { STANDAARD as ZONE } from "../calendar/tijdzone.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { keuze, lees } from "../meldingen/instellingen.js";
import { soort } from "../meldingen/soorten.js";
import type { Afwezig } from "../team/afwezig.js";
import { roosterDagen } from "../bewaren.js";
import { behandelaars, DEEL, loketten, ticketsAan, ticketsDicht, type Loket, type Ticket } from "./basis.js";
import { naRegel, schrijfRegel } from "./opslag.js";
import { regels, werktijd } from "./tijden.js";

export const DIENST_FEATURE = "storingsdienst-v1";
FEATURES.push(DIENST_FEATURE);
export const dienstDicht = () => ticketsDicht() ?? (runtime.featureMissing(DIENST_FEATURE) ? "Je servers worden nog bijgewerkt. De storingsdienst kan zodra alle dataservers de nieuwste versie draaien." : null);
registreerSoort({ id: "team.oproep", onderdeel: "team", deel: DEEL, naam: "Oproep van de storingsdienst", uitleg: "Er is een storing met haast en jij hebt dienst. Komt ook door in stille uren.", standaard: { telefoon: false, computer: false, belang: "dringend", altijd: true }, direct: true });

const MIN = 6e4, UUR = 36e5, DAG = 864e5, VIER_WEKEN = 28 * DAG;
export const VERDER = [0, 5, 10, 15, 30, 60] as const;
export interface Dienst { loket: number; aan: number; mensen: number[]; elke: "week" | "dag"; dag: number; tijd: number; begin: number; wanneer: "buiten" | "altijd"; vanaf: number; verder: number; buiten: number; sinds: number }
export interface Beurt { van: number; tot: number; wie: number | null; over: number | null }
interface Over { id: number; loket: number; van: number; tot: number; wie: number; door: number | null }

export function dienstVan(id: number): Dienst | null { const r = db.prepare("SELECT * FROM ticket_dienst WHERE loket = ?").get(id) as (Omit<Dienst, "mensen"> & { mensen: string }) | undefined; return r ? { ...r, mensen: JSON.parse(r.mensen) as number[] } : null; }
/** Alleen van loketten die er nog zijn. */
export const diensten = () => loketten().flatMap((l) => { const d = dienstVan(l.id); return d?.aan ? [{ l, d }] : []; });

// ───────── Wie is er wanneer aan de beurt ─────────
const lengte = (d: Pick<Dienst, "elke">) => (d.elke === "dag" ? DAG : 7 * DAG);
/** Het begin van de beurt waar we nu in zitten, op de klok hier. */
export function beurtBegin(elke: Dienst["elke"], dag: number, tijd: number, nu = Date.now()) {
  const wand = utcToWall(nu, ZONE), vandaag = Math.floor(wand / DAG) * DAG, terug = elke === "dag" ? 0 : (((new Date(vandaag).getUTCDay() + 6) % 7) + 8 - dag) % 7, b = vandaag - terug * DAG + tijd * MIN;
  return b > wand ? b - lengte({ elke }) : b;
}
/** Zit iemand niet meer achter het loket, dan schuift alleen zijn beurt door naar de volgende. De rest houdt zijn eigen week. */
function persoon(d: Dienst, nr: number, kan: Set<number>): number | null { const n = d.mensen.length; for (let i = 0; i < n; i++) { const w = d.mensen[(((nr + i) % n) + n) % n]; if (kan.has(w)) return w; } return null; }
const overnames = (id: number, van: number, tot: number) => db.prepare("SELECT * FROM ticket_dienst_over WHERE loket = ? AND van < ? AND tot > ? ORDER BY id").all(id, tot, van) as Over[];
/** Alle beurten tussen twee momenten, met wat iemand overnam eruit geknipt. De eerste begint waar die beurt echt begon. */
export function beurten(l: Loket, d: Dienst, van: number, tot: number): Beurt[] {
  const len = lengte(d), kan = new Set(behandelaars(l)), eerste = Math.floor((utcToWall(van, ZONE) - d.begin) / len), op = (i: number) => wallToUtc(d.begin + i * len, ZONE); let uit: Beurt[] = [];
  for (let i = eerste; op(i) < tot && uit.length < 2000; i++) if (op(i + 1) > van) uit.push({ van: op(i), tot: op(i + 1), wie: persoon(d, i, kan), over: null });
  if (!uit.length) return uit;
  for (const o of overnames(l.id, uit[0].van, uit.at(-1)!.tot)) if (kan.has(o.wie)) uit = uit.flatMap((b) => { const a = Math.max(b.van, o.van), z = Math.min(b.tot, o.tot); return a >= z ? [b] : [...(b.van < a ? [{ ...b, tot: a }] : []), { van: a, tot: z, wie: o.wie, over: o.id }, ...(z < b.tot ? [{ ...b, van: z }] : [])]; });
  return uit.filter((b) => b.tot > van && b.van < tot);
}
/** De lijst, met wie er nu volgens het gewone rooster aan de beurt is bovenaan. */
export const vooraan = (d: Dienst, nu = Date.now()) => { const n = d.mensen.length, nr = Math.floor((utcToWall(nu, ZONE) - d.begin) / lengte(d)); return d.mensen.map((_, i) => d.mensen[(((nr + i) % n) + n) % n]); };
export const nuDienst = (l: Loket, d: Dienst, nu = Date.now()) => beurten(l, d, nu, nu + 1)[0] ?? null;
/** Wie we vragen, op volgorde: wie er dienst heeft, en dan de rest van de lijst. */
export function volgorde(l: Loket, d: Dienst, nu: number): number[] {
  const kan = new Set(behandelaars(l)), eerst = nuDienst(l, d, nu)?.wie; return [...new Set([...(eerst == null ? [] : [eerst]), ...vooraan(d, nu)])].filter((w) => kan.has(w));
}
/** Krijgt de storingsdienst nu oproepen? Onder werktijd is het loket er zelf. */
export const luistert = (d: Dienst, nu = Date.now()) => !!d.aan && d.mensen.length > 0 && (d.wanneer === "altijd" || !werktijd(nu, regels()));

// ───────── Oproepen ─────────
/** De plek op de lijst voor "iedereen achter het loket": daarna vragen we niemand meer. */
const IEDEREEN = 99;
/** Via een link of per mail kan iedereen iets melden. Zo vaak per uur kan dat iemand wakker maken; de rest staat gewoon in de lijst. */
const BUITEN_PER_UUR = 5;
const roep = (t: Ticket, wie: number[], plek: number, nu: number) => db.transaction(() => {
  const een = wie.length === 1 && plek !== IEDEREEN ? wie[0] : null;
  if (!db.prepare("INSERT OR IGNORE INTO ticket_oproepen (ticket_id, loket, wie, keer, plek, tijd) VALUES (?,?,?,?,?,?)").run(t.id, t.loket, een, t.heropend, plek, nu).changes) return;
  schrijfRegel(t.id, "stap", 0, "", { veld: "oproep", naar: een }, nu);
  for (const w of wie) meld(w, "team.oproep", { titel: `Storing met haast: ticket ${t.id}`, tekst: t.titel, link: `deel/${DEEL}/${t.id}`, sleutel: `oproep:${t.id}:${t.heropend}:${plek}`, altijd: true, buitenWerktijd: true }, nu);
})();
const vanBuiten = (id: number) => !!db.prepare("SELECT 1 FROM ticket_buiten WHERE ticket_id = ? AND via <> 'hand'").get(id);
/** Elke minuut, en meteen als er een ticket bij komt of verandert. */
export function dienstRonde(nu = Date.now()) {
  if (!runtime.isLeader() || !ticketsAan() || dienstDicht()) return;
  for (const { l, d } of diensten()) {
    if (!luistert(d, nu)) continue;
    const wacht = db.prepare(`SELECT t.* FROM tickets t WHERE t.loket = ? AND t.stand = 'nieuw' AND t.wie IS NULL AND t.soort = 'storing' AND t.voorrang <= ? AND (CASE WHEN t.heropend > 0 THEN t.gewijzigd ELSE t.gemaakt END) >= ? AND t.akkoord <> 'gevraagd' AND t.hoort_bij IS NULL
      AND NOT EXISTS (SELECT 1 FROM ticket_buiten b WHERE b.ticket_id = t.id AND (b.verdacht = 1 OR (b.via <> 'hand' AND ? = 0))) AND NOT EXISTS (SELECT 1 FROM ticket_oproepen o WHERE o.ticket_id = t.id AND o.keer = t.heropend AND o.plek = ${IEDEREEN}) ORDER BY t.voorrang, t.id LIMIT 100`).all(l.id, d.vanaf, d.sinds, d.buiten) as Ticket[]; if (!wacht.length) continue;
    const lijst = volgorde(l, d, nu);
    for (const t of wacht) {
      const er = db.prepare("SELECT wie, tijd, plek FROM ticket_oproepen WHERE ticket_id = ? AND keer = ? ORDER BY plek").all(t.id, t.heropend) as { wie: number | null; tijd: number; plek: number }[], laatste = er.at(-1);
      if (laatste && (!d.verder || laatste.tijd + d.verder * MIN > nu)) continue;
      if (!laatste && vanBuiten(t.id) && (db.prepare("SELECT COUNT(*) FROM ticket_oproepen o JOIN ticket_buiten b ON b.ticket_id = o.ticket_id WHERE o.loket = ? AND b.via <> 'hand' AND o.plek = 0 AND o.tijd > ?").pluck().get(l.id, nu - UUR) as number) >= BUITEN_PER_UUR) continue;
      const volgende = lijst.find((w) => !er.some((o) => o.wie === w));
      if (volgende !== undefined) roep(t, [volgende], er.length, nu); else roep(t, behandelaars(l), IEDEREEN, nu);
    }
  }
}
/** Gaat er bij iemand een telefoon af bij een oproep? Anders staat die alleen in de lijst in de app, en dat moet wie plant weten. */
export const gaatAf = (wie: number) => { const i = lees(wie); return i.aan && keuze(i, soort("team.oproep")!).telefoon && !!db.prepare("SELECT 1 FROM push_subscriptions s LEFT JOIN melding_apparaten a ON a.id = s.id WHERE s.user_id = ? AND COALESCE(a.soort, 'telefoon') = 'telefoon'").get(wie); };
let gepland = false;
naRegel.push(() => { if (gepland || !diensten().length) return; gepland = true; setImmediate(() => { gepland = false; try { dienstRonde(); } catch (e) { console.error("storingsdienst:", (e as Error).message); } }); });
/** Elk uur: overnames van lang geleden, na de tijd die bij Regels voor roosters staat. */
export function ruimDienst(nu = Date.now()) { const n = roosterDagen(); if (runtime.isLeader() && n) db.prepare("DELETE FROM ticket_dienst_over WHERE tot < ?").run(nu - n * DAG); }

// ───────── Waar je op moet letten ─────────
export const WET = { dagen: 14, vrij: 2, nacht: 16, weken: 16 };
export type Let = { wie: number; wat: "veel" | "vrij" | "nacht"; n: number };
/** Heeft iemand de komende weken te veel dienst? We tellen alle loketten samen. */
export function letOp(wie: number[], nu = Date.now()): Let[] {
  const tot = nu + 12 * 7 * DAG, per = new Map<number, [number, number][]>(); for (const { l, d } of diensten()) for (const b of beurten(l, d, nu, tot)) if (b.wie !== null && wie.includes(b.wie)) (per.get(b.wie) ?? per.set(b.wie, []).get(b.wie)!).push([b.van, b.tot]);
  const uit: Let[] = [];
  for (const [w, los] of per) {
    const aan: [number, number][] = []; for (const [a, z] of los.sort((x, y) => x[0] - y[0])) { const v = aan.at(-1); if (v && a <= v[1]) v[1] = Math.max(v[1], z); else aan.push([a, z]); }
    let meest = 0, vrij = Infinity;
    // Per vier weken vanaf het begin van elke dienst: hoeveel dagen dienst, en hoe vaak er twee dagen achter elkaar tussen zitten.
    for (const [start] of aan) {
      const eind = start + VIER_WEKEN; let som = 0, gaten = 0, eerder = start;
      for (const [a, z] of aan) { const v = Math.max(a, start), t = Math.min(z, eind); if (t <= v) continue; som += t - v; gaten += Math.floor((v - eerder) / (2 * DAG)); eerder = t; } gaten += Math.floor((eind - eerder) / (2 * DAG));
      meest = Math.max(meest, som); vrij = Math.min(vrij, gaten);
    }
    const dagen = Math.round((meest / DAG) * 10) / 10; if (dagen > WET.dagen + 0.1) uit.push({ wie: w, wat: "veel", n: Math.round(dagen) }); else if (vrij < WET.vrij) uit.push({ wie: w, wat: "vrij", n: vrij });
  }
  for (const w of wie) { const n = nachten(w, nu); if (n >= WET.nacht) uit.push({ wie: w, wat: "nacht", n }); }
  return uit;
}
/** Hoe vaak iemand de laatste zestien weken tussen middernacht en zes uur een oproep kreeg. */
const nachten = (wie: number, nu: number) => (db.prepare("SELECT tijd FROM ticket_oproepen WHERE wie = ? AND tijd > ?").pluck().all(wie, nu - WET.weken * 7 * DAG) as number[]).filter((ms) => (utcToWall(ms, ZONE) % DAG) / UUR < 6).length;
/** Is iemand er (een deel van) deze beurt niet, door verlof of ziekte? Waarom zeggen we niet: dat ziet alleen wie erover gaat, bij Team. */
export const isWeg = (b: Beurt) => b.wie !== null && (db.prepare("SELECT van, tot FROM afwezig WHERE stand = 'goed' AND user_id = ? AND van <= ? AND tot >= ?").all(b.wie, dagHier(b.tot - 1), dagHier(b.van)) as Pick<Afwezig, "van" | "tot">[]).length > 0;


/** Iemand gaat weg: uit de lijst, en wat hij overnam gaat terug naar het rooster. */
export function dienstWeg(wie: number) {
  for (const r of db.prepare("SELECT loket, mensen FROM ticket_dienst").all() as { loket: number; mensen: string }[]) { const l = JSON.parse(r.mensen) as number[]; if (l.includes(wie)) { const over = l.filter((w) => w !== wie); db.prepare("UPDATE ticket_dienst SET mensen = ?, aan = CASE WHEN ? THEN aan ELSE 0 END WHERE loket = ?").run(JSON.stringify(over), over.length, r.loket); } }
  db.prepare("DELETE FROM ticket_dienst_over WHERE wie = ?").run(wie); db.prepare("UPDATE ticket_dienst_over SET door = NULL WHERE door = ?").run(wie); db.prepare("UPDATE ticket_oproepen SET wie = NULL WHERE wie = ?").run(wie);
}
