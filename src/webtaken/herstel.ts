/**
 * Een website is veranderd en een webtaak vond iets niet meer. Dan onthoudt je cloud wat er op dat moment wel stond. Je eigen AI wijst aan wat het nu waarschijnlijk
 * is (lijkt.ts), en iemand zegt ja of kiest zelf iets anders. Zonder dat ja verandert er niets aan de taak, en een AI klikt hier nooit.
 *
 * Er gaat niets naar buiten: de namen van de knoppen gaan alleen naar het model op je eigen server of telefoon, en gaan weg zodra de taak weer lukt.
 */
import { zegIn } from "../assistent/zin.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { fail } from "../werk/basis.js";
import { mijn, stappenVan, type Reden, type Rij } from "./opslag.js";
import { opdracht, sorteer, type Kandidaat, type Zocht } from "./lijkt.js";
import type { Doel, Stap } from "./stappen.js";

export const HERSTEL_FEATURE = "webtaken-herstel-v1"; FEATURES.push(HERSTEL_FEATURE);
export const kanHerstel = () => !runtime.featureMissing(HERSTEL_FEATURE);
/** Bij deze redenen staat er iets anders dan bij het voordoen. */
export const ANDERS = new Set<string>(["knop", "veld", "tekst", "twijfel"]);
/** Zoveel bewaren we. Wat er minder op lijkt, helpt niemand. */
const BEWAAR = 30;

interface Vorige { stappen: Stap[]; stap: number; reden: Reden; lijst: Kandidaat[] }
interface Herstel { taak_id: string; stap: number; gemaakt: number; lijst: string; vorige: string | null }
const haal = (id: string) => (kanHerstel() ? db.prepare("SELECT * FROM webtaak_herstel WHERE taak_id = ?").get(id) as Herstel | undefined : undefined);
export const vergeet = (id: string) => { if (kanHerstel()) db.prepare("DELETE FROM webtaak_herstel WHERE taak_id = ?").run(id); };

/** Bij welke stap kan iemand iets anders aanwijzen? */
const metDoel = (s?: Stap): (Stap & { wat: Doel }) | null => (s && "wat" in s ? s : null);
const zocht = (r: Rij, s: Stap & { wat: Doel }): Zocht => ({ doe: s.doe as Zocht["doe"], wat: s.wat, taak: r.naam });
/** De telefoon stuurt mee wat er op de pagina stond. Wat er niet uitziet als een knop of veld doet niet mee; de uitslag van de taak zelf telt altijd. */
export function schoon(l: unknown): Kandidaat[] {
  const tekst = (v: unknown, max: number) => typeof v === "string" && v.length <= max, mag = (v: unknown, max: number) => v === undefined || tekst(v, max);
  return (Array.isArray(l) ? l as Partial<Kandidaat>[] : []).slice(0, 300).flatMap((k) => {
    const w = k?.wat; if (!w || !["knop", "link", "veld", "keuze", "vink", "tekst"].includes(w.rol) || !tekst(w.plek, 300) || !Number.isInteger(w.nr) || !mag(w.naam, 60) || !mag(w.tekst, 120) || !mag(w.label, 120) || !mag(w.soort, 30) || !tekst(k.tekst, 120) || !k.tekst || !mag(k.bij, 120)) return [];
    const wat: Doel = { rol: w.rol, plek: w.plek, nr: w.nr, ...(w.naam ? { naam: w.naam } : {}), ...(w.tekst ? { tekst: w.tekst } : {}), ...(w.label ? { label: w.label } : {}), ...(w.soort ? { soort: w.soort } : {}) };
    return [{ wat, tekst: k.tekst, ...(k.bij ? { bij: k.bij } : {}), ...(k.vraag === true ? { vraag: true } : {}), ...(Number.isInteger(k.n) && k.n! > 1 ? { n: k.n } : {}) }];
  });
}

