/**
 * Een papier lezen: wat voor soort is het, van wanneer tot wanneer loopt het, hoe zeg je het op en wat gebeurt er als je niets doet?
 *
 * Vaste regels, geen model: elke vondst komt met de zin waar hij in stond, zodat je zelf kunt zien of het klopt. Zuiver: geen database, geen netwerk.
 * Wie het stuurde en de nummers van die afzender leest src/inkoop/herkennen.ts. De tekst komt van buiten: alles gaat per zin met een vaste bovengrens.
 */
import { BEDRAG, DATUM, labelGoed, leesBedrag, leesDatum } from "../inkoop/herkennen.js";
import type { Soort } from "./soorten.js";
import { schuif, dagenErbij } from "./termijn.js";

// taal: niet vertalen (woorden die in papieren van anderen staan, niet op ons scherm)
export const VELDEN = ["soort", "titel", "datum", "begin", "eind", "opzeg", "verlengt", "bedrag", "kenmerk"] as const;
export type Veld = typeof VELDEN[number];
/** Bedragen in centen, dagen als jjjj-mm-dd, termijnen als "1m" of "14d". `waar` is per veld de zin waar het stond, `punten` hoe zeker we zijn van de soort. */
export interface Papier {
  soort: Soort; punten: number; titel: string; datum: string | null; begin: string | null; eind: string | null; opzeg: string; verlengt: string;
  bedrag: number | null; per: "" | "maand" | "kwartaal" | "jaar"; kenmerk: string; waar: Partial<Record<Veld, string>>;
}
/** Wat we van een afzender leerden: welke soort het was, en welk woord er vóór een dag of nummer stond die jij verbeterde. */
export interface Leer { soort?: Soort; labels?: Partial<Record<"datum" | "eind" | "kenmerk", string[]>> }

// ───────── Zinnen ─────────

