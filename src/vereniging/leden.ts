/** De leden: erbij, wijzigen, opzeggen, zoeken en nakijken. Het lidnummer geeft de cloud zelf; het blijft altijd bij dezelfde persoon. */
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { ibanGoed, ibanSchoon } from "../facturen/rekenen.js";
import { ernaast } from "../leesdraad.js";
import { plat } from "../plat.js";
import { boekjaar, eindeNa, fout, isDag, leeftijd, logboek, noteer, plusDagen, vereniging, type Mag, type Vereniging } from "./basis.js";

export interface Lid {
  id: number; groep_id: number; nummer: number; voor: string; tussen: string; achter: string; geboren: string | null; mail: string; telefoon: string; ouder: string; oudermail: string; oudertelefoon: string;
  straat: string; postcode: string; plaats: string; land: string; soort_id: number | null; teams: string[]; sinds: string; opgezegd: string | null; tot: string | null; reden: string;
  iban: string; tenaam: string; wijze: "zelf" | "incasso"; mandaat: string; mandaat_op: string | null; mandaat_laatst: string | null; nieuws: number; notitie: string; velden: Record<string, string>; gewist: number | null; gemaakt: number; gewijzigd: number;
}
export interface Soort { id: number; groep_id: number; naam: string; bedrag: number; vanaf: number | null; tot: number | null; volgorde: number; weg: number }
export type LidRij = Omit<Lid, "teams" | "velden"> & { teams: string; velden: string };
export const leesLid = (r: LidRij): Lid => ({ ...r, teams: JSON.parse(r.teams) as string[], velden: JSON.parse(r.velden) as Record<string, string> });
export const lid = (id: number) => { const r = db.prepare("SELECT * FROM vereniging_leden WHERE id = ?").get(id) as LidRij | undefined; return r && leesLid(r); };
export const heet = (l: Pick<Lid, "voor" | "tussen" | "achter">) => [l.voor, l.tussen, l.achter].filter(Boolean).join(" ");
/** Naar wie een bericht gaat: bij een kind de ouder, en anders het lid zelf. */
export const mailVan = (l: Pick<Lid, "mail" | "oudermail" | "geboren">) => { const kind = (leeftijd(l.geboren) ?? 99) < 16; return (kind ? l.oudermail || l.mail : l.mail || l.oudermail).trim(); };

// ───────── Soorten ─────────
export const soorten = (v: number, ook = false) => db.prepare(`SELECT * FROM vereniging_soorten WHERE groep_id = ? ${ook ? "" : "AND weg=0"} ORDER BY volgorde, id`).all(v) as Soort[];
export type SoortIn = Pick<Soort, "naam" | "bedrag" | "vanaf" | "tot">;
export function zetSoort(v: number, s: SoortIn, id?: number): number {
  const naam = s.naam.trim(); if (!naam) throw fout(400, "Geef het een naam"); if (s.vanaf !== null && s.tot !== null && s.tot < s.vanaf) throw fout(400, "De hoogste leeftijd ligt onder de laagste");
  const andere = soorten(v).filter((x) => x.id !== id); if (andere.some((x) => plat(x.naam) === plat(naam))) throw fout(409, "Zo heet er al een"); if (andere.length >= 40) throw fout(400, "Er zijn al 40 soorten");
  if (id === undefined) return Number(db.prepare("INSERT INTO vereniging_soorten (groep_id, naam, bedrag, vanaf, tot, volgorde) VALUES (?,?,?,?,?,?)").run(v, naam, s.bedrag, s.vanaf, s.tot, andere.length).lastInsertRowid);
  if (!db.prepare("UPDATE vereniging_soorten SET naam = ?, bedrag = ?, vanaf = ?, tot = ? WHERE id = ? AND groep_id = ? AND weg=0").run(naam, s.bedrag, s.vanaf, s.tot, id, v).changes) throw fout(404, "Deze soort is er niet meer"); return id;
}
export function sluitSoort(v: number, id: number) {
  const n = db.prepare("SELECT COUNT(*) FROM vereniging_leden WHERE groep_id = ? AND soort_id = ? AND (tot IS NULL OR tot >= ?)").pluck().get(v, id, dagHier()) as number;
  if (n) throw fout(409, n === 1 ? "Er is nog een lid van deze soort. Geef dat eerst een andere soort." : `Er zijn nog ${n} leden van deze soort. Geef die eerst een andere soort.`);
  if (soorten(v).length < 2) throw fout(409, "Eén soort moet er blijven"); db.prepare("UPDATE vereniging_soorten SET weg = 1 WHERE id = ? AND groep_id = ?").run(id, v);
}
/** De soorten die bij een leeftijd passen; een soort zonder grens past altijd. */
const past = (s: Soort, jaar: number | null) => jaar === null || ((s.vanaf === null || jaar >= s.vanaf) && (s.tot === null || jaar <= s.tot));
/** Voor een nieuw lid: de soort met de krapste grens waar iemand in valt, anders de eerste. */
export function soortBij(alle: Soort[], geboren: string | null, op = dagHier()): number | null { const j = leeftijd(geboren, op); return (alle.find((s) => j !== null && (s.vanaf !== null || s.tot !== null) && past(s, j)) ?? alle.find((s) => s.vanaf === null && s.tot === null) ?? alle[0])?.id ?? null; }