/** Na elke keer dat de taak liep. Gelukt: alles weg. Anders wat er nu op de pagina stond; hoe hij eerst was blijft bewaard. */
export function onthoud(r: Rij, u: { reden: string; stap: number }, l: unknown, nu = Date.now()) {
  if (!kanHerstel()) return; if (!u.reden) return vergeet(r.id);
  const s = ANDERS.has(u.reden) ? metDoel(stappenVan(r)[u.stap - 1]) : null, lijst = s ? sorteer(zocht(r, s), schoon(l)).slice(0, BEWAAR) : [];
  if (!lijst.length && !haal(r.id)) return;
  db.prepare("INSERT INTO webtaak_herstel (taak_id, user_id, stap, gemaakt, lijst) VALUES (?,?,?,?,?) ON CONFLICT(taak_id) DO UPDATE SET stap = excluded.stap, gemaakt = excluded.gemaakt, lijst = excluded.lijst").run(r.id, r.user_id, u.stap, nu, JSON.stringify(lijst));
}

/** Wat het scherm laat zien. `op` hoort bij deze lijst: is er intussen een nieuwe, dan telt een oude keuze niet. */
export function herstelVan(r: Rij) {
  const h = haal(r.id); if (!h) return null; const lijst = ANDERS.has(r.reden) && h.stap === r.stap ? JSON.parse(h.lijst) as Kandidaat[] : [];
  return lijst.length || h.vorige ? { op: h.gemaakt, lijst: lijst.map((k) => ({ tekst: k.tekst, bij: k.bij ?? "", n: k.n ?? 1, vraag: !!k.vraag })), terug: !!h.vorige } : null;
}
function open(me: number, id: string, op: number) {
  const r = mijn(me, id), h = haal(id), lijst = h && h.gemaakt === op && h.stap === r.stap && ANDERS.has(r.reden) ? JSON.parse(h.lijst) as Kandidaat[] : [], stappen = stappenVan(r), s = metDoel(stappen[r.stap - 1]);
  if (!s || !lijst.length) throw fail(409, "Deze taak is intussen veranderd. Kijk opnieuw."); return { r, lijst, stappen, s };
}

/** De vraag aan je eigen AI, op je server of op je telefoon (src/assistent/index.ts). */
export function vraagAi(me: number, v: { id: string; op: number }, taal: string) {
  const { r, lijst, s } = open(me, v.id, v.op); return { berichten: opdracht(zegIn(taal), zocht(r, s), lijst), max: 24, temp: 0, bronnen: [], bron: "", voor: "", na: "" };
}

/** Iemand wees aan wat het nu is. De taak is dan meteen weer aan de beurt; verstuurt of wijzigt deze knop iets, dan loopt hij voortaan alleen met een ja. */
export function kies(me: number, id: string, op: number, i: number) {
  const { r, lijst, stappen, s } = open(me, id, op), k = lijst[i]; if (!k) throw fail(400, "Kies iets uit de lijst.");
  const nieuw = { ...s, wat: k.wat, ...(s.doe === "klik" && k.vraag ? { vraag: true } : {}) } as Stap, vorige: Vorige = { stappen, stap: r.stap, reden: r.reden, lijst };
  db.transaction(() => {
    db.prepare("UPDATE webtaken SET stappen = ?, reden = '', stap = 0, mis = 0, geprobeerd = NULL WHERE id = ?").run(JSON.stringify(stappen.map((x, n) => (n === r.stap - 1 ? nieuw : x))), id);
    db.prepare("UPDATE webtaak_herstel SET lijst = '[]', vorige = ? WHERE taak_id = ?").run(JSON.stringify(vorige), id);
  })();
}
/** Toch niet de goede: de taak zoals hij was, met dezelfde lijst om uit te kiezen. */
export function terug(me: number, id: string, nu = Date.now()) {
  const r = mijn(me, id), h = haal(id), v = h?.vorige ? JSON.parse(h.vorige) as Vorige : null; if (!v) throw fail(409, "Er is niets om terug te draaien.");
  db.transaction(() => {
    db.prepare("UPDATE webtaken SET stappen = ?, reden = ?, stap = ?, geprobeerd = ? WHERE id = ?").run(JSON.stringify(v.stappen), v.reden, v.stap, nu, r.id);
    db.prepare("UPDATE webtaak_herstel SET stap = ?, gemaakt = ?, lijst = ?, vorige = NULL WHERE taak_id = ?").run(v.stap, nu, JSON.stringify(v.lijst), r.id);
  })();
}