const MAX_TEKST = 200_000, MAX_ZIN = 500, MAX_ZINNEN = 1500, MAX_REGEL = 300;
const regels = (tekst: string) => tekst.slice(0, MAX_TEKST).replace(/[\u00a0\t\r\f]/g, " ").replace(/[‐‑–—]/g, "-").replace(/[’`]/g, "'").split("\n").map((r) => r.replace(/ {2,}/g, " ").trim().slice(0, MAX_REGEL));
/** Regels die bij elkaar horen worden één zin: "met een opzeg-" en "termijn van één maand" staan in een brief vaak onder elkaar. */
function zinnenVan(r: string[]): string[] {
  const uit: string[] = []; let stuk = "";
  const klaar = () => { for (const z of stuk.split(/(?<=[.;!?])(?<!\b(?:art|nr|jan|feb|mrt|apr|jun|jul|aug|sep|sept|okt|nov|dec|incl|excl|max|min|ca|dhr|mevr|mw)\.) (?=[A-ZÀ-Ý•])/)) for (let i = 0; i < z.length; i += MAX_ZIN) uit.push(z.slice(i, i + MAX_ZIN)); stuk = ""; };
  for (const x of r) { if (!x) { klaar(); continue; } stuk = /\p{Ll}-$/u.test(stuk) && /^\p{Ll}/u.test(x) ? stuk.slice(0, -1) + x : stuk ? `${stuk} ${x}` : x; if (stuk.length > 4000) klaar(); }
  klaar(); return uit.map((z) => z.trim()).filter(Boolean).slice(0, MAX_ZINNEN);
}
/** Het stukje om een vondst heen, op hele woorden. */
function citaat(zin: string, van: number, lang: number): string {
  let a = Math.max(0, van - 60), b = Math.min(zin.length, van + lang + 60);
  while (a > 0 && zin[a - 1] !== " ") a--; while (b < zin.length && zin[b] !== " ") b++;
  return `${a ? "… " : ""}${zin.slice(a, b).trim()}${b < zin.length ? " …" : ""}`.slice(0, 260);
}

// ───────── Waarden ─────────

const MAAND = "jan|feb|mrt|maa|mar|apr|mei|may|jun|jul|aug|sep|okt|oct|nov|dec", ENGELS = `(?:${MAAND})[a-z]{0,6}\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}`, ENGELS2 = `\\d{1,2}(?:st|nd|rd|th) (?:of )?(?:${MAAND})[a-z]{0,6},? \\d{4}`;
const DAG = `(?:${ENGELS}|${ENGELS2}|${DATUM})`, DAGEN = new RegExp(`(?<![\\d.-])${DAG}`, "giu");
/** Ook "March 1, 2027" en "1st of March 2027". */
export function dagUit(s: string): string | null {
  const v = s.trim().replace(/(\d)(?:st|nd|rd|th)(?: of)?/i, "$1").replace(/,/g, ""), m = /^([a-z]{3,10})\.? (\d{1,2}) (\d{4})$/i.exec(v);
  return leesDatum(m ? `${m[2]} ${m[1]} ${m[3]}` : v);
}
const GETAL: Record<string, number> = { een: 1, één: 1, eén: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10, elf: 11, twaalf: 12, veertien: 14, achttien: 18, vierentwintig: 24, dertig: 30, zesendertig: 36, zestig: 60, negentig: 90, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fourteen: 14, eighteen: 18, "twenty-four": 24, thirty: 30, "thirty-six": 36, sixty: 60, ninety: 90 };
const TEL = `(?:\\d{1,3}|${Object.keys(GETAL).sort((a, b) => b.length - a.length).join("|")})`, STUK = "(?:kalender|calendar )?(?:dag(?:en)?|we(?:ek|ken)|maand(?:en)?|kwarta(?:al|len)|ja(?:ar|ren)|days?|weeks?|months?|quarters?|years?)";
/** "drie (3) maanden", "3 maanden", "één kalendermaand", "2 years'". */
const DUUR = `(?<!\\p{L})(${TEL})(?: ?\\((?:${TEL})\\))?(?: volle| hele| gehele| aaneengesloten| full| consecutive)?[ -](${STUK})(?!\\p{L})`;
function termijn(getal: string, stuk: string): string {
  const n = /^\d/.test(getal) ? Number(getal) : GETAL[getal.toLowerCase()] ?? 0, s = stuk.toLowerCase().replace(/^kalender|^calendar /, "");
  if (!n) return "";
  const uit = /^(dag|day)/.test(s) ? [n, "d"] : /^we/.test(s) ? [n, "w"] : [n * (/^(kwart|quart)/.test(s) ? 3 : /^(ja|year)/.test(s) ? 12 : 1), "m"];
  return Number(uit[0]) <= 999 ? uit.join("") : "";
}

interface Vondst<T> { waarde: T; waar: string }
type Kandidaat = RegExp | { p: RegExp; niet: RegExp };
/** De eerste vondst: eerst het sterkste patroon in elke zin, dan het volgende. `groep` maakt er een waarde van. */
function zoek<T>(zinnen: string[], patronen: Kandidaat[], maak: (m: RegExpExecArray, zin: string, i: number) => T | null): Vondst<T> | null {
  for (const k of patronen) {
    const { p, niet } = k instanceof RegExp ? { p: k, niet: null } : k;
    for (let i = 0; i < zinnen.length; i++) {
      p.lastIndex = 0; let m: RegExpExecArray | null;
      if (niet?.test(zinnen[i])) continue;
      while ((m = p.exec(zinnen[i]))) { const waarde = maak(m, zinnen[i], i); if (waarde !== null) return { waarde, waar: citaat(zinnen[i], m.index, m[0].length) }; if (!m[0]) p.lastIndex++; }
    }
  }
  return null;
}
const re = (s: string) => new RegExp(`(?<!\\p{L})(?:${s})`, "giu"), letterlijk = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ───────── Dagen ─────────

const TUSSEN = "[^\\d€]{0,45}?", EIND = "(?:contract|huur|polis|hoofd(?:premie)?|premie|lidmaatschaps)?(?:einddatum|vervaldatum|verloopdatum|expiratiedatum)|einde (?:van (?:de|het) )?(?:looptijd|contract(?:periode)?|overeenkomst|garantie(?:periode)?|huur(?:periode)?|abonnement|verzekering|lidmaatschap)|garantie (?:geldig )?tot|geldig (?:tot|t/m)|geldigheid|expir(?:y|ation) date|end date|valid (?:until|through|thru)|warranty (?:until|expires)";
const BEGIN = "ingangsdatum|begindatum|startdatum|aanvangsdatum|datum (?:van )?ingang|ingaande(?: op)?|met ingang van|gaat in op|start op|vangt aan op|aanvang(?: van)?|begint op|aankoopdatum|datum (?:van )?aankoop|gekocht op|leverdatum|start date|commencement date|effective date|commenc(?:e|es|ing) on|(?:takes effect|effective) (?:on|as of|from)|date of purchase|purchase date";
const EIND_DAG = [
  re(`(?:van|vanaf|periode|from|tussen)[ :]{0,3}${DAG}[ ,]{0,2}(?:tot en met|t/m|tot|-|until|through|to|en)[ :]{0,3}(${DAG})`),
  re(`(?:${EIND})[ :=|-]{0,6}(?:en met |is |op )?(${DAG})`),
  re(`(?:loopt (?:af )?(?:tot|t/m|op|door tot)|eindigt|verloopt|vervalt|geldt tot|aangegaan tot|afgesloten tot|verzekerd tot|duurt tot|gedekt tot|expires?|terminates?|ends?|(?:shall )?(?:continue|remain)[a-z ]{0,20} until)(?!\\p{L})${TUSSEN}(${DAG})`),
  re(`(?:${EIND})(?!\\p{L})${TUSSEN}(${DAG})`),
  re(`${DAG}[ ,]{0,2}(?:tot en met|t/m)[ :]{0,3}(${DAG})`),
];
const BEGIN_DAG = [re(`(?:van|vanaf|periode|from)[ :]{0,3}(${DAG})[ ,]{0,2}(?:tot|t/m|-|until|through|to)(?!\\p{L})`), re(`(?:${BEGIN})(?!\\p{L})[ :=|-]{0,6}(${DAG})`), re(`(?:${BEGIN})(?!\\p{L})${TUSSEN}(${DAG})`)];
const BRIEF_DAG = [
  { p: re(`(?:datum|dagtekening|date|dated|briefdatum|polisdatum|afgiftedatum|datum (?:van )?afgifte|documentdatum|factuurdatum)[ :.]{1,4}(${DAG})`), niet: /geboorte|birth/i },
  re(`(?:getekend|ondertekend|opgemaakt|overeengekomen|afgegeven|signed|made|entered into)(?!\\p{L})[^\\d€]{0,60}?(${DAG})`),
  { p: new RegExp(`(?:^|\\p{Lu}\\p{L}{2,30}, ?(?:de |den )?)(${DAG})(?=$| )`, "gu"), niet: /geboren|geboorte|born|birth/i },
];
/** "Hoofdvervaldatum: 1 januari", zonder jaar: de eerstvolgende na de dag van de brief. */
const ZONDER_JAAR = [re(`(?:contract|hoofd(?:premie)?|premie)?(?:vervaldatum|vervaldag)[ :=|-]{0,6}(?:is |op )?(\\d{1,2}) (${MAAND})[a-z]{0,6}(?! ?\\d{4})`)];
const alsDag = (m: RegExpExecArray) => dagUit(m[1]);

// ───────── Termijnen ─────────

const LOOPTIJD = [
  re(`(?:contract|minimale |minimum )?(?:looptijd|duur|contractduur|contractperiode|garantie(?:periode|termijn|duur)?|initial term|minimum term|warranty(?: period)?|term)(?!\\p{L})[^\\d.]{0,40}?${DUUR}`),
  re(`(?:aangegaan|afgesloten|geldt|gesloten|geldig|entered into|loopt|valid)(?!\\p{L})[^\\d.]{0,40}?(?:voor|van|for)(?!\\p{L})[^\\d.]{0,30}?${DUUR}`),
  re(`${DUUR} (?:volledige |fabrieks|limited )?(?:garantie|warranty)`),
  re(`(?:voor de duur van|voor een periode van|for a (?:period|term) of) ${DUUR}`),
];
const VOOR_HET_EIND = "(?:v[oó][oó]r|voorafgaand aan|before|prior to)";
const OPZEG = [
  re(`(?:opzeg(?:gings)?(?:termijn|periode)|termijn van opzegging|notice period|period of notice)(?!\\p{L})[^\\d.;]{0,50}?${DUUR}`),
  re(`(?:opgezegd|opzeggen|opzegging|beëindigd|beëindigen|terminated?|cancel(?:led)?)(?!\\p{L})[^.;]{0,90}?(?:termijn van|inachtneming van|minimaal|uiterlijk|ten minste|tenminste|minstens|at least|upon|with|giving)(?!\\p{L})[^\\d.;]{0,30}?${DUUR}`),
  re(`(?:met een termijn van|met inachtneming van(?: een termijn van)?) ${DUUR}`),
  re(`${DUUR}'?s? (?:prior |advance )?(?:written )?notice`),
  re(`(?:minimaal|uiterlijk|ten minste|tenminste|minstens|at least|no later than)(?!\\p{L}) ${DUUR} ${VOOR_HET_EIND}(?!\\p{L})[^.;]{0,40}?(?:einde?|einddatum|afloop|verlenging|vervaldatum|contractvervaldatum|verstrijken|end|expiry|expiration|renewal|termination)`),
];
const PER = "(?:maandelijks|per maand|elke maand|monthly)", PER_MAAND = [re(`${PER} (?:op ?zegbaar|te beëindigen|op te zeggen|cancellable)`), re(`(?:op ?zegbaar|cancel(?:lable)?) (?:per maand|any month|monthly)`)], PER_DAG = [re("(?:dagelijks|per dag|elk moment|op elk moment|ieder moment|at any time) (?:op ?zegbaar|opzeggen|op te zeggen|worden opgezegd|cancellable)")];
const NIET_DOOR = re("(?:niet|geen|not|zonder)(?!\\p{L})[^.;]{0,30}(?:verlengd|verlenging|renew\\p{L}*)|(?:eindigt|stopt|vervalt) (?:dan )?(?:van rechtswege|automatisch|vanzelf)|zonder dat (?:hiervoor |daarvoor )?(?:een )?opzegging|expires? automatically|terminates? automatically|no automatic renewal");
const VANZELF = "(?:stilzwijgend\\p{L}*|automatisch\\p{L}*|telkens|steeds|jaarlijks|vanzelf|automatic(?:ally)?|tacit(?:ly)?)", VERLENG = "(?:verleng\\p{L}*|voortgezet|voortgezette|doorloop\\p{L}*|renew\\p{L}*|extend\\p{L}*)";
const DOOR = [
  re(`(?:${VANZELF}[^.;]{0,60}?${VERLENG}|${VERLENG}[^.;]{0,40}?${VANZELF}|wordt[^.;]{0,30}? verlengd (?:met|voor)|renews? for)(?!\\p{L})[^\\d.;]{0,60}?${DUUR}`),
  re(`(?:${VANZELF}[^.;]{0,30}?(?:met|voor|for)[^\\d.;]{0,30}?${DUUR})[^.;]{0,20}?${VERLENG}`),
];
const DOOR_LOS = [re(`${VANZELF}[^.;]{0,60}?${VERLENG}`), re(`${VERLENG}[^.;]{0,40}?${VANZELF}`)], ONBEPAALD = re("(?:voor )?onbepaalde (?:tijd|duur)|(?:an )?indefinite (?:period|term)|per maand verlengd|monthly basis"), VERVOLG = [re(`${VERLENG}(?!\\p{L})[^\\d.;]{0,60}?${DUUR}`)];

