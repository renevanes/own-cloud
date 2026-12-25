/**
 * Welk stamgegeven hoort in welk invulveld? Kijkt naar het opschrift en de naam van het veld, in het Nederlands en Engels.
 * Alles is een voorstel; bij twijfel komt er niets. Rekent alleen, zonder scherm.
 */
import { voorletters } from "../stam/schema.js";

const plat = (s) => (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[_./\\()[\]:*]+/g, " ").replace(/\s+/g, " ").trim();
/** Volgorde telt: het eerste dat past. [wat, patroon] */
const REGELS = [
  ["", /wachtwoord|password|captcha|kenmerk|referentie|reference|handelsnaam|gebruikersnaam|user ?name|bestandsnaam|file ?name/], ["email", /e ?-?mail/], ["iban", /\biban\b|rekening ?(nummer|nr)|bank account|account number/], ["bsn", /\bbsn\b|burgerservice|sofi ?nummer|persoonsnummer|social security|citizen service/],
  ["afgifte", /(datum|date).{0,12}(afgifte|issue)|afgegeven op|issued on/], ["geldig", /geldig (tot|t m)|valid (until|to)|expir|verval ?datum/], ["geboorteplaats", /geboorte ?(plaats|stad)|(place|city|town) of birth|birth ?place/], ["geboorteland", /geboorteland|country of birth/], ["geboortedatum", /geboorte ?(datum|dag)|geboren op|^geboren|date of birth|birth ?(date|day)|\bdob\b/],
  ["document", /(document|paspoort|passport|identiteits(bewijs|kaart)|\bid( |-)?(kaart|bewijs|card)?|legitimatie(bewijs)?) ?-?(nummer|nr|number|no\b)|(nummer|nr|number|no) (van |of )?(het |the )?(document|paspoort|passport|identiteit|id\b|legitimatie)/], ["documentsoort", /soort (document|legitimatie|identiteit)|type (of )?(document|id\b)|^legitimatie(bewijs)?$/],
  ["registratienummer", /\bkvk\b|kamer van koophandel|chamber of commerce/], ["naamletters", /(naam|name).{0,8}(voorletter|initial)|(voorletter|initial)\S* (en|and|&) (achter)?(naam|name|surname)/], ["initialen", /voorletter|initia(a)?l/], ["roepnaam", /roepnaam|called name|nickname/],
  ["volledig", /volledige na(am|men)|full name|voor- en achternaam|voornaam en achternaam|first (name )?and (last|surname)/], ["voornamen", /voorna(am|men)|first name|given name|forename/], ["naam", /achternaam|familienaam|geslachtsnaam|surname|last name|family name/],
  ["nationaliteit", /nationalit/], ["geslacht", /geslacht$|\bsex\b|gender/], ["postcodeplaats", /postcode.{0,10}(plaats|stad)|(zip|postal|post ?code).{0,8}(city|town)/], ["postcode", /postcode|zip ?code|\bzip\b|postal ?code/], ["huisnummer", /^(huis ?(nummer|nr)|house (number|no))/], ["straat", /^(straat ?(naam)?|street( name)?)$/],
  ["tekendatum", /(datum|date).{0,16}(onderteken|handteken|sign|vandaag|today)|(onderteken|sign).{0,14}(datum|date)|^(datum|date)$|^dagtekening$/], ["tekenplaats", /(plaats|place).{0,16}(onderteken|handteken|sign)|(onderteken|signed).{0,12}(plaats|place|at\b)/], ["handtekening", /handtekening|signature/],
  ["adres", /adres|address|straat|street/], ["plaats", /(woon)?plaats\b|\bcity\b|\btown\b|\bstad\b|gemeente/], ["land", /\bland\b|country/], ["telefoon", /telefoon|phone|mobiel|\btel\b|\bgsm\b/], ["volledig", /^(uw |je |your |mijn )?(naam|name)( |$)|^naam$/],
];
/** Over iemand anders dan degene voor wie je invult. "?" = iemand die we niet kennen: niets voorstellen. */
const WIE = [["?", /werkgever|employer|huisarts|\barts\b|school|bedrijf|company|werknemer|contactpersoon|emergency|noodgeval|gemachtigde|verzekeraar|makelaar|verhuurder|landlord|instelling/], ["partner", /partner|echtgeno|spouse|husband|wife/], ["kind", /\bkind(eren)?\b|\bchild|minderjarige|leerling|\bpupil/], ["ouder", /\b(ouder|vader|moeder|parent|father|mother|verzorger|guardian)\b/]];
export const GEVOELIG = ["bsn", "iban", "document", "geldig", "afgifte", "documentsoort"];

