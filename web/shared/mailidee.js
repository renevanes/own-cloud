/**
 * Leest in een mail of er een afspraak of een taak in zit. Met vaste regels (zoals snel toevoegen), dus zonder AI-model en altijd hetzelfde.
 * Het blijft een voorstel: er gebeurt niets tot je erop tikt en opslaat. Alleen rekenen: geen scherm, geen netwerk (test/mailidee.test.ts).
 */
// taal: niet vertalen (een mail lezen gaat per taal anders)
import { lees } from "../features/snel.js";
import { leesEngels } from "../features/snel-en.js";

const EINDE = /^(?:>|-{2,}\s*(?:original|oorspronkelijk|doorgestuurd|forwarded)|_{10,}|op .{5,200}(?:schreef|heeft).{0,80}:?$|on .{5,200}wrote:?$|(?:van|from): .+@|-- ?$)/i;
const AFSLUITING = /^(?:met vriendelijke groet|vriendelijke groet|hartelijke groet|groet(?:en|jes)?|mvg|kind regards|best regards|regards|cheers)\b/i;
/** Wat iemand zelf schreef: zonder de mail eronder, zonder ondertekening. Regels die alleen voor de breedte zijn afgebroken, horen bij elkaar. */
export function eigenTekst(tekst) {
  const uit = [];
  for (const r of String(tekst ?? "").slice(0, 12_000).replace(/\r/g, "").split("\n")) { const t = r.trim(); if (EINDE.test(t) || AFSLUITING.test(t)) break; uit.push(t); }
  return uit.join("\n").replace(/([^\n.!?:])\n(?=[a-z0-9])/g, "$1 ");
}
export const zinnen = (tekst) => eigenTekst(tekst).split(/(?<=[!?])\s+|(?<=[^\d\s]\.)\s+(?=\p{Lu})|(?<=\d\.)\s+(?=\p{Lu})|\n+/u).map((z) => z.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim()).filter((z) => z.length > 5 && z.length <= 300).slice(0, 80);