// ───────── Soort ─────────

/** Punten per woord. In de kop of de naam telt een woord dubbel. */
const WOORDEN: [Soort, number, string][] = [
  ["verzekering", 4, "polis(?:blad|nummer|voorwaarden|overzicht)?|\\p{L}*verzekering(?:sbewijs|en)?|insurance|policy (?:number|schedule)"], ["verzekering", 2, "verzekerde(?:n)?|verzekeringnemer|verzekeraar|dekking|insured|coverage"], ["verzekering", 1, "premie|eigen risico|premium"],
  ["wonen", 6, "huur(?:overeenkomst|contract)|lease agreement|tenancy agreement|koopovereenkomst (?:woning|appartement)"], ["wonen", 3, "huurder|verhuurder|tenant|landlord|vereniging van eigenaars|vve|hypotheek\\p{L}*|mortgage"], ["wonen", 1, "huurprijs|servicekosten|waarborgsom|woonruimte|woning|appartement"],
  ["abonnement", 4, "\\p{L}*abonnement(?:en)?|lidmaatschap|subscription|membership|energie(?:contract|overeenkomst)|leveringsovereenkomst"], ["abonnement", 2, "sim[ -]?only|internet|elektriciteit|stroom|gas|sportschool|fitness|glasvezel|donateur"],
  ["garantie", 6, "garantie(?:bewijs|certificaat|kaart)|warranty (?:certificate|card)"], ["garantie", 3, "garantie(?:periode|termijn|voorwaarden)?|warranty"], ["garantie", 1, "serienummer|serial number|aankoopbewijs|aankoopdatum|reparatie"],
  // Een bon met de garantie erop bewaar je om die garantie, ook al staat er Factuur boven.
  ["garantie", 2, `garantie(?!\\p{L})[^\\d.]{0,20}?${DUUR}|${DUUR} (?:volledige |fabrieks|limited )?(?:garantie|warranty)`],
  ["rekening", 4, "factuur|invoice|rekening courant|nota|aanmaning|betalingsherinnering|acceptgiro"], ["rekening", 2, "te betalen|betalingskenmerk|factuurnummer|amount due|vervaldatum factuur"],
  ["belasting", 6, "aanslag(?:biljet|nummer)?|belastingdienst|woz(?:-?(?:waarde|beschikking))?|\\p{L}+belasting(?:en)?"], ["belasting", 3, "belasting(?:en)?|toeslag(?:en)?|btw-?aangifte|aangifte|waterschap|tax (?:return|assessment)"],
  ["auto", 5, "kenteken(?:bewijs|card)?|apk(?:-?\\p{L}+)?|rdw|private lease|leaseauto|vehicle registration"], ["auto", 2, "voertuig|rijbewijs|kilometerstand|merk en type|vehicle"],
  ["werk", 7, "arbeids(?:overeenkomst|contract)|loonstrook|loonspecificatie|salaris(?:strook|specificatie)|jaaropga(?:ve|af)|employment (?:agreement|contract)|payslip"], ["werk", 3, "werkgever|werknemer|proeftijd|pensioen\\p{L}*|uwv|employer|employee"], ["werk", 1, "salaris|vakantiegeld|cao|salary"],
  ["zorg", 4, "pati[ëe]nt(?:nummer|en)?|verwijsbrief|verwijzing|huisarts\\p{L}*|ziekenhuis|polikliniek|patient"], ["zorg", 2, "behandeling|medicatie|recept|specialist|diagnose|tandarts\\p{L}*|vaccinatie\\p{L}*"],
  ["bank", 5, "rekeningafschrift|bankafschrift|financieel jaaroverzicht|jaaroverzicht|krediet(?:overeenkomst)?|leningsovereenkomst|leenovereenkomst|bank statement|loan agreement"], ["bank", 2, "lening|spaarrekening|betaalrekening|beleggen|beleggings\\p{L}+|creditcard|rentepercentage"],
  ["overheid", 5, "vergunning|beschikking|uittreksel|bezwaarschrift|omgevingsvergunning|permit"], ["overheid", 2, "gemeente|provincie|ministerie|burgemeester|college van|bezwaar|kamer van koophandel"],
  ["akte", 7, "notari(?:ële|ele|s|eel)|testament|levenstestament|akte van \\p{L}+|huwelijkse voorwaarden|samenlevings(?:contract|overeenkomst)|notary"], ["akte", 3, "statuten|volmacht|power of attorney"],
  ["opleiding", 5, "diploma|cijferlijst|onderwijsovereenkomst|getuigschrift|studieresultaten"], ["opleiding", 2, "certificaat van deelname|leerling|student|cursus|opleiding|school"],
  ["contract", 4, "(?:samenwerkings|opdracht|onderhouds|service|licentie|gebruiks|raam|dienstverlenings|verwerkers|koop|hosting|lease)(?:overeenkomst|contract)|overeenkomst(?: van opdracht)?|contract|agreement|non-disclosure agreement"], ["contract", 2, "partijen|opdrachtgever|opdrachtnemer|leverancier|the parties|supplier"], ["contract", 1, "opzegtermijn|looptijd|ondertekening|notice period"],
];
const SOORT_WOORDEN = WOORDEN.map(([soort, punten, w]) => ({ soort, punten, p: new RegExp(`(?<![\\p{L}])(?:${w})(?![\\p{L}])`, "iu") }));
/** Dit is over een contract, geen contract: voorwaarden, een offerte, reclame. */
export const GEEN_PAPIER = /(?<!\p{L})(?:algemene (?:\p{L}+ )?voorwaarden|gebruiksvoorwaarden|leveringsvoorwaarden|polisvoorwaarden|voorwaarden|privacy\p{L}*|offerte|prijsopgave|quotation|terms (?:and conditions|of (?:service|use))|nieuwsbrief|newsletter|brochure|handleiding|manual|vacature|curriculum vitae|cv|concept|draft|template|sjabloon|voorbeeldcontract)(?!\p{L})/iu;
/** Zo heet het papier zelf: dat zegt meer dan "Contract". */
const TITEL = /(?<!\p{L})((?:\p{L}{2,25}(?:overeenkomst|contract|abonnement|polis|certificaat|bewijs|beschikking|afschrift|specificatie|strook|akte)|overeenkomst van (?:opdracht|geldlening|koop)|(?:zorg|auto|reis|woon|inboedel|opstal|uitvaart|leven|aansprakelijkheids|rechtsbijstand|bedrijfs|arbeidsongeschiktheids|inkomens|fiets|dieren|motor|cyber)\p{L}{0,12}verzekering|jaaropga(?:ve|af)|(?:voorlopige |definitieve )?aanslag(?:biljet)? [\p{L}]{4,30}|woz-beschikking|akte van \p{L}{4,20}|financieel jaaroverzicht|verwijsbrief|cijferlijst|diploma|testament|levenstestament|(?:employment|lease|service|licen[cs]e|loan|tenancy|consulting|maintenance|partnership|non-disclosure) agreement|warranty certificate|insurance policy)(?: (?:20\d{2}))?)(?!\p{L})/iu;
const TITEL_LOS = /(?<!\p{L})(polisblad|lidmaatschap|abonnement)(?!\p{L})/iu;
const GEEN_TITEL = /^(?:deze|uw|uwer|de|het|een|dit|leges|betaal\p{L}*|legitimatie\p{L}*|identiteits\p{L}*)/iu;