/** Wat er in een veld hoort: { wat, wie } of null. `wie` = "" (degene voor wie je invult), "partner", "kind", "ouder". */
export function herken(veld) {
  for (const tekst of [plat(veld.label), plat(veld.naam), plat(uitNaam(veld.naam)).replaceAll(" ", "")]) {
    if (!tekst) continue; const r = REGELS.find(([, p]) => p.test(tekst)); if (!r) continue; if (!r[0]) return null;
    const wie = WIE.find(([, p]) => p.test(tekst))?.[0] ?? ""; return wie === "?" ? null : { wat: r[0], wie };
  }
  return null;
}

/** Een datum zoals het formulier hem wil: met streepjes, of aaneen als er maar acht vakjes zijn. */
export function datumVoor(datum, veld = {}) {
  const [j, m, d] = datum.split("-"), t = plat(veld.label); if (veld.max === 8) return d + m + j; if (veld.max === 6) return d + m + j.slice(2);
  if (/mm ?-? ?dd ?-? ?(yyyy|jjjj)/.test(t)) return `${m}-${d}-${j}`; if (/(yyyy|jjjj) ?-? ?mm/.test(t)) return `${j}-${m}-${d}`; return `${d}-${m}-${j}`;
}
/** Alles wat van iemand bekend is, met wat eruit volgt. `doc` = het document om te gebruiken, `vandaag` = jjjj-mm-dd. */
export function waarden(p, doc, vandaag) {
  const v = p?.velden ?? {}, d = doc?.velden ?? {}, m = /^(.*?)\s+(\d+\s*[-/]?\s*[a-z0-9]{0,4}(?:[ -]\S+)?)$/i.exec(v.adres ?? "");
  const rang = { voornamen: v.voornamen || v.roepnaam, roepnaam: v.roepnaam || (v.voornamen ?? "").split(" ")[0], naam: v.naam, initialen: voorletters(v), volledig: [v.voornamen || v.roepnaam, v.naam].filter(Boolean).join(" "), naamletters: [voorletters(v), v.naam].filter(Boolean).join(" "),
    geboortedatum: v.geboortedatum, geboorteplaats: v.geboorteplaats, nationaliteit: v.nationaliteit, geslacht: v.geslacht, bsn: v.bsn, iban: v.iban, adres: v.adres, straat: m?.[1] ?? v.adres, huisnummer: m?.[2], postcode: v.postcode, plaats: v.plaats, postcodeplaats: [v.postcode, v.plaats].filter(Boolean).join("  "), land: v.land,
    telefoon: v.telefoon, email: v.email, document: d.document, geldig: d.geldig, afgifte: d.afgifte, documentsoort: d.documentsoort, tekendatum: vandaag, tekenplaats: v.plaats };
  return Object.fromEntries(Object.entries(rang).filter(([, w]) => w));
}
const DATUMS = ["geboortedatum", "geldig", "afgifte", "tekendatum"], GESLACHT = { M: /^(m|man|male|mannelijk|dhr|heer|de heer|mr)$/, V: /^(v|f|vrouw|female|vrouwelijk|mevr|mevrouw|mw|mrs|ms)$/, X: /^(x|anders|other|onzijdig|neutraal)$/ };
/** De waarde voor een veld, passend gemaakt (datum, lengte, keuze uit een lijst), of "" als hij niet past. */
export function passend(veld, wat, waarde) {
  if (!waarde) return ""; let w = DATUMS.includes(wat) ? datumVoor(waarde, veld) : waarde;
  if (veld.soort === "keuze" || veld.soort === "radio") { const f = wat === "geslacht" ? GESLACHT[waarde] : null, o = veld.opties.find((x) => [x.naam, x.waarde].some((t) => { const s = plat(t); return f ? f.test(s) : s === plat(w); })); return o?.waarde ?? ""; }
  if (veld.soort !== "tekst") return "";
  if (wat === "documentsoort") w = { paspoort: "Paspoort", identiteitskaart: "Identiteitskaart", rijbewijs: "Rijbewijs", verblijfsdocument: "Verblijfsdocument" }[waarde] ?? "";
  if (veld.max && w.length > veld.max && ["iban", "postcode", "telefoon"].includes(wat)) w = w.replace(/[\s-]/g, "");
  return veld.max && w.length > veld.max ? "" : w;
}
/**
 * Voorstellen voor alle velden: Map van veld-id naar { waarde, wat, gevoelig }. `mensen` = { "": waarden, partner: waarden, … }:
 * alleen wie er echt één keer is, staat erin.
 */
