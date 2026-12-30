/**
 * Een functie in het bestuur gaat over naar een ander. Een opvolger moet het zonder hulp van zijn voorganger kunnen: alles van de vereniging hoort al bij de groep en niet bij
 * een persoon, en hier staat wat er nog moet gebeuren. Wat de cloud zelf kan zien (een betaling die nog uitgezocht moet worden) vinkt hij zelf af; wat daarbuiten gebeurt
 * (de bank, de KVK, sleutels) vink je met de hand af.
 *
 * Tot het afronden kunnen ze er allebei bij. Kan de voorganger niet meer helpen, dan stopt hij meteen en loopt de lijst gewoon door.
 */
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { ledenVan } from "../groepen/index.js";
import { ernaast } from "../leesdraad.js";
import { groepMetRechten } from "../rechten/stand.js";
import { OWNER_ID } from "../users.js";
import { DEEL, fout, isDag, magVan, metMag, naam, noteer, plusDagen, regelt, uitgebreid, vereniging, verenigingAan, verenigingen, ziet, type Vereniging } from "./basis.js";
import { benoem, functie, stopTermijn, termijn, wijzigTermijn, zittend, type Functie, type Termijn } from "./bestuur.js";
import { rondes, standen } from "./contributie.js";
import { incassos } from "./incasso.js";
import { telLeden } from "./leden.js";
import { bewaarKopie, spullenVan, type Ding } from "./spullen.js";

export const WISSEL_FEATURE = "vereniging-overdracht-v1";
FEATURES.push(WISSEL_FEATURE);
export const wisselDicht = () => (runtime.featureMissing(WISSEL_FEATURE) ? "Je servers worden nog bijgewerkt. Overdragen kan zodra alle dataservers de nieuwste versie draaien." : null);

export interface Vink { wie: string; tijd: number; /** Niet nodig bij deze functie. */ nvt?: boolean }
export interface Overdracht {
  id: number; groep_id: number; functie_id: number; van_termijn: number; naar_termijn: number; dag: string;
  af: Record<string, Vink>; stand: "bezig" | "klaar" | "terug"; erbij: number; begonnen: number; klaar: number | null;
}
type Rij = Omit<Overdracht, "af"> & { af: string };
const lees = (r: Rij): Overdracht => ({ ...r, af: JSON.parse(r.af) as Record<string, Vink> });
export const overdracht = (id: number) => { const r = db.prepare("SELECT * FROM vereniging_overdrachten WHERE id = ?").get(id) as Rij | undefined; return r && lees(r); };
export const lopend = (v: number) => (db.prepare("SELECT * FROM vereniging_overdrachten WHERE groep_id = ? AND stand = 'bezig' ORDER BY dag, id").all(v) as Rij[]).map(lees);
/** Wie erbij horen: de termijnen van allebei, en de functie. */
export const om = (o: Overdracht): { van: Termijn; naar: Termijn; f: Functie } => ({ van: termijn(o.van_termijn)!, naar: termijn(o.naar_termijn)!, f: functie(o.functie_id)! });
/** Wie het bestuur regelt ziet elke overdracht, en verder alleen de twee om wie het gaat. */
export const rol = (ik: number, o: Overdracht) => { const { van, naar } = om(o); return naar.user_id === ik ? "nieuw" : van.user_id === ik ? "oud" : regelt(ik, o.groep_id) ? "regelt" : null; };
export function eisOverdracht(ik: number, id: number): Overdracht { const o = overdracht(id); if (!o || !ziet(ik, o.groep_id) || !vereniging(o.groep_id) || !rol(ik, o)) throw fout(404, "Deze overdracht is er niet meer"); return o; }
const eisBezig = (o: Overdracht) => { if (o.stand !== "bezig") throw fout(409, "Deze overdracht is al afgerond"); };