/** In de kop staan de naam, het onderwerp en de eerste regels achter elkaar: alleen het stuk waar het woord in staat. */
const regelBij = (kop: string, op: number) => kop.slice(kop.lastIndexOf(" · ", op) < 0 ? 0 : kop.lastIndexOf(" · ", op) + 3, kop.indexOf(" · ", op) < 0 ? undefined : kop.indexOf(" · ", op)).trim().slice(0, 200);
function bepaalSoort(kop: string, tekst: string, leer: Leer): { soort: Soort; punten: number; waar: string } {
  const punt = new Map<Soort, number>(), eerste = new Map<Soort, string>();
  for (const { soort, punten, p } of SOORT_WOORDEN) {
    const k = p.exec(kop), t = k ?? p.exec(tekst); if (!t) continue;
    punt.set(soort, (punt.get(soort) ?? 0) + punten * (k ? 2 : 1)); if (!eerste.has(soort)) eerste.set(soort, k ? regelBij(kop, t.index) : citaat(tekst, t.index, t[0].length));
  }
  if (leer.soort) punt.set(leer.soort, (punt.get(leer.soort) ?? 0) + 6);
  const [soort, punten] = [...punt].sort((a, b) => b[1] - a[1])[0] ?? ["anders", 0];
  return punten < 4 ? { soort: "anders", punten: 0, waar: "" } : { soort, punten, waar: eerste.get(soort) ?? "" };
}

