// taal: niet vertalen (de woorden zijn Nederlands en Engels door elkaar, om gegevens in een bericht mee te herkennen)
/**
 * Zoekt in een tekst naar gegevens die je liever niet zomaar mailt: een burgerservicenummer, een bankpas of creditcard, een pincode, een wachtwoord, een
 * geheime sleutel en het nummer van een paspoort of rijbewijs. Vaste regels, geen AI: een nummer telt pas als het controlecijfer klopt.
 *
 * Er komt nooit uit wát er stond, alleen welke soort en hoe vaak: het antwoord van de cloud en het logboek blijven dan vanzelf schoon.
 * `zeker` zegt of er bijna geen twijfel is. Alleen zulke vondsten kan een regel tegenhouden; bij twijfel vraagt je cloud het.
 */
export type Gegeven = "bsn" | "kaart" | "pin" | "wachtwoord" | "sleutel" | "identiteit";
export interface Vondst { soort: Gegeven; aantal: number; zeker: boolean }

/** Op deze plek stond een link, een mailadres of een rekeningnummer. */
const LEEG = "\uFFFC";
const VAN_TEVOREN = [/\bhttps?:\/\/\S+/gi, /[^\s@]{1,64}@[^\s@]{1,255}/g, /\b[A-Z]{2}\d{2} ?[A-Z\d]{4}(?: ?\d{4}){1,6}(?: ?\d{1,3})?(?!\d)/g];

/** De elfproef voor een burgerservicenummer. */
export function isBsn(s: string): boolean {
  if (!/^\d{9}$/.test(s) || /^(\d)\1*$/.test(s)) return false;
  let som = -Number(s[8]); for (let i = 0; i < 8; i++) som += Number(s[i]) * (9 - i);
  return som % 11 === 0;
}
/** Het controlecijfer op een bankpas of creditcard (Luhn). */
export function isLuhn(s: string): boolean {
  let som = 0; for (let i = 0; i < s.length; i++) { let c = Number(s[s.length - 1 - i]); if (i % 2 && (c *= 2) > 9) c -= 9; som += c; }
  return som % 10 === 0;
}

const BSN = /(?<!\d)(?:\d{9}|\d{4}([ .])\d{2}\1\d{3}|\d{3}([ .-])\d{3}\2\d{3})(?!\d)/g;
const BSN_WOORD = /\b(?:bsn|burger ?service ?(?:nummer|nr)|sofi(?:-?(?:nummer|nr))?|citizen service number|social security)/gi;
/** Nummers van negen cijfers die iets anders zijn. Staat zo'n woord vlak ervoor, dan is het geen burgerservicenummer. */
const ANDER_NUMMER = /(?:rsin|kvk|k\.v\.k|btw|vat|factuur|invoice|order|bestel|klant|customer|debiteur|crediteur|polis|policy|ticket|zaak|dossier|case|referentie|reference|\bref\b|kenmerk|artikel|\bsku\b|track|zending|pakket|\btel\b|telefoon|phone|mobiel|mobile|\bfax\b|\bgsm\b|whatsapp|rekening|account|meter|serie|serial|vergader|meeting|\bid\b)/gi;
const laatste = (tekst: string, re: RegExp) => { let plek = -1; for (const m of tekst.matchAll(re)) plek = m.index; return plek; };

interface Nummer { cijfers: string; past: boolean; bij: boolean }
function negens(tekst: string): Nummer[] {
  const uit: Nummer[] = [];
  for (const m of tekst.matchAll(BSN)) {
    const voor = tekst.slice(Math.max(0, m.index - 60), m.index), na = tekst.slice(m.index + m[0].length, m.index + m[0].length + 4), cijfers = m[0].replace(/\D/g, "");
    // Een stuk van een langer nummer, een telefoonnummer met landcode, of een btw-nummer.
    if (/(?:\d[ .,/-]?|(?:\+|\b00)\d{1,3}[ .-]?(?:\(0\) ?)?|\bNL ?)$/.test(voor) || /^(?:[ .,/-]?\d|B\d\d)/.test(na)) continue;
    // Welk woord staat er het dichtst voor?
    const vlak = voor.slice(-32), bij = laatste(voor, BSN_WOORD), ander = laatste(vlak, ANDER_NUMMER);
    if (ander >= 0 && ander + voor.length - vlak.length > bij) continue;
    uit.push({ cijfers, past: isBsn(cijfers), bij: bij >= 0 });
  }
  return uit;
}

