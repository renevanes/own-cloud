/**
 * Waar het rooster mee rekent. Een rooster hoort bij een groep, of bij iedereen in de cloud (0). Wie de groep beheert maakt het, en anders de
 * eigenaar; die mag het altijd. Een dienst staat in Nederlandse tijd: een dag, en minuten vanaf middernacht. Loopt hij door na middernacht,
 * dan is `eind` meer dan 1440.
 */
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { alleGroepen, groep, groepBeslist, groepenVan, isGroepslid, ledenVan } from "../groepen/index.js";
import { formatDay, parseDay } from "../taken/store.js";
import { geleideGroepen, mensen } from "../team/mensen.js";
import { getUser, OWNER_ID } from "../users.js";

export const DEEL = "rooster", ROOSTER_FEATURE = "rooster-v1";
export const roosterDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(ROOSTER_FEATURE) ? "Je servers worden nog bijgewerkt. Het rooster kan zodra alle dataservers de nieuwste versie draaien." : null);
export const DAG = 864e5, MINUTEN = 1440;

export interface Dienst { id: string; rooster: number; user_id: number | null; dag: string; begin: number; eind: number; pauze: number; taak: string; notitie: string }
export interface Gedeeld extends Dienst { naam: string; gedeeld: number }
export interface Verzoek { id: string; dienst_id: string; van: number | null; naar: number | null; stand: "zoekt" | "wacht"; gemaakt: number }
export interface Niet { id: string; user_id: number; weekdag: number | null; dag: string | null; begin: number; eind: number }

/** `ruilen`: mag een dienst naar een ander, en moet de planner daar ja op zeggen? `zien`: ziet iedereen het hele rooster of alleen zichzelf? */
export interface Regels { ruilen: "akkoord" | "vrij" | "uit"; zien: "team" | "eigen" }
const STANDAARD: Regels = { ruilen: "akkoord", zien: "team" };
export function regels(): Regels { try { return { ...STANDAARD, ...JSON.parse(getSetting("rooster:regels") ?? "{}") as Partial<Regels> }; } catch { return STANDAARD; } }
export function zetRegels(r: Partial<Regels>): Regels { setSetting("rooster:regels", JSON.stringify({ ...regels(), ...r })); return regels(); }

export const plus = (dag: string, n: number) => formatDay(parseDay(dag) + n * DAG);
/** 1 is maandag, 7 is zondag. */
export const weekdag = (dag: string) => new Date(parseDay(dag)).getUTCDay() || 7;
export const maandag = (dag: string) => plus(dag, 1 - weekdag(dag));
/** Werktijd zonder de pauze, in minuten. */
export const netto = (d: Pick<Dienst, "begin" | "eind" | "pauze">) => d.eind - d.begin - d.pauze;
/** Begin en eind op één doorlopende lijn, om diensten op verschillende dagen te vergelijken. */
export const lijn = (d: Pick<Dienst, "dag" | "begin" | "eind">): [number, number] => { const m = parseDay(d.dag) / 6e4; return [m + d.begin, m + d.eind]; };
export const raakt = (a: Pick<Dienst, "dag" | "begin" | "eind">, b: Pick<Dienst, "dag" | "begin" | "eind">) => { const [av, at] = lijn(a), [bv, bt] = lijn(b); return av < bt && bv < at; };

// ───────── Wie ─────────
export const magPlannen = (ik: number, rooster: number) => ik === OWNER_ID || (rooster > 0 && geleideGroepen(ik).includes(rooster));
export const hoortBij = (rooster: number, wie: number) => rooster === 0 || isGroepslid(rooster, wie);
/** De roosters die iemand mag maken. De eigenaar altijd één voor iedereen; een groep erbij kan bij Groepen. */
export const teMaken = (ik: number) => (ik === OWNER_ID ? [{ id: 0, naam: "" }, ...alleGroepen().map((g) => ({ id: g.id, naam: g.naam }))] : geleideGroepen(ik).flatMap((id) => { const g = groep(id); return g ? [{ id, naam: g.naam }] : []; }));
export const mijnRoosters = (ik: number) => [0, ...groepenVan(ik).map((g) => g.id)];
export const leden = (rooster: number) => { const er = rooster ? new Set(ledenVan(rooster).map((l) => l.id)) : null; return mensen().filter((m) => !er || er.has(m.id)); };
/** Wie een vraag over dit rooster krijgt. */
export const planners = (rooster: number) => { const b = rooster && groepBeslist(rooster) ? ledenVan(rooster).filter((l) => l.beheer && getUser(l.id)?.status === "active").map((l) => l.id) : []; return b.length ? b : [OWNER_ID]; };

// ───────── Lezen ─────────
export const plan = (id: string) => db.prepare("SELECT * FROM rooster_plan WHERE id = ?").get(id) as Dienst | undefined;
export const dienst = (id: string) => db.prepare("SELECT * FROM diensten WHERE id = ?").get(id) as Gedeeld | undefined;
export const planTussen = (rooster: number, van: string, tot: string) => db.prepare("SELECT * FROM rooster_plan WHERE rooster = ? AND dag BETWEEN ? AND ? ORDER BY dag, begin, eind, id").all(rooster, van, tot) as Dienst[];
export const gedeeldTussen = (rooster: number, van: string, tot: string) => db.prepare("SELECT * FROM diensten WHERE rooster = ? AND dag BETWEEN ? AND ? ORDER BY dag, begin, eind, id").all(rooster, van, tot) as Gedeeld[];
/** Alles van één persoon, in elk rooster. */
export const planVan = (wie: number, van: string, tot: string) => db.prepare("SELECT * FROM rooster_plan WHERE user_id = ? AND dag BETWEEN ? AND ? ORDER BY dag, begin, id").all(wie, van, tot) as Dienst[];
export const dienstenVan = (wie: number, van: string, tot: string) => db.prepare("SELECT * FROM diensten WHERE user_id = ? AND dag BETWEEN ? AND ? ORDER BY dag, begin, id").all(wie, van, tot) as Gedeeld[];
export const verzoekenBij = (id: string) => db.prepare("SELECT * FROM rooster_verzoek WHERE dienst_id = ? ORDER BY gemaakt, id").all(id) as Verzoek[];
export const nietVan = (wie: number) => db.prepare("SELECT * FROM rooster_niet WHERE user_id = ? ORDER BY dag IS NOT NULL, weekdag, dag, begin").all(wie) as Niet[];
export const afspraak = (wie: number) => (db.prepare("SELECT uren, oproep FROM rooster_mens WHERE user_id = ?").get(wie) as { uren: number | null; oproep: number } | undefined) ?? { uren: null, oproep: 0 };
export const zelfde = (a: Dienst, b: Dienst) => a.rooster === b.rooster && a.user_id === b.user_id && a.dag === b.dag && a.begin === b.begin && a.eind === b.eind && a.pauze === b.pauze && a.taak === b.taak && a.notitie === b.notitie;
export const kort = (d: Dienst) => ({ id: d.id, rooster: d.rooster, wie: d.user_id, dag: d.dag, begin: d.begin, eind: d.eind, pauze: d.pauze, taak: d.taak, notitie: d.notitie });