// ───────── Bedrag en nummer ─────────

const GELD = `(?:€|eur(?:o)?|\\$|£|usd|gbp) ?(${BEDRAG}|\\d{1,3}(?:[.,]\\d{3})*(?:,-)?(?![\\d.,]\\d))`;
const RITME: [string, RegExp, "maand" | "kwartaal" | "jaar"][] = [["maand", re(`${GELD}(?: \\([^)]{0,40}\\))?[^.;€\\d]{0,30}?(?:per|/|p\\.?/?|each|a) ?(?:maand|mnd|m\\.?(?!\\p{L})|month)`), "maand"], ["kwartaal", re(`${GELD}[^.;€\\d]{0,30}?per kwartaal`), "kwartaal"], ["jaar", re(`${GELD}[^.;€\\d]{0,30}?(?:per|/|p\\.?|a) ?(?:jaar|jr|year|annum)`), "jaar"]];
const VAST_BEDRAG = re(`(?:(maand|jaar|kwartaal)(?:premie|bedrag|huur|termijn|prijs)|(?:totale |bruto |netto |kale )?(?:premie|huur(?:prijs)?|abonnementskosten|termijnbedrag|contributie))(?: per (maand|jaar|kwartaal))?[^\\d€]{0,40}?${GELD}`);
const centen = (s: string) => leesBedrag(s) ?? (/^\d[\d.,]*?(?:,-)?$/.test(s) ? Number(s.replace(/,-$/, "").replace(/[.,]/g, "")) * 100 : null);
const KENMERK: [Soort[] | null, string][] = [
  [["verzekering"], "polis(?:nummer|nr\\.?)|policy (?:number|no\\.?)"], [["wonen", "contract", "abonnement", "werk", "auto"], "(?:contract|overeenkomst|huurcontract)[ -]?(?:nummer|nr\\.?)|contract (?:number|no\\.?)|agreement (?:number|no\\.?)"], [["belasting"], "aanslag(?:nummer|nr\\.?)|beschikkingsnummer"], [["auto"], "kenteken"], [["garantie"], "serienummer|serial (?:number|no\\.?)|garantienummer"], [["abonnement"], "lidmaatschapsnummer|lidnummer|abonnementsnummer|aansluitnummer"], [["zorg"], "pati[ëe]ntnummer"], [["rekening"], "factuurnummer|invoice (?:number|no\\.?)"],
  [null, "zaaknummer|dossiernummer|ons kenmerk|kenmerk|referentie(?:nummer)?|klantnummer|relatienummer|reference(?: number)?|customer (?:number|no\\.?)"],
];
const NUMMER = "[ :#.=-]{1,4}([A-Z0-9][A-Z0-9./-]{2,28}[A-Z0-9](?: \\d{2,8}){0,3})(?![\\p{L}])";