export interface Begin { functie: number; naar: number; van: number; dag?: string; tot?: string | null; /** De voorganger stopt nu al. */ meteen?: boolean; bewaar?: boolean }
export function begin(ik: number, v: Vereniging, w: Begin): number {
  if (!regelt(ik, v.id)) throw fout(403, "Wie welke functie heeft, regelt iemand van het bestuur of de eigenaar van de cloud");
  const f = functie(w.functie), oud = termijn(w.van), nu = dagHier(), dag = w.dag ?? nu; if (!f || f.weg || f.groep_id !== v.id) throw fout(404, "Deze functie is er niet meer");
  if (!oud || oud.groep_id !== v.id || oud.functie_id !== f.id) throw fout(404, "Deze functie is er niet meer"); if (oud.user_id === w.naar) throw fout(400, `${naam(w.naar)} heeft deze functie al`);
  if (!isDag(dag) || dag < nu) throw fout(400, "Kies vandaag of een dag die nog komt");
  if (lopend(v.id).some((o) => o.van_termijn === oud.id || (o.functie_id === f.id && termijn(o.naar_termijn)?.user_id === w.naar))) throw fout(409, "Deze functie wordt al overgedragen");
  return db.transaction(() => {
    const had = ledenVan(v.id).some((l) => l.id === w.naar), al = zittend(v.id, f.id).find((t) => t.user_id === w.naar), naar = al?.id ?? benoem(ik, v.id, { functie: f.id, wie: w.naar, tot: w.tot });
    if (!oud.einde && !w.meteen && dag > oud.van) wijzigTermijn(ik, oud.id, { tot: dag });
    const id = Number(db.prepare("INSERT INTO vereniging_overdrachten (groep_id, functie_id, van_termijn, naar_termijn, dag, erbij, begonnen) VALUES (?,?,?,?,?,?,?)").run(v.id, f.id, oud.id, naar, oud.einde || w.meteen ? nu : dag, al || had ? 0 : 1, Date.now()).lastInsertRowid);
    if (w.meteen && !oud.einde) laatGaan(ik, oud.id, w.bewaar !== false); return id;
  })();
}
/** Heeft iemand nog een andere functie, dan blijft hij in de groep. */
const nogEen = (t: Termijn) => zittend(t.groep_id).some((x) => x.id !== t.id && x.user_id === t.user_id);
/** De voorganger stopt en gaat uit het bestuur. Hangen er rechten in de cloud aan de groep, dan haalt alleen de eigenaar hem eruit; bij de leden en het geld kan hij dan al niet meer. `streng`: dan een fout, in plaats van hem in de groep te laten. */
export function laatGaan(ik: number, id: number, bewaar: boolean, streng = false) {
  const t = termijn(id); if (!t || (!regelt(ik, t.groep_id) && t.user_id !== ik)) throw fout(404, "Deze functie is er niet meer");
  const uit = !nogEen(t) && t.user_id !== null && (streng || ik === OWNER_ID || !groepMetRechten(t.groep_id));
  db.transaction(() => { if (uit && bewaar && !t.einde) bewaarKopie(t.groep_id, t.user_id!); stopTermijn(ik, id, uit); })();
}
export function rondAf(ik: number, o: Overdracht, bewaar: boolean) {
  eisBezig(o); const { van, naar, f } = om(o), wie = rol(ik, o); if (naar.einde) throw fout(409, `${naar.naam} heeft deze functie niet meer. Kies Gaat niet door, en begin opnieuw met iemand anders.`);
  if (!van.einde && wie === "nieuw" && !regelt(ik, o.groep_id)) throw fout(403, `Dat doet ${van.naam}, of iemand die het bestuur regelt`);
  db.transaction(() => { if (!van.einde) laatGaan(ik, van.id, bewaar); db.prepare("UPDATE vereniging_overdrachten SET stand = 'klaar', klaar = ? WHERE id = ?").run(Date.now(), o.id); noteer(o.groep_id, ik, "overgedragen", { functie: f.naam, van: van.naam, naar: naar.naam }); })();
}
/** Het gaat niet door: de opvolger stopt weer. Dat kan zolang de voorganger er nog is. */
export function gaatNietDoor(ik: number, o: Overdracht) {
  eisBezig(o); if (!regelt(ik, o.groep_id)) throw fout(403, "Met jouw functie in het bestuur wijzig je dit niet"); const { van, naar } = om(o); if (van.einde && !naar.einde) throw fout(409, `${van.naam} is al gestopt. Geef de functie bij Bestuur aan iemand anders.`);
  db.transaction(() => { if (!naar.einde) stopTermijn(ik, naar.id, !!o.erbij); db.prepare("UPDATE vereniging_overdrachten SET stand = 'terug', klaar = ? WHERE id = ?").run(Date.now(), o.id); })();
}