// ───────── Erbij en wijzigen ─────────
const TEKST = ["voor", "tussen", "achter", "mail", "telefoon", "ouder", "oudermail", "oudertelefoon", "straat", "postcode", "plaats", "land", "tenaam", "mandaat", "notitie"] as const, DAGEN = ["geboren", "sinds", "mandaat_op"] as const;
export type LidIn = Partial<Pick<Lid, (typeof TEKST)[number] | "geboren" | "sinds" | "mandaat_op" | "soort_id" | "teams" | "iban" | "wijze" | "velden"> & { nieuws: boolean; nummer: number }>;
/** Eén gewoon mailadres. Elk deel achter de @ apart, zodat een lange rare tekst niet eindeloos zoekt. */
export const adres = (s: string) => /^[^\s@<>,;]+@[^\s@<>,;.]+(?:\.[^\s@<>,;.]+)+$/.test(s);
/** Een postcode zoals hij hoort: 1234 AB. Een andere blijft zoals hij is. */
export const postcode = (s: string) => { const m = /^(\d{4})\s*([a-z]{2})$/i.exec(s.trim()); return m ? `${m[1]} ${m[2].toUpperCase()}` : s.trim(); };
/** De invoer nagekeken en netjes; alleen wat meekomt. `streng` uit: bij het inlezen van een lijst valt weg wat niet klopt, in plaats van een fout. */
export function netjes(v: Vereniging, w: LidIn, streng = true): Partial<LidRij> {
  const uit: Record<string, unknown> = {}, mis = (tekst: string) => { if (streng) throw fout(400, tekst); };
  for (const k of TEKST) if (w[k] !== undefined) uit[k] = k === "notitie" ? w[k]!.trim() : w[k]!.replace(/\s+/g, " ").trim();
  if (w.postcode !== undefined) uit.postcode = postcode(w.postcode);
  for (const k of ["mail", "oudermail"] as const) if (uit[k] && !adres(uit[k] as string)) { mis("Dit mailadres klopt niet"); delete uit[k]; }
  for (const k of DAGEN) if (w[k] !== undefined) { if (w[k] && !isDag(w[k]!)) { mis("Deze datum klopt niet"); continue; } uit[k] = w[k] || null; }
  if (uit.geboren && (uit.geboren as string) > dagHier()) { mis("De geboortedatum ligt in de toekomst"); delete uit.geboren; }
  if (w.sinds !== undefined && !uit.sinds) { mis("Vul in sinds wanneer iemand lid is"); delete uit.sinds; }
  if (w.iban !== undefined) { const i = ibanSchoon(w.iban); if (i && !ibanGoed(i)) mis("Dit IBAN klopt niet. Kijk het nog eens na."); else uit.iban = i; }
  if (w.wijze !== undefined) uit.wijze = w.wijze; if (w.nieuws !== undefined) uit.nieuws = w.nieuws ? 1 : 0; if (w.nummer !== undefined) uit.nummer = w.nummer;
  if (w.teams !== undefined) uit.teams = JSON.stringify([...new Set(w.teams.map((t) => t.replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean))].slice(0, 20));
  if (w.velden !== undefined) { const kent = new Set(v.gegevens.velden.map((x) => x.id)); uit.velden = JSON.stringify(Object.fromEntries(Object.entries(w.velden).filter(([k, x]) => kent.has(k) && x.trim()).map(([k, x]) => [k, x.trim().slice(0, 300)]))); }
  if (w.soort_id !== undefined) { if (w.soort_id !== null && !soorten(v.id).some((s) => s.id === w.soort_id)) throw fout(400, "Deze soort lidmaatschap is er niet meer"); uit.soort_id = w.soort_id; }
  return uit as Partial<LidRij>;
}
export const volgendNummer = (v: number) => ((db.prepare("SELECT MAX(nummer) FROM vereniging_leden WHERE groep_id = ?").pluck().get(v) as number | null) ?? 0) + 1;
/** Een kenmerk voor een machtiging; de bank wil er een die nooit terugkomt. */
export const mandaatVoor = (nummer: number, dag: string) => ["LID" + String(nummer), dag.replaceAll("-", "")].join("-");
export function maakLid(v: Vereniging, w: LidIn, streng = true): number {
  const r = netjes(v, { sinds: dagHier(), ...w }, streng), nu = Date.now(); if (streng && !r.voor && !r.achter) throw fout(400, "Vul een naam in");
  if (r.nummer !== undefined && db.prepare("SELECT 1 FROM vereniging_leden WHERE groep_id = ? AND nummer = ?").get(v.id, r.nummer)) { if (streng) throw fout(409, "Dit lidnummer is al van iemand anders"); delete r.nummer; }
  r.nummer ??= volgendNummer(v.id); r.sinds ??= dagHier(); if (r.soort_id === undefined) r.soort_id = soortBij(soorten(v.id), r.geboren ?? null); if (r.wijze === "incasso") { r.mandaat_op ??= dagHier(); r.mandaat ||= mandaatVoor(r.nummer, r.mandaat_op); }
  const k = ["groep_id", ...Object.keys(r), "gemaakt", "gewijzigd"]; return Number(db.prepare(`INSERT INTO vereniging_leden (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).run(v.id, ...Object.values(r), nu, nu).lastInsertRowid);
}
/** Geeft terug welke vakken veranderden, zonder de inhoud: die komt nergens in een logboek. */
export function wijzigLid(v: Vereniging, l: Lid, w: LidIn, streng = true): string[] {
  const r = netjes(v, w, streng) as Record<string, unknown>, nu = { ...l, teams: JSON.stringify(l.teams), velden: JSON.stringify(l.velden) } as Record<string, unknown>;
  if (streng && ("voor" in r || "achter" in r) && !(r.voor ?? l.voor) && !(r.achter ?? l.achter)) throw fout(400, "Vul een naam in");
  if (r.nummer !== undefined && r.nummer !== l.nummer && db.prepare("SELECT 1 FROM vereniging_leden WHERE groep_id = ? AND nummer = ?").get(v.id, r.nummer)) { if (streng) throw fout(409, "Dit lidnummer is al van iemand anders"); delete r.nummer; }
  // Een andere rekening vraagt een nieuwe machtiging bij de bank; het kenmerk van de oude mag dan niet terugkomen als er al mee is afgeschreven.
  if (r.wijze === "incasso" && !(r.mandaat ?? l.mandaat)) { r.mandaat_op ??= l.mandaat_op ?? dagHier(); r.mandaat = mandaatVoor((r.nummer as number) ?? l.nummer, r.mandaat_op as string); }
  const anders = Object.keys(r).filter((k) => r[k] !== nu[k]); if (!anders.length) return [];
  db.prepare(`UPDATE vereniging_leden SET ${anders.map((k) => `${k} = ?`).join(", ")}, gewijzigd = ? WHERE id = ?`).run(...anders.map((k) => r[k]), Date.now(), l.id); return anders;
}

// ───────── Opzeggen ─────────
export function zegOp(ik: number, l: Lid, w: { op: string; tot?: string; reden?: string }) {
  const v = vereniging(l.groep_id)!; if (!isDag(w.op)) throw fout(400, "Deze datum klopt niet"); if (w.op > plusDagen(dagHier(), 1)) throw fout(400, "Vul de dag in waarop de opzegging kwam");
  const tot = w.tot ?? eindeNa(w.op, v.gegevens); if (!isDag(tot) || tot < l.sinds) throw fout(400, "Het lidmaatschap kan niet stoppen voordat het begon");
  db.transaction(() => { db.prepare("UPDATE vereniging_leden SET opgezegd = ?, tot = ?, reden = ?, gewijzigd = ? WHERE id = ?").run(w.op, tot, (w.reden ?? "").trim(), Date.now(), l.id); noteer(l.groep_id, ik, "opgezegd", { tot }, l.id); })();
}
/** Toch blijven, of weer terugkomen. Wie langer weg was, houdt zijn lidnummer en krijgt een nieuwe begindatum. */
export function blijft(ik: number, l: Lid, sinds?: string) {
  if (!l.tot) throw fout(409, "Dit lid heeft niet opgezegd"); if (l.gewist) throw fout(409, "De gegevens van dit lid zijn al gewist"); if (sinds && !isDag(sinds)) throw fout(400, "Deze datum klopt niet"); const weer = l.tot < dagHier();
  db.transaction(() => { db.prepare("UPDATE vereniging_leden SET opgezegd = NULL, tot = NULL, reden = '', sinds = ?, gewijzigd = ? WHERE id = ?").run(weer ? sinds ?? dagHier() : l.sinds, Date.now(), l.id); noteer(l.groep_id, ik, weer ? "weer-lid" : "blijft", {}, l.id); })();
}
/** Alleen iets wat er per ongeluk in kwam. Wie echt lid was, zegt op. */
export function gooiWeg(ik: number, l: Lid) { db.transaction(() => { db.prepare("DELETE FROM vereniging_logboek WHERE lid_id = ?").run(l.id); db.prepare("DELETE FROM vereniging_leden WHERE id = ?").run(l.id); noteer(l.groep_id, ik, "lid-weg", { nummer: l.nummer }); })(); }

// ───────── Zoeken en nakijken ─────────
export const TOON = ["nu", "nieuw", "weg", "nakijken", "jubileum", "oud"] as const;
export type Toon = (typeof TOON)[number];
/** Wie nu lid is, of het al heeft afgesproken. */
export const IS_LID = "(l.gewist IS NULL AND (l.tot IS NULL OR l.tot >= @nu))";
const JUBILEA = [10, 25, 40, 50, 60, 70, 75, 80];
/** Hoeveel jaar iemand dit jaar lid is, als dat een jubileum is. */
export const jubileum = (sinds: string, nu = dagHier()) => { const n = Number(nu.slice(0, 4)) - Number(sinds.slice(0, 4)); return JUBILEA.includes(n) ? n : null; };
const MIST = "(l.mail='' AND l.oudermail='')", GEEN_ADRES = "(l.straat='' OR l.plaats='')";
/** De leeftijd past niet meer bij de soort: een jeugdlid dat volwassen is. */
const SCHEEF = `EXISTS (SELECT 1 FROM vereniging_soorten s WHERE s.id = l.soort_id AND l.geboren IS NOT NULL AND ((s.tot IS NOT NULL AND date(l.geboren, '+' || (s.tot + 1) || ' years') <= @nu) OR (s.vanaf IS NOT NULL AND date(l.geboren, '+' || s.vanaf || ' years') > @nu)))`;
/** Zonder rekening kan een incasso niet. */
const GEEN_REKENING = "(l.wijze='incasso' AND l.iban='')";
const DUBBEL = "EXISTS (SELECT 1 FROM vereniging_leden d WHERE d.groep_id = l.groep_id AND d.id <> l.id AND d.gewist IS NULL AND d.achter = l.achter AND d.voor = l.voor AND l.achter <> '' AND d.geboren IS l.geboren AND (d.tot IS NULL OR d.tot >= @nu))";
const WAAR: Record<Toon, string> = {
  nu: IS_LID, nieuw: `l.sinds IS NOT NULL AND ${IS_LID} AND l.sinds >= @begin`, weg: `${IS_LID} AND l.tot IS NOT NULL`, nakijken: `${IS_LID} AND (${MIST} OR ${GEEN_ADRES} OR ${SCHEEF} OR ${GEEN_REKENING} OR ${DUBBEL} OR l.soort_id IS NULL)`,
  jubileum: `${IS_LID} AND CAST(substr(@nu, 1, 4) AS INTEGER) - CAST(substr(l.sinds, 1, 4) AS INTEGER) IN (${JUBILEA.join(",")})`, oud: "l.gewist IS NULL AND l.tot < @nu",
};
export interface Zoek { toon?: Toon; q?: string; soort?: number; team?: string; aantal: number; vanaf: number }
const vast = (v: Vereniging) => { const nu = dagHier(); return { v: v.id, nu, begin: boekjaar(nu, v.gegevens.boekjaar).van }; };
const VAKKEN = "instr(plat(concat_ws(' ', l.voor, l.tussen, l.achter, l.nummer, l.mail, l.oudermail, l.ouder, l.telefoon, l.oudertelefoon, l.plaats, l.straat, l.postcode)), @w";
export async function zoekLeden(v: Vereniging, z: Zoek): Promise<{ totaal: number; items: Lid[] }> {
  const woorden = (z.q ?? "").split(/\s+/).filter(Boolean).slice(0, 8).map(plat), p: Record<string, unknown> = { ...vast(v), ...Object.fromEntries(woorden.map((w, i) => [`w${i}`, w])), soort: z.soort ?? null, team: z.team ?? null };
  const waar = `l.groep_id = @v AND ${WAAR[z.toon ?? "nu"]} AND (@soort IS NULL OR l.soort_id = @soort) AND (@team IS NULL OR EXISTS (SELECT 1 FROM json_each(l.teams) WHERE value = @team))${woorden.map((_, i) => " AND ".concat(VAKKEN, String(i), ")")).join("")}`;
  const orde = z.toon === "weg" ? "l.tot, l.achter COLLATE NOCASE" : z.toon === "nieuw" ? "l.sinds DESC, l.id DESC" : z.toon === "oud" ? "l.tot DESC, l.id DESC" : "l.achter COLLATE NOCASE, l.voor COLLATE NOCASE, l.id";
  const totaal = await ernaast(`SELECT COUNT(*) AS n FROM vereniging_leden l WHERE ${waar}`).all(p) as { n: number }[], items = await ernaast(`SELECT l.* FROM vereniging_leden l WHERE ${waar} ORDER BY ${orde} LIMIT @aantal OFFSET @vanaf`).all({ ...p, aantal: z.aantal, vanaf: z.vanaf }) as LidRij[];
  return { totaal: totaal[0].n, items: items.map(leesLid) };
}
/** Aantallen voor het overzicht. */
export async function telLeden(v: Vereniging) {
  const [t] = await ernaast(`SELECT COALESCE(SUM(${WAAR.nu} AND l.sinds <= @nu), 0) AS leden, COALESCE(SUM(${WAAR.nieuw}), 0) AS nieuw, COALESCE(SUM(${WAAR.weg}), 0) AS weg, COALESCE(SUM(${WAAR.jubileum}), 0) AS jubileum, COALESCE(SUM(${WAAR.nakijken}), 0) AS nakijken,
    COALESCE(SUM(${WAAR.oud}), 0) AS oud FROM vereniging_leden l WHERE l.groep_id = @v`).all(vast(v)) as { leden: number; nieuw: number; weg: number; jubileum: number; nakijken: number; oud: number }[];
  const per = await ernaast(`SELECT l.soort_id AS id, COUNT(*) AS n FROM vereniging_leden l WHERE l.groep_id = @v AND ${IS_LID} GROUP BY l.soort_id`).all(vast(v)) as { id: number | null; n: number }[]; return { ...t, per };
}
export async function teamsVan(v: Vereniging) { return await ernaast(`SELECT value AS naam, COUNT(*) AS n FROM vereniging_leden l, json_each(l.teams) WHERE l.groep_id = @v AND ${IS_LID} GROUP BY value ORDER BY value COLLATE NOCASE`).all(vast(v)) as { naam: string; n: number }[]; }
/** Wat er aan één lid nog mist of niet meer klopt. */
export function nakijken(l: Lid, alle: Soort[]): string[] {
  const s = alle.find((x) => x.id === l.soort_id), j = leeftijd(l.geboren), dubbel = l.achter ? db.prepare("SELECT id FROM vereniging_leden WHERE groep_id = ? AND id <> ? AND gewist IS NULL AND achter = ? AND voor = ? AND geboren IS ? AND (tot IS NULL OR tot >= ?)").pluck().get(l.groep_id, l.id, l.achter, l.voor, l.geboren, dagHier()) : undefined;
  return [!l.mail && !l.oudermail ? "mail" : "", !l.straat || !l.plaats ? "adres" : "", !s ? "soort" : !past(s, j) ? "leeftijd" : "", l.wijze === "incasso" && !l.iban ? "rekening" : "", dubbel ? "dubbel" : ""].filter(Boolean);
}
/** Een lid zoals het scherm het laat zien, met alleen wat deze functie mag zien. */
export function toonLid(l: Lid, mag: Set<Mag>, alle: Soort[]) {
  const geld = mag.has("leden") || mag.has("geld-zien"), nu = dagHier();
  return { id: l.id, v: l.groep_id, nummer: l.nummer, naam: heet(l), voor: l.voor, tussen: l.tussen, achter: l.achter, geboren: l.geboren, leeftijd: leeftijd(l.geboren), mail: l.mail, telefoon: l.telefoon, ouder: l.ouder, oudermail: l.oudermail, oudertelefoon: l.oudertelefoon,
    straat: l.straat, postcode: l.postcode, plaats: l.plaats, land: l.land, soort: l.soort_id, teams: l.teams, sinds: l.sinds, opgezegd: l.opgezegd, tot: l.tot, reden: mag.has("leden") ? l.reden : "", nieuws: !!l.nieuws, notitie: mag.has("leden") ? l.notitie : "", velden: l.velden,
    stand: l.gewist ? "gewist" : l.tot && l.tot < nu ? "oud" : l.sinds > nu ? "straks" : l.tot ? "weg" : "lid", wijze: l.wijze, ...(geld ? { iban: l.iban, tenaam: l.tenaam, mandaat: l.mandaat, mandaat_op: l.mandaat_op } : {}), jubileum: l.tot ? null : jubileum(l.sinds, nu), mist: l.gewist || (l.tot && l.tot < nu) ? [] : nakijken(l, alle) };
}
export const kortLid = (l: Lid, alle: Soort[]) => ({ id: l.id, nummer: l.nummer, naam: heet(l), achter: l.achter, plaats: l.plaats, soort: alle.find((s) => s.id === l.soort_id)?.naam ?? "", teams: l.teams, sinds: l.sinds, tot: l.tot, jubileum: l.tot ? null : jubileum(l.sinds), mist: nakijken(l, alle) });
export { logboek };