/** Namen en waarden als twee blokken onder elkaar: zo komt een tabel van een polisblad uit een pdf. Geeft regels "naam: waarde". */
function blokken(r: string[]): string[] {
  const groepen: string[][] = [[]], uit: string[] = [];
  for (const x of r) if (x) groepen.at(-1)!.push(x); else if (groepen.at(-1)!.length) groepen.push([]);
  const naam = (x: string) => x.length < 45 && /^\p{L}/u.test(x) && !/\d/.test(x);
  for (let i = 0; i + 1 < groepen.length && uit.length < 200; i++) {
    const a = groepen[i], b = groepen[i + 1];
    if (a.length === b.length && a.length <= 20 && a.every(naam) && b.some((x) => /\d/.test(x)) && b.every((x) => x.length < 80)) a.forEach((n, k) => uit.push(`${n.replace(/:$/, "")}: ${b[k]}`));
  }
  // "Einddatum" alleen op een regel, met de waarde op de volgende.
  for (let i = 0; i + 1 < r.length && uit.length < 400; i++) if (r[i] && naam(r[i]) && r[i].split(" ").length < 5) { const v = r[i + 1] || r[i + 2] || ""; if (v && v.length < 60 && /\d/.test(v)) uit.push(`${r[i].replace(/:$/, "")}: ${v}`); }
  return uit;
}