// ───────── Goed om te weten ─────────
export interface Tip { tekst: string; wie: string; tijd: number }
export const tip = (functieId: number) => db.prepare("SELECT tekst, wie, tijd FROM vereniging_tips WHERE functie_id = ?").get(functieId) as Tip | undefined;
/** Wie de functie heeft, en wie het bestuur regelt. De eigenaar van de cloud zonder functie niet: er kan van alles in staan. */
export const magTip = (ik: number, f: Functie) => zittend(f.groep_id, f.id).some((t) => t.user_id === ik) || magVan(ik, f.groep_id).has("bestuur");
export function schrijfTip(ik: number, f: Functie, tekst: string) {
  if (!magTip(ik, f)) throw fout(403, "Alleen wie deze functie heeft schrijft hier iets op"); const t = tekst.trim();
  if (t) db.prepare("INSERT INTO vereniging_tips (functie_id, groep_id, tekst, wie, tijd) VALUES (?,?,?,?,?) ON CONFLICT(functie_id) DO UPDATE SET tekst = excluded.tekst, wie = excluded.wie, tijd = excluded.tijd").run(f.id, f.groep_id, t, naam(ik), Date.now());
  else db.prepare("DELETE FROM vereniging_tips WHERE functie_id = ?").run(f.id);
}

// ───────── Wat er nog moet ─────────
/** Met de hand af te vinken: dit gebeurt buiten de cloud, of alleen iemand weet het. */
export const HAND = ["kvk", "bank", "kas", "adres", "wachtwoorden", "thuis", "spullen", "cloud"] as const;
export interface Punt { id: string; af: boolean; hand: boolean; vink?: Vink; /** Hoeveel het er zijn, of sinds wanneer. Alleen voor wie dat met zijn functie mag zien. */ n?: number; dag?: string | null; dingen?: Ding[]; mist?: string[] }
export async function punten(ik: number, o: Overdracht): Promise<Punt[]> {
  const v = vereniging(o.groep_id)!, { van, f } = om(o), mag = uitgebreid(f.mag), mijn = magVan(ik, v.id), geld = mag.has("geld"), uit: Punt[] = [], vink = (id: string, meer: Partial<Punt> = {}) => uit.push({ id, hand: true, af: !!o.af[id], ...(o.af[id] ? { vink: o.af[id] } : {}), ...meer });
  const zelf = (id: string, af: boolean, meer: Partial<Punt>, wil: "geld-zien" | "leden-zien" | "mail") => uit.push({ id, hand: false, af, ...(mijn.has(wil) ? meer : {}) });
  uit.push({ id: "tips", hand: false, af: !!tip(f.id) }); vink("kvk"); if (geld) vink("bank");
  if (geld) {
    const [{ alles }, t] = await Promise.all([standen(v), ernaast("SELECT COALESCE(SUM(b.stand = 'open'), 0) AS open, MAX(b.dag) AS dag FROM vereniging_bankregels b WHERE b.groep_id = ?").all(v.id) as Promise<{ open: number; dag: string | null }[]>]), nu = dagHier();
    const incasso = db.prepare("SELECT 1 FROM vereniging_leden WHERE groep_id = ? AND wijze = 'incasso' AND gewist IS NULL LIMIT 1").get(v.id), mist = [!v.gegevens.iban && "iban", incasso && !v.gegevens.incassant && "incassant"].filter(Boolean) as string[], klaar = incassos(v.id).filter((i) => !i.gedaan);
    zelf("rekening", !mist.length, { mist }, "geld-zien"); if (alles.openN || t[0].dag) zelf("afschrift", !alles.openN || (!!t[0].dag && t[0].dag >= plusDagen(nu, -35)), { dag: t[0].dag }, "geld-zien");
    if (t[0].dag) zelf("uitzoeken", !t[0].open, { n: t[0].open }, "geld-zien"); if (klaar.length) zelf("incasso", false, { n: klaar.length, dag: klaar[0].dag }, "geld-zien"); vink("kas");
  }
  if (mag.has("leden")) { const { nakijken } = await telLeden(v); zelf("nakijken", !nakijken, { n: nakijken }, "leden-zien"); }
  if (mag.has("mail")) { const n = db.prepare("SELECT COUNT(*) FROM vereniging_post WHERE groep_id = ? AND stand IN ('bezig', 'gestopt')").pluck().get(v.id) as number; if (n) zelf("bericht", false, { n }, "mail"); }
  if (mag.has("bestuur")) vink("adres");
  if (!van.einde && van.user_id !== null && !nogEen(van)) {
    const d = spullenVan(v.id, van.user_id); if (d.length) uit.push({ id: "spullen", hand: d.some((x) => !x.kan), af: d.every((x) => x.kan) || !!o.af.spullen, ...(o.af.spullen ? { vink: o.af.spullen } : {}), dingen: d });
    if (van.user_id === OWNER_ID) vink("cloud");
  }
  vink("wachtwoorden"); vink("thuis"); return uit;
}
export function vinkAf(ik: number, o: Overdracht, id: string, stand: "gedaan" | "nvt" | null) {
  eisBezig(o); const af = { ...o.af }; if (stand) af[id] = { wie: naam(ik), tijd: Date.now(), ...(stand === "nvt" ? { nvt: true } : {}) }; else delete af[id];
  db.prepare("UPDATE vereniging_overdrachten SET af = ? WHERE id = ?").run(JSON.stringify(af), o.id);
}
/** Hoe het ervoor staat, met alleen wat deze persoon mag zien. */
export async function feiten(ik: number, v: Vereniging) {
  const mag = magVan(ik, v.id), [t, s] = await Promise.all([mag.has("leden-zien") ? telLeden(v) : null, mag.has("geld-zien") ? standen(v) : null]), r = s ? rondes(v.id)[0] : undefined, d = r && s!.per.get(r.id);
  return { ...(t ? { leden: t.leden, nieuw: t.nieuw, weg: t.weg } : {}), ...(s ? { ronde: r && d ? { id: r.id, naam: r.naam, bedrag: d.bedrag - d.kwijt, betaald: d.betaald } : null, laat: s.alles.laat, laatN: s.alles.laatN } : {}) };
}

