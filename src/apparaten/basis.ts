/**
 * Apparaten: wat er allemaal is, wie het heeft en tot wanneer er garantie op zit. Het scherm is web/uitbreidingen/apparaten.js.
 *
 * - De eigenaar en wie het recht "Apparaten beheren" heeft houden de lijst bij. Wie achter een loket van Tickets zit ziet alles behalve wat het kostte.
 * - Verder ziet iemand wat hij zelf heeft. Wat van niemand in het bijzonder is, zoals een printer, mag iedereen openen: naam en plek, om er iets over te melden.
 * - Compliance (src/compliance/bezittingen.ts) neemt deze lijst over, dus niemand houdt hem twee keer bij.
 */
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db, getSetting, setSetting } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { rechtVoor } from "../rechten/stand.js";
import { metRecht } from "../rollen/index.js";
import { fout, mensen, naam } from "../team/mensen.js";
import { mijnLoketten, ticketsAan } from "../tickets/basis.js";
import { getUser, OWNER_ID } from "../users.js";
import { kanVerwijzen } from "../verwijzen.js";

export const DEEL = "apparaten", APPARATEN_FEATURE = "apparaten-v1";
FEATURES.push(APPARATEN_FEATURE);
export const apparatenDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(APPARATEN_FEATURE) ? "Je servers worden nog bijgewerkt. Apparaten kunnen zodra alle dataservers de nieuwste versie draaien." : null);
export const apparatenAan = (ik?: number) => onderdeelAan(DEEL, ik) && !apparatenDicht();
registreerSoort({ id: "team.apparaat", onderdeel: "team", deel: DEEL, naam: "Je krijgt een apparaat", uitleg: "Als een apparaat op jouw naam komt.", standaard: { telefoon: false, computer: false }, direct: true });
registreerSoort({ id: "team.garantie", onderdeel: "team", deel: DEEL, naam: "De garantie van een apparaat loopt af", uitleg: "Voor wie de apparaten bijhoudt.", standaard: { belang: "stil", telefoon: false, computer: false }, direct: true });

export const SOORTEN = ["laptop", "computer", "telefoon", "tablet", "scherm", "printer", "netwerk", "server", "gereedschap", "sleutel", "auto", "anders"] as const, STANDEN = ["gebruik", "voorraad", "reparatie", "weg"] as const, KEUS = ["zoek", "ja", "nee", "nvt"] as const;
export type Soort = (typeof SOORTEN)[number];
export type Stand = (typeof STANDEN)[number];
type Keus = (typeof KEUS)[number];
export interface Apparaat {
  id: number; naam: string; soort: Soort; nummer: string; model: string; serie: string; user_id: number | null; bij: string; terug: number; plek: string; stand: Stand; gekocht: string | null; prijs: number | null; winkel: string; garantie: string | null; notitie: string;
  beveiligd: Keus; updates: Keus; bezit: string | null; toestel: string | null; gemaakt: number; gewijzigd: number; weg_op: number | null;
}
export type Invoer = Partial<Pick<Apparaat, "naam" | "soort" | "nummer" | "model" | "serie" | "user_id" | "bij" | "plek" | "stand" | "gekocht" | "prijs" | "winkel" | "garantie" | "notitie" | "beveiligd" | "updates" | "bezit" | "toestel">>;
export interface Stap { veld: "nieuw" | "wie" | "stand" | "plek"; van?: number | string | null; naar?: number | string | null; reden?: string }