/** Alles wat we in de tekst kunnen vinden. `naam` is hoe het bestand heet, `onderwerp` dat van de mail. Wat je bij deze afzender verbeterde (`leer`) gaat voor. */
export function lees(tekst: string, o: { naam?: string; onderwerp?: string; leer?: Leer; vandaag: string }): Papier {
  const r = regels(tekst), tabel = blokken(r), zinnen = [...r.filter((x) => x && x.length < 120 && /\d/.test(x)), ...tabel, ...zinnenVan(r)], waar: Papier["waar"] = {};
  const plat = r.filter(Boolean).join(" ").replace(/(\p{Ll})- (?=\p{Ll})/gu, "$1"), kop = [(o.naam ?? "").replace(/\.\w{2,4}$/, "").replace(/[_]/g, " "), o.onderwerp ?? "", ...r.filter(Boolean).slice(0, 8)].join(" · ").slice(0, 700), leer = o.leer ?? {};
  const neem = <T>(veld: Veld, v: Vondst<T> | null): T | null => { if (v) waar[veld] = v.waar; return v?.waarde ?? null; };
  const geleerd = (veld: "datum" | "eind") => (leer.labels?.[veld] ?? []).filter(labelGoed).map((l) => re(`${letterlijk(l)}[^\\d\\p{L}]{0,6}(${DAG})`));
  const s = bepaalSoort(kop, plat, leer); if (s.waar) waar.soort = s.waar;
  let datum = neem("datum", zoek(zinnen, [...geleerd("datum"), ...BRIEF_DAG], (m) => { const d = alsDag(m); return d && d <= dagenErbij(o.vandaag, 31) ? d : null; }));
  const begin = neem("begin", zoek(zinnen, BEGIN_DAG, alsDag));
  if (!datum) { const alle = r.slice(0, 25).filter((x) => !/geboren|geboorte|birth/i.test(x)).flatMap((x) => [...x.matchAll(DAGEN)].map((m) => dagUit(m[0]))).filter((d): d is string => !!d && d <= o.vandaag); datum = alle[0] ?? null; }
  let eind = neem("eind", zoek(zinnen, [...geleerd("eind"), ...EIND_DAG], (m) => { const d = alsDag(m); return d && (!begin || d > begin) && (!datum || d >= datum) ? d : null; }));
  const start = begin ?? datum;
  if (!eind) {
    const v = zoek(zinnen, ZONDER_JAAR, (m) => { const na = start && start > dagenErbij(o.vandaag, -400) ? start : o.vandaag, j = Number(na.slice(0, 4)); return [j, j + 1].map((x) => leesDatum(`${m[1]} ${m[2]} ${x}`)).find((d) => d && d > na) ?? null; });
    eind = neem("eind", v);
  }
  if (!eind && start) eind = neem("eind", zoek(zinnen, LOOPTIJD.map((p) => ({ p, niet: s.soort === "rekening" ? /proeftijd|probation|betalingstermijn|binnen \d+ dagen|garantie|warranty/i : /proeftijd|probation|betalingstermijn|binnen \d+ dagen/i })), (m) => { const [g, w] = m.slice(-2), t = termijn(g, w); return t && !/d$/.test(t) ? dagenErbij(schuif(start, t), -1) : null; }));
  let opzeg = neem("opzeg", zoek(zinnen, OPZEG, (m) => { const [g, w] = m.slice(1, 3), t = termijn(g, w); return t && Number(t.slice(0, -1)) * (t.endsWith("m") ? 30 : t.endsWith("w") ? 7 : 1) <= 400 ? t : null; })) ?? "";
  let verlengt = "";
  const nee = zoek(zinnen, [NIET_DOOR], (m) => m[0]), door = nee ? null : zoek(zinnen, DOOR, (m) => termijn(m[1], m[2]) || null);
  if (nee) waar.verlengt = nee.waar;
  else if (door) { verlengt = door.waarde; waar.verlengt = door.waar; }
  else {
    const los = zoek(zinnen, DOOR_LOS, (_m, zin, i) => ({ zin, i }));
    if (los) { waar.verlengt = los.waar; const verder = zoek(zinnen.slice(los.waarde.i + 1, los.waarde.i + 3), VERVOLG, (m) => termijn(m[1], m[2]) || null); ONBEPAALD.lastIndex = 0; verlengt = verder?.waarde ?? (ONBEPAALD.test(los.waarde.zin) ? "1m" : "12m"); }
  }
  if (!opzeg) { const m = zoek(zinnen, PER_MAAND, () => "1m"), d = m ? null : zoek(zinnen, PER_DAG, () => "1d"), v = m ?? d; if (v) { opzeg = v.waarde; waar.opzeg = v.waar; if (!verlengt && !nee) { verlengt = "1m"; waar.verlengt = v.waar; } } }
  // Een polis met een hoofdvervaldatum loopt door tot je hem opzegt; dat staat er vaak niet bij.
  if (!verlengt && !nee && s.soort === "verzekering" && eind && /hoofd(?:premie)?vervaldatum|prolongatie/i.test(plat)) verlengt = "12m";
  const vooraan = plat.slice(0, 3000), t = TITEL.exec(kop) ?? TITEL.exec(vooraan) ?? TITEL_LOS.exec(kop), titel = t && !GEEN_TITEL.test(t[1]) ? t[1][0].toUpperCase() + t[1].slice(1).toLowerCase().replace(/\bwoz\b/, "WOZ") : "";
  let bedrag: number | null = null, per: Papier["per"] = "";
  const geld = zoek(zinnen, [VAST_BEDRAG], (m) => { const c = centen(m[3]); return c && c > 0 ? { c, per: (m[1] ?? m[2] ?? "").toLowerCase() } : null; });
  for (const [, p, welk] of RITME) { const v = zoek(zinnen, [p], (m) => { const c = centen(m[1]); return c && c > 0 ? c : null; }); if (v) { bedrag = v.waarde; per = welk; waar.bedrag = v.waar; break; } }
  if (bedrag === null && geld) { bedrag = geld.waarde.c; per = geld.waarde.per as Papier["per"]; waar.bedrag = geld.waar; }
  const nummers = [...(leer.labels?.kenmerk ?? []).filter(labelGoed).map(letterlijk), ...KENMERK.filter(([k]) => k?.includes(s.soort)).map(([, w]) => w), KENMERK.at(-1)![1]];
  const kenmerk = neem("kenmerk", zoek(zinnen, nummers.map((w) => re(`(?:${w})(?!\\p{L})${NUMMER}`)), (m) => /\d/.test(m[1]) && !dagUit(m[1]) ? m[1].trim() : null)) ?? "";
  return { soort: s.soort, punten: s.punten, titel, datum, begin, eind, opzeg, verlengt, bedrag, per, kenmerk, waar };
}