export function voorstellen(velden, mensen) {
  const uit = new Map();
  for (const v of velden) { if (v.vast || v.waarde) continue; const h = herken(v); if (!h || !mensen[h.wie]) continue; const w = passend(v, h.wat, mensen[h.wie][h.wat]); if (w) uit.set(v.id, { waarde: w, wat: h.wat, gevoelig: GEVOELIG.includes(h.wat) }); }
  return uit;
}

// ───────── Velden uit een pdf ─────────

/**
 * Het opschrift bij een veld uit de tekst op de bladzijde: op dezelfde regel ervoor (bij een vakje erachter), anders erboven.
 * teksten en vak = { x0, y0, x1, y1 } in dezelfde maat, y naar beneden.
 */
export function opschrift(vak, teksten, vakje = false) {
  const h = vak.y1 - vak.y0, midden = (vak.y0 + vak.y1) / 2, regel = teksten.filter((t) => t.y0 - 2 < midden && t.y1 + 2 > midden);
  const rij = (l) => { l.sort((a, b) => a.x0 - b.x0); return l.map((t) => t.tekst).join(" ").replace(/\s+/g, " ").trim(); };
  const aaneen = (l, naast, richting) => { const uit = []; let rand = naast; for (const t of l) { const gat = richting < 0 ? rand - t.x1 : t.x0 - rand; if (gat > (uit.length ? 9 : 160) || gat < -4) break; uit.push(t); rand = richting < 0 ? t.x0 : t.x1; } return rij(uit); };
  const links = () => aaneen(regel.filter((t) => t.x1 <= vak.x0 + 4).sort((a, b) => b.x1 - a.x1), vak.x0, -1), rechts = () => aaneen(regel.filter((t) => t.x0 >= vak.x1 - 4).sort((a, b) => a.x0 - b.x0), vak.x1, 1);
  const boven = () => { const l = teksten.filter((t) => t.y1 <= vak.y0 + 3 && vak.y0 - t.y1 < Math.max(14, h) && t.x0 < vak.x1 && t.x1 > vak.x0 - 4); const y = Math.max(...l.map((t) => t.y1)); return rij(l.filter((t) => y - t.y1 < 3 && t.x0 < vak.x1)); };
  return ((vakje ? rechts() || links() : links() || boven()) || "").slice(0, 120);
}
/** Een veldnaam uit een pdf ("form1[0].#subform[0].txtNaam[0]") als leesbaar opschrift. */
export const uitNaam = (n) => (n ?? "").split(".").pop().replace(/\[\d+\]/g, "").replace(/^(txt|fld|field|veld|tekst|text|chk|rb|cb)[_ ]*(?=\D)/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