// ───────── Wie mag wat ─────────
export const beheert = (ik: number) => ik === OWNER_ID || rechtVoor(ik, "recht-apparaten")?.mag === true;
export const leest = (ik: number) => beheert(ik) || (ticketsAan(ik) && mijnLoketten(ik).length > 0);
export const rij = (id: number) => (Number.isSafeInteger(id) ? db.prepare("SELECT * FROM apparaten WHERE id = ?").get(id) as Apparaat | undefined : undefined);
/** "alles" voor wie helpt of het zelf heeft, "kort" voor iets dat van niemand in het bijzonder is, en anders niets. */
export const zicht = (ik: number, a: Apparaat): "alles" | "kort" | null => (leest(ik) || a.user_id === ik ? "alles" : a.user_id === null && !a.terug && a.stand !== "weg" ? "kort" : null);
export function zie(ik: number, id: number) { const a = rij(id), z = a && zicht(ik, a); if (!a || !z) throw fout(404, "Dit apparaat is er niet, of je mag het niet zien"); return { a, z }; }
export function beheer(ik: number, id: number): Apparaat { const { a } = zie(ik, id); if (!beheert(ik)) throw fout(403, "Dit kan alleen wie de apparaten beheert"); return a; }
export const TEKEN: Record<Soort, string> = { laptop: "computer", computer: "computer", telefoon: "telefoon", tablet: "telefoon", scherm: "presentatie", printer: "print", netwerk: "wereld", server: "server", gereedschap: "gereedschap", sleutel: "sleutel", auto: "route", anders: "pakket" };
kanVerwijzen(DEEL, (ik, id) => { const a = apparatenAan(ik) ? rij(Number(id)) : undefined; return a && zicht(ik, a) ? { titel: a.naam, naar: `#deel/${DEEL}/${a.id}`, icoon: TEKEN[a.soort], sub: a.model || a.plek } : null; });
// ───────── Bijhouden ─────────
export const schoon = (s: string, max: number) => s.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
const DAG_VORM = /^\d{4}-\d{2}-\d{2}$/, MAX: Partial<Record<keyof Apparaat, number>> = { naam: 100, nummer: 40, model: 100, serie: 80, bij: 80, plek: 80, winkel: 80 };
export const isDag = (s: string) => DAG_VORM.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const schrijf = (id: number, door: number | null, s: Stap, nu: number) => db.prepare("INSERT INTO apparaat_regels (apparaat_id, door, tijd, gegevens) VALUES (?,?,?,?)").run(id, door, nu, JSON.stringify(s));