/** Lijkt dit genoeg op een papier om er zelf over te beginnen? Streng: liever een contract gemist dan elke bijlage voorgelegd. */
export function belangrijk(p: Papier, naam: string, onderwerp: string, tekst: string): boolean {
  const kop = `${naam.replace(/[_.-]/g, " ")} · ${tekst.slice(0, 200)}`;
  if (p.soort === "anders" || p.soort === "rekening" || GEEN_PAPIER.test(kop) || GEEN_PAPIER.test(onderwerp)) return false;
  return p.punten >= 14 || (p.punten >= 8 && !!(p.eind || p.opzeg || p.titel));
}

/** Het woord vlak vóór een dag of nummer die jij invulde, om het de volgende keer zelf te vinden. Leeg als het niet in de tekst staat. */
export function woordVoor(tekst: string, veld: "datum" | "eind" | "kenmerk", waarde: string): string {
  const r = regels(tekst), alle = [...r.filter(Boolean), ...blokken(r)], p = veld === "kenmerk" ? new RegExp(`(?<![A-Z0-9])${letterlijk(waarde)}(?![A-Z0-9])`, "gi") : DAGEN;
  for (const x of alle) for (const m of x.matchAll(p)) {
    if (veld !== "kenmerk" && dagUit(m[0]) !== waarde) continue;
    const woorden = x.slice(Math.max(0, m.index - 80), m.index).replace(/[ :#=-]+$/, "").toLowerCase().split(" "), stuk: string[] = [];
    while (woorden.length && stuk.length < 3 && /^\p{L}+\.?$/u.test(woorden.at(-1)!)) stuk.unshift(woorden.pop()!);
    const l = stuk.join(" "); if (labelGoed(l)) return l;
  }
  return "";
}