// ───────── Wie er iets mee moet ─────────
const BINNENKORT = 30;
/** Wie er binnenkort aftreedt zonder dat er een opvolger bekend is. */
export const aftredend = (v: number, nu = dagHier()) => { const l = lopend(v); return zittend(v).filter((t) => t.tot && t.tot <= plusDagen(nu, BINNENKORT) && !l.some((o) => o.van_termijn === t.id)); };
/** Voor de lijst op Vandaag met wat er nog openstaat (src/doen.ts). */
export function wachtOpBestuur(ik: number, nu = dagHier()): { id: string; soort: "mij"; titel: string; uitleg: string; naar: string; weg: boolean }[] {
  if (!verenigingAan(ik) || wisselDicht()) return []; const uit: ReturnType<typeof wachtOpBestuur> = [], zet = (id: string, titel: string, uitleg: string, naar: string) => { if (!uit.some((x) => x.id === id)) uit.push({ id, soort: "mij", titel, uitleg, naar: `deel/${DEEL}/${naar}`, weg: true }); };
  for (const v of verenigingen()) {
    for (const o of lopend(v.id)) {
      const { van, naar, f } = om(o), pad = `overdracht/${o.id}`;
      if (naar.user_id === ik && !naar.einde) zet("mij:overnemen", `Je neemt een functie over: ${f.naam}`, van.einde ? "Loop de lijst na met wat er nog moet gebeuren." : `Loop de lijst na zolang ${van.naam} je nog kan helpen.`, pad);
      else if (van.user_id === ik && !van.einde) zet("mij:overdragen", `Je draagt een functie over: ${f.naam}`, `Schrijf op wat ${naar.naam} moet weten.`, pad);
      else if (!van.einde && o.dag < nu && metMag(v.id, "bestuur").includes(ik)) zet("mij:wisselen", `Rond de overdracht af: ${f.naam}`, `${van.naam} kan er nu nog steeds bij.`, pad);
    }
    const regelaars = metMag(v.id, "bestuur"); if (regelaars.length ? !regelaars.includes(ik) : ik !== OWNER_ID) continue;
    const t = aftredend(v.id, nu)[0]; if (t) zet("mij:opvolger", `Zoek een opvolger: ${functie(t.functie_id)!.naam}`, `${t.naam} treedt af.`, "bestuur");
  }
  return uit;
}