/** Wat er klopt van wat iemand invulde, met wat er al stond. Heeft iemand het, dan is het in gebruik; ligt het op voorraad of is het weg, dan heeft niemand het. */
function klopt(v: Invoer, was?: Apparaat): Invoer {
  const uit: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v)) if (x !== undefined) uit[k] = typeof x === "string" && MAX[k as keyof Apparaat] ? schoon(x, MAX[k as keyof Apparaat]!) : x; const n = uit as Invoer;
  if ("naam" in n && !n.naam) throw fout(400, "Geef het apparaat een naam"); if (n.notitie !== undefined) n.notitie = n.notitie.trim().slice(0, 4000);
  for (const k of ["gekocht", "garantie"] as const) if (n[k] !== undefined) { if (n[k] === "") n[k] = null; if (n[k] && !isDag(n[k]!)) throw fout(400, "Deze datum bestaat niet"); }
  if (n.user_id != null && n.user_id !== was?.user_id && !mensen().some((m) => m.id === n.user_id)) throw fout(400, "Kies iemand uit deze cloud");
  if (n.user_id != null) n.bij = ""; else if (n.bij) n.user_id = null;
  const heeft = n.user_id !== undefined || n.bij !== undefined ? n.user_id != null || !!n.bij : was ? was.user_id !== null || !!was.bij : false;
  if (n.stand === "voorraad" || n.stand === "weg") Object.assign(n, { user_id: null, bij: "" }); else if (n.stand === undefined && heeft && (n.user_id !== undefined || n.bij !== undefined) && was && was.stand !== "reparatie") n.stand = "gebruik";
  return n;
}
const VELDEN = ["naam", "soort", "nummer", "model", "serie", "user_id", "bij", "plek", "stand", "gekocht", "prijs", "winkel", "garantie", "notitie", "beveiligd", "updates", "bezit", "toestel"] as const;
const wieVan = (a: { user_id?: number | null; bij?: string }) => a.user_id ?? (a.bij || null);
/** `stil`: een hele lijst tegelijk. Dan krijgt niemand bericht over iets dat hij al had. */
export function maak(ik: number, v: Invoer & { naam: string }, { stil = false, nu = Date.now() } = {}): Apparaat {
  const n = klopt(v), k = VELDEN.filter((x) => n[x] !== undefined);
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO apparaten (${k.join(", ")}, gemaakt, gewijzigd, weg_op) VALUES (${k.map(() => "?").join(",")},?,?,?)`).run(...k.map((x) => n[x]), nu, nu, n.stand === "weg" ? nu : null).lastInsertRowid);
    schrijf(id, ik, { veld: "nieuw", naar: wieVan(n) }, nu); if (n.user_id && !stil) vertel(ik, n.user_id, rij(id)!); return rij(id)!;
  })();
}
export function wijzig(ik: number, was: Apparaat, v: Invoer & { reden?: string }, nu = Date.now()): Apparaat {
  const { reden, ...rest } = v, n = klopt(rest, was), k = VELDEN.filter((x) => n[x] !== undefined && n[x] !== was[x]); if (!k.length) return was;
  return db.transaction(() => {
    db.prepare(`UPDATE apparaten SET ${k.map((x) => `${x} = ?`).join(", ")}, gewijzigd = ? WHERE id = ?`).run(...k.map((x) => n[x]), nu, was.id); const a = rij(was.id)!, uitleg = reden ? { reden: schoon(reden, 300) } : {};
    if (a.stand !== was.stand) { schrijf(a.id, ik, { veld: "stand", van: was.stand, naar: a.stand, ...uitleg }, nu); db.prepare("UPDATE apparaten SET weg_op = ? WHERE id = ?").run(a.stand === "weg" ? nu : null, a.id); }
    if (wieVan(a) !== wieVan(was)) { db.prepare("UPDATE apparaten SET terug = 0 WHERE id = ?").run(a.id); if (a.stand === was.stand || wieVan(a) !== null) schrijf(a.id, ik, { veld: "wie", van: wieVan(was), naar: wieVan(a) }, nu); if (a.user_id) vertel(ik, a.user_id, a); }
    if (a.plek !== was.plek) schrijf(a.id, ik, { veld: "plek", van: was.plek, naar: a.plek }, nu);
    return rij(a.id)!;
  })();
}
const vertel = (ik: number, wie: number, a: Apparaat) => { if (wie !== ik) meld(wie, "team.apparaat", { titel: a.naam, tekst: "Dit staat nu op jouw naam.", link: `deel/${DEEL}/${a.id}`, sleutel: `apparaat:${a.id}:${wie}:${a.gewijzigd}` }); };
export const wis = db.transaction((id: number) => { db.prepare("DELETE FROM apparaat_regels WHERE apparaat_id = ?").run(id); db.prepare("DELETE FROM ticket_dingen WHERE soort = 'apparaten' AND ding = ?").run(String(id)); db.prepare("DELETE FROM apparaten WHERE id = ?").run(id); });
/** Iemand gaat weg. Zijn naam blijft bij wat hij nog heeft staan tot het terug is, want anders weet niemand waar het ligt. */
export function weg(wie: number) {
  const hoe = getUser(wie)?.name || ""; db.prepare("UPDATE apparaten SET user_id = NULL, bij = ?, terug = 1 WHERE user_id = ?").run(hoe, wie); db.prepare("UPDATE apparaat_regels SET door = NULL WHERE door = ?").run(wie);
}
/** Moet het nog terugkomen? Ook als iemand niet meer kan inloggen maar zijn account er nog is. */
export const terugHalen = (a: Apparaat) => a.stand !== "weg" && (!!a.terug || (a.user_id !== null && getUser(a.user_id)?.status !== "active"));
export const wieHeet = (a: Apparaat) => (a.user_id === null ? a.bij : naam(a.user_id));

// ───────── Garantie ─────────
export const VOORAF = [0, 14, 30, 60, 90] as const;
export const vooraf = () => { const n = Number(getSetting("apparaten:vooraf") ?? 30); return VOORAF.includes(n as never) ? n : 30; };
export const zetVooraf = (n: number) => setSetting("apparaten:vooraf", String(n));
/** Loopt de garantie af binnen de tijd die gekozen is? */
export const looptAf = (a: Pick<Apparaat, "garantie" | "stand">, nu = Date.now()) => !!a.garantie && a.stand !== "weg" && a.garantie >= dagHier(nu) && a.garantie <= dagHier(nu + vooraf() * 864e5) && vooraf() > 0;
export function garantieRonde(nu = Date.now()) {
  if (!runtime.isLeader() || !apparatenAan() || !vooraf()) return;
  for (const a of db.prepare("SELECT * FROM apparaten WHERE stand <> 'weg' AND garantie BETWEEN ? AND ? ORDER BY garantie LIMIT 200").all(dagHier(nu), dagHier(nu + vooraf() * 864e5)) as Apparaat[])
    for (const w of metRecht("apparaten")) meld(w, "team.garantie", { titel: a.naam, tekst: "De garantie loopt bijna af. Is er nog iets mee, laat het dan nu maken.", link: `deel/${DEEL}/${a.id}`, sleutel: `garantie:${a.id}:${a.garantie}` }, nu);
}