const KAART = /(?<![\p{L}\d]|\d[ .,/-])(?:\d{4}([ -])\d{4}\1\d{4}\1\d{4}|\d{4}([ -])\d{6}\2\d{4,5}|\d{14,19})(?!\d|[ .,/-]\d)/gu;
const KAART_WOORD = /(?:credit ?card|debit ?card|kaartnummer|card ?(?:number|no)|bankpas|pasnummer|betaalpas|\bvisa\b|master ?card|maestro|amex|american express|\bcvc\b|\bcvv\b)/i;
/** Welke lengte bij welk begin hoort: Visa, Mastercard, American Express, Diners en Maestro. De laatste twee zijn te gewoon om zonder een woord erbij mee te tellen. */
const isKaart = (n: string, woord: boolean) => isLuhn(n) && (/^4\d{15}$|^5[1-5]\d{14}$|^2(?:2[2-9]|[3-6]\d|7[01])\d{13}$|^222[1-9]\d{12}$|^2720\d{12}$|^3[47]\d{13}$/.test(n) || (woord && /^3(?:0[0-5]|[68]\d)\d{11}$|^(?:5[06-8]|6\d)\d{12,17}$/.test(n)));

/** Bij een uitnodiging voor een vergadering staat vaak een pincode of wachtwoord dat juist mee moet. */
const VERGADERING = /zoom\.us|teams\.(?:microsoft|live)|meet\.google|webex|jitsi|(?:meeting|vergader(?:ing)?)[ -]?(?:id|code|nummer)|join (?:the|zoom|by)|deelnemen aan/i;
const PIN = /\b(?:pin ?-?code|puk ?-?code|pin|toegangscode|alarmcode|cvc2?|cvv2?)\b[^\n\d]{0,24}(?<!\d)\d{3,8}(?!\d|[.,:/-]\d)/gi;
// Elk stuk heeft een grens: anders kost een bericht met duizenden tabs of aanhalingstekens achter elkaar seconden.
const WACHTWOORD = /\b(?:wacht ?woord(?:en)?|wachtzin|paswoord|password|passwd|passphrase|passcode|ww|pwd?|herstelcodes?|recovery codes?)\b(?: (?:voor|van|for|of|bij|op) [^\n:=]{1,40}?)?(?: (?:is|wordt|luidt)(?: nu)?:?|[ \t]{0,40}[:=])[ \t]{0,40}(?:\n[ \t]{0,40})?["'“”‘’`<]{0,8}([^\s"“”<>]{4,80})([ \t]{0,200}(?:\n|$))?/gi;
/** "wachtwoord: vergeten", "wachtwoord is verlopen": daar staat geen wachtwoord. */
const GEEN = /^(?:vergeten|volgt|gewijzigd|veranderd|verlopen|verstuurd|onbekend|hetzelfde|dezelfde|opgeslagen|nodig|verplicht|correct|onjuist|fout|geldig|ongeldig|geblokkeerd|ingesteld|aangepast|hersteld|leeg|zelf|stuur|vraag|niet|geen|apart|telefonisch|via|instellen|herstellen|wijzigen|kiezen|forgotten|expired|changed|required|unknown|same|reset|incorrect|invalid|sent|none|separately|minimaal|minstens|maximaal|tekst|text|string|null|true|false|undefined)\b/i;
const SLEUTEL = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|PuTTY-User-Key-File-\d|\b(?:AKIA[A-Z\d]{16}|gh[opsu]_[A-Za-z\d]{36}|github_pat_\w{22,}|glpat-[\w-]{20}|xox[abprs]-[A-Za-z\d-]{20,}|sk_live_[A-Za-z\d]{16,}|sk-(?:ant-|proj-)?(?=[\w-]{0,60}\d)[\w-]{30,}|AIza[\w-]{35})\b/g;
const IDENTITEIT = /\b(paspoort|passport|identiteits(?:kaart|bewijs)|id-? ?(?:kaart|bewijs|card)|identity card|rijbewijs|driving licen[cs]e|driver'?s licen[cs]e|documentnummer)/gi;
/** Een Nederlands paspoort of identiteitskaart: twee letters (nooit een O), zes letters of cijfers en een cijfer. Een rijbewijs: tien cijfers. */
const DOCUMENT = /(?<![\p{L}\d])[A-NP-Z]{2}[A-NP-Z\d]{6}\d(?![\p{L}\d])/u, RIJBEWIJS = /(?<!\d)\d{10}(?!\d)/;

/** Leestekens achter een woord horen er niet bij. */
const zonderEind = (s: string) => { let n = s.length; while (n && ".,;:)'’`".includes(s[n - 1])) n--; return s.slice(0, n); };
const lijktGeheim = (s: string) => (/\d/.test(s) && /\p{L}/u.test(s)) || /\p{Ll}\p{Lu}/u.test(s) || /[!@#$%^&*+=?~_]\S/.test(s) || /^\d{4,}$/.test(s);
/** "De WW is 70% van je loon" gaat niet over een wachtwoord: een afkorting telt alleen met een dubbele punt erachter. */
const AFKORTING = /^(?:ww|pwd?)\b[^:=]*$/i;

/**
 * `document`: een lang stuk uit een bijlage in plaats van iets wat je net typte. Daar staan vaker rijen met nummers die toevallig kloppen, dus tellen die pas
 * als het woord erbij staat of als bijna alle nummers kloppen.
 */
export function zoekGevoelig(rauw: string, { document = false } = {}): Vondst[] {
  const tekst = VAN_TEVOREN.reduce((t, re) => t.replace(re, (m) => LEEG.repeat(m.length)), rauw), uit: Vondst[] = [];
  const bij = (soort: Gegeven, gevonden: Iterable<string>, zeker: boolean) => { const n = new Set(gevonden).size; if (n) uit.push({ soort, aantal: n, zeker }); };

  const nummers = negens(tekst), goed = nummers.filter((n) => n.past), woord = document ? new RegExp(BSN_WOORD.source, "i").test(tekst) : goed.some((n) => n.bij);
  const verschillend = (l: Nummer[]) => new Set(l.map((n) => n.cijfers)).size, rij = verschillend(goed) >= 3 && verschillend(goed) * 2 >= verschillend(nummers);
  if (!document || woord || rij) bij("bsn", goed.map((n) => n.cijfers), woord || rij);

  const kaart = KAART_WOORD.test(tekst), kaarten = [...tekst.matchAll(KAART)].map((m) => ({ heel: m[0], cijfers: m[0].replace(/\D/g, "") })).filter((k) => isKaart(k.cijfers, kaart)), los = kaarten.some((k) => /\D/.test(k.heel));
  if (!document || kaart || los) bij("kaart", kaarten.map((k) => k.cijfers), kaart || los);

  const vergadering = (plek: number) => VERGADERING.test(rauw.slice(Math.max(0, plek - 500), plek + 300));
  bij("pin", [...tekst.matchAll(PIN)].filter((m) => !vergadering(m.index)).map((m) => m[0]), true);
  const woorden = [...tekst.matchAll(WACHTWOORD)].flatMap((m) => {
    const w = zonderEind(m[1]), eind = m[2] !== undefined, voor = m[0].slice(0, m[0].length - (m[2]?.length ?? 0) - m[1].length);
    if (w.length < 4 || w.includes(LEEG) || GEEN.test(w) || /^[*•.xX_-]+$/.test(w) || /^[[{(%]/.test(w) || AFKORTING.test(voor) || vergadering(m.index)) return [];
    return lijktGeheim(w) ? [{ w, zeker: true }] : eind && !document && /[:=]/.test(voor) ? [{ w, zeker: false }] : [];
  });
  bij("wachtwoord", woorden.map((x) => x.w), woorden.some((x) => x.zeker));
  bij("sleutel", [...rauw.matchAll(SLEUTEL)].map((m) => m[0].slice(0, 200)), true);
  bij("identiteit", [...tekst.matchAll(IDENTITEIT)].flatMap((m) => { const na = tekst.slice(m.index, m.index + m[0].length + 60).split(/\n\s*\n/)[0], v = DOCUMENT.exec(na) ?? (/^(?:rij|dri)/i.test(m[0]) ? RIJBEWIJS.exec(na) : null); return v ? [v[0]] : []; }), true);
  return uit;
}

/** Van een foto of scan is de tekst niet te lezen, maar de naam zegt soms genoeg: "Kopie paspoort Jan.jpg". */
export const naamVerraadt = (naam: string): Vondst | null => (/(?:^|[^\p{L}])(?:paspoort|passport|rijbewijs|id[-_ ]?(?:kaart|bewijs|kopie|card)|identiteits(?:kaart|bewijs)|verblijfsvergunning|geboorteakte|bsn)(?:$|[^\p{L}]|kopie|scan)/iu.test(naam) ? { soort: "identiteit", aantal: 1, zeker: false } : null);