// Alleen een echte dag telt: "om 15 uur" zonder dag kan van alles zijn.
const DAG_NL = /(?<!\p{L})(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)(?:ochtend|middag|avond)?(?!\p{L})|(?<!\p{L})(?:overmorgen|morgen(?:ochtend|middag|avond)?)(?!\p{L})|(?<!\d)\d{1,2} (?:jan|feb|mrt|maart|apr|mei|jun|jul|aug|sep|okt|nov|dec)[a-z]*|(?<![\d-])\d{1,2}[-/]\d{1,2}(?:[-/]\d{2,4})?(?![\d-])|(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/iu;
const DAG_EN = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\b|\b\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}\b/i;
const VRAAG_NL = /(?<!\p{L})(?:kun|kunt|kan|wil|wilt|zou|zouden)(?: je| jij| u| jullie)(?!\p{L})|(?<!\p{L})(?:graag (?:ontvang|hoor|zie|krijg)|vergeet niet|denk (?:je |u )?(?:er)?aan|we (?:ontvangen|horen|zien) graag|laat (?:je|u|even|ons|me|mij) .{0,20}weten)(?!\p{L})/iu;
const VRAAG_EN = /\b(?:could you|can you|would you|will you|please (?:send|let|confirm|reply|sign|return|check|review)|don't forget|remember to)\b/i;
// Voorbij, afgezegd, of een tijd waarop iemand te bereiken is: daar maak je geen afspraak van.
const NIET = /geannuleerd|afgezegd|gaat niet door|niet door(?:gaan)?(?!\p{L})|openingstijd|geopend|bereikbaar|spreekuur|afwezig|cancel+ed|opening hours|office hours|out of office|available (?:from|between)|(?<!\p{L})(?:was|waren|gisteren|yesterday|afgelopen|vorige)(?!\p{L})/iu;
const VRIJBLIJVEND = /(?<!\p{L})(?:hoe gaat het|kun je dat vinden|would you believe)(?!\p{L})/iu;

/** Een adres waar geen mens achter zit. */
export const isAutomaat = (adres) => /^(?:no-?reply|do-?not-?reply|noreply|mailer-daemon|postmaster|notifications?|nieuwsbrief|newsletter)[@+._-]/i.test(String(adres ?? ""));
const AAN_JOU = /(?<!\p{L})(?:je|jij|jou|jouw|jullie|u|uw|we|wij|ons|you|your|we|us)(?!\p{L})/iu;
const GROET = /(?<!\p{L})(?:hoe gaat het|alles goed|how are (?:you|things)|how(?:'s| is) it going)(?!\p{L})/iu;
/** Wacht iemand met deze zin op een antwoord? Met `aanJou` alleen als hij je ook aanspreekt: "Op zoek naar korting?" is reclame. */
export const isVraag = (zin, aanJou = false) => (/\?["')\s]*$/.test(zin) || VRAAG_NL.test(zin) || VRAAG_EN.test(zin)) && !GROET.test(zin) && !VRIJBLIJVEND.test(zin) && (!aanJou || AAN_JOU.test(zin));

const kaleTitel = (onderwerp) => String(onderwerp ?? "").replace(/^(?:\s*(?:re|fw|fwd|aw|antw|tr)\s*:\s*)+/i, "").replace(/\s+/g, " ").trim().slice(0, 200);
/** Een dag of tijd die in het onderwerp staat, hoort niet nog eens in de titel. */
function titelVan(onderwerp, naam, soort) {
  const t = kaleTitel(onderwerp);
  return t && !/^(?:hallo|hoi|hi|hello|vraag|question|afspraak|appointment|meeting|\(geen onderwerp\)|\(no subject\))$/i.test(t) ? t : naam ? (soort === "taak" ? `${t || "Mail"} ${naam}` : naam) : t;
}

/**
 * Hooguit één afspraak en één taak: { soort, titel, datum, start, eind, herhaal, herinnering, zin }.
 * `nu` is het moment van de mail, want "morgen" gaat over toen; `vandaag` is nu echt. Wat al voorbij is, komt niet terug.
 */
export function ideeen({ tekst, onderwerp, naam }, nu, vandaag = new Date()) {
  let afspraak = null, taak = null; const p2 = (n) => String(n).padStart(2, "0"), dag = `${vandaag.getFullYear()}-${p2(vandaag.getMonth() + 1)}-${p2(vandaag.getDate())}`;
  for (const z of zinnen(tekst)) {
    if (NIET.test(z)) continue;
    const engels = VRAAG_EN.test(z) || (DAG_EN.test(z) && !DAG_NL.test(z)) || /\b(?:the|at|on|we|you)\b/i.test(z) && !/(?<!\p{L})(?:de|het|een|om|op|je|u|we)(?!\p{L})/iu.test(z), opDag = (engels ? DAG_EN : DAG_NL).test(z), vraag = (engels ? VRAAG_EN : VRAAG_NL).test(z) && !VRIJBLIJVEND.test(z);
    if (!opDag && !vraag) continue;
    let p; try { p = (engels ? leesEngels : lees)(z, nu); } catch { continue; }
    // "Voor vrijdag 12 uur" is een uiterste moment, geen afspraak.
    const uiterlijk = /(?<!\p{L})(?:uiterlijk|vóór|voor (?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|\d)|before|by|no later than|deadline)(?!\p{L})/iu.test(z);
    if (!afspraak && opDag && p.start && !uiterlijk && p.start > vandaag.getTime() && p.start < vandaag.getTime() + 400 * 864e5) afspraak = { ...p, soort: "afspraak", herhaal: "", herinnering: null, titel: titelVan(onderwerp, naam, "afspraak"), zin: z };
    else if (!taak && (vraag || (uiterlijk && opDag))) { const d = opDag && p.datum && p.datum >= dag ? p.datum : null; if (opDag && !d) continue; taak = { soort: "taak", titel: titelVan(onderwerp, naam, "taak"), datum: d, start: null, eind: null, herhaal: "", herinnering: null, zin: z }; }
  }
  return [afspraak, taak].filter((x) => x?.titel);
}
