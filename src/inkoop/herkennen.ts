/**
 * Factuurgegevens uit tekst lezen: is dit een factuur, van wie, welk nummer, welke datum en welk bedrag?
 *
 * De regels komen uit de Facturen van René Tools, waar ze op echte facturen zijn bijgeslepen. Zuiver: geen database, geen netwerk. De tekst
 * komt van buiten, dus alles gaat per regel, met een vaste bovengrens voor de lengte.
 */
import { XMLParser } from "fast-xml-parser";
import { btwGoed, ibanGoed } from "../facturen/rekenen.js";

// taal: niet vertalen
export const VELDEN = ["nummer", "datum", "vervalt", "incl", "btw"] as const;
export type Veld = typeof VELDEN[number];
/** Bedragen in centen, dagen als jjjj-mm-dd. `hoe` zegt per veld welke regel het vond. */
export interface Gelezen { nummer?: string; datum?: string; vervalt?: string; incl?: number; btw?: number; valuta: string; ibans: string[]; btwNummers: string[]; kvks: string[]; naam: string; domein: string; hoe: Partial<Record<Veld, string>> }
/** Wat we van één leverancier leerden: de woorden vóór een waarde, en welke bijlagen wel of geen factuur zijn. */
export interface Leer { labels?: Partial<Record<Veld, string[]>>; wel?: Vorm[]; geen?: Vorm[] }
export interface Vorm { b: string; o: string }

const MAX_REGELS = 1500, MAX_REGEL = 300, MAX_LABELS = 4, MAX_VORMEN = 30;
const schoon = (tekst: string) => tekst.replace(/[\u00a0\t\r]/g, " ").split("\n").slice(0, MAX_REGELS).map((r) => r.slice(0, MAX_REGEL).trim()).filter(Boolean);

// ───────── Waarden ─────────

const MAANDEN: Record<string, number> = { jan: 1, feb: 2, mrt: 3, maa: 3, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dec: 12 };
export const DATUM = "\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[-/. ](?:\\d{1,2}|(?:jan|feb|mrt|maa|mar|apr|mei|may|jun|jul|aug|sep|okt|oct|nov|dec)[a-z]{0,7})\\.?[-/. ](?:\\d{4}|\\d{2})(?!\\d)";
/** "5-10-2026", "05/10/26", "5 oktober 2026" en "2026-10-05" worden "2026-10-05"; anders null. */
export function leesDatum(s: string): string | null {
  const v = s.trim().toLowerCase(), iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v), m = iso ? null : /^(\d{1,2})[-/. ]([a-z]{3,10}|\d{1,2})\.?[-/. ](\d{4}|\d{2})$/.exec(v);
  if (!iso && !m) return null;
  const [j, mnd, d] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [Number(m![3]) + (m![3].length === 2 ? 2000 : 0), /\d/.test(m![2]) ? Number(m![2]) : MAANDEN[m![2].slice(0, 3)] ?? 0, Number(m![1])];
  const x = new Date(Date.UTC(j, mnd - 1, d));
  return j >= 2000 && j <= 2100 && x.getUTCMonth() === mnd - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : null;
}
export const BEDRAG = "-?\\d{1,3}(?:[. ]\\d{3}){1,3},\\d{2}(?![\\d.,]\\d|\\d)|-?\\d{1,3}(?:,\\d{3}){1,3}\\.\\d{2}(?![\\d.,]\\d|\\d)|-?\\d{1,9}[.,]\\d{2}(?![\\d.,]\\d|\\d)";
/** "1.234,56", "1,234.56" en "12.50" naar centen; anders null. */
export function leesBedrag(s: string): number | null {
  const m = /^(-?)([\d., ]{1,20})[.,](\d{2})$/.exec(s.trim()); if (!m) return null;
  const n = Number(m[2].replace(/[., ]/g, "")) * 100 + Number(m[3]);
  return Number.isSafeInteger(n) && n < 1e11 ? (m[1] ? -n : n) : null;
}
/** Met minstens vier cijfers, en geen datum of rekeningnummer. */
export function nummerGoed(n: string): boolean {
  if (n.length < 4 || n.length > 30 || n.replace(/\D/g, "").length < 4 || /\.(pdf|xml)$/i.test(n)) return false;
  return !leesDatum(n) && !/^(19|20)\d{2}[-_.](0[1-9]|1[0-2])$/.test(n) && !/^(NL)?\d{2}[A-Z]{4}\d{10}$/i.test(n);
}
const nummerNetjes = (s: string) => { let e = s.length; while (e && "./-".includes(s[e - 1])) e--; return s.slice(0, e); };

// ───────── Namen van velden ─────────

const L: Record<Veld | "anders", string> = {
  nummer: "factuur[ -]?nummer|factuur[ -]?nr\\.?|fact\\.? ?nr\\.?|nummer factuur|nota[ -]?nummer|nota[ -]?nr\\.?|invoice (?:number|no\\.?|nr\\.?|id)|invoice ?#|invoice-?nr\\.?|rechnungs?[ -]?(?:nummer|nr\\.?)|documentnummer|creditnota ?nummer|creditfactuur ?nummer|factuur ?id|factuurreferentie|bonnummer|receipt (?:number|no\\.?)",
  datum: "factuur ?datum|notadatum|documentdatum|datum factuur|invoice date|rechnungsdatum|date of issue|datum|date",
  vervalt: "uiterste betaaldatum|uiterlijk betalen(?: op| voor)?|te betalen (?:voor|vóór|uiterlijk)|vervaldatum|betaaldatum|due date|payment due|fällig am",
  incl: "totaal te betalen|totaal te voldoen|te betalen(?: bedrag)?|totaalbedrag|totaal incl\\.?(?: btw)?|totaal inclusief(?: btw)?|factuurbedrag|amount due|total due|balance due|total amount|gesamtbetrag|totaal|total",
  btw: "totaal btw|btw[- ]?bedrag|bedrag btw|btw|vat|omzetbelasting|mwst",
  anders: "leverdatum|besteldatum|orderdatum|subtotaal|totaal excl\\.?(?: btw)?|klant ?nummer|klantnr\\.?|klant ?id|debiteur(?:en)? ?nummer|debiteurnr\\.?|relatie ?nummer|relatienr\\.?|contract ?nummer|order ?nummer|ordernr\\.?|bestel ?nummer|referentie|uw referentie|periode|betalingskenmerk|btw[- ]?nummer|kvk[- ]?nummer|iban|pagina",
};
const NAMEN: (Veld | "anders")[] = ["anders", "vervalt", "nummer", "datum", "incl", "btw"];
const KOLOMMEN = new RegExp(`(?<!\\p{L})(?:${NAMEN.map((v) => `(${L[v]})`).join("|")})(?!\\p{L})`, "giu"), ALLEEN = new RegExp(`^(?:${NAMEN.map((v) => `(${L[v]})`).join("|")})[ :#.]{0,3}$`, "iu");
const soortVan = (m: RegExpExecArray | RegExpMatchArray) => NAMEN[m.slice(1).findIndex(Boolean)];
const WAARDE = new RegExp(`(?:${DATUM})|(?:€ ?|eur ?)?(?:${BEDRAG})|[A-Z0-9][A-Z0-9./-]{0,30}`, "gi");

function zet(m: Gelezen, veld: Veld, ruw: string, hoe: string): boolean {
  let v: string | number | null = null; const s = ruw.trim();
  if (veld === "nummer") { const n = nummerNetjes(s); v = nummerGoed(n) ? n : null; }
  else if (veld === "datum" || veld === "vervalt") v = leesDatum(s);
  else v = leesBedrag(s.replace(/^(?:€|eur)\s?/i, ""));
  if (v === null) return false;
  Object.assign(m, { [veld]: v }); m.hoe[veld] = hoe; return true;
}
/** Een kopregel met de waarden eronder, of een blok namen met daarna even veel regels met waarden (zo komen twee kolommen uit een pdf). */
function tabellen(r: string[], m: Gelezen) {
  const vul = (soorten: (Veld | "anders")[], waarden: string[], hoe: string) => { if (soorten.length === waarden.length) soorten.forEach((s, i) => { if (s !== "anders" && m[s] === undefined) zet(m, s, waarden[i], hoe); }); };
  for (let i = 0; i < r.length - 1; i++) {
    const kop = [...r[i].matchAll(KOLOMMEN)], eind = kop.length ? kop.at(-1)!.index + kop.at(-1)![0].length : 0;
    if (kop.length > 1 && !/\d/.test(r[i].slice(eind))) { vul(kop.map(soortVan), r[i + 1].match(WAARDE) ?? [], "tabel"); continue; }
    const namen: (Veld | "anders")[] = [];
    for (let j = i; j < r.length; j++) { const x = ALLEEN.exec(r[j]); if (!x) break; namen.push(soortVan(x)); }
    if (namen.length > 1) { const w = r.slice(i + namen.length, i + 2 * namen.length); if (w.every((x) => x.length < 40 && /\d/.test(x))) vul(namen, w, "blok"); i += namen.length - 1; }
  }
}
const labelZoeker = (label: string) => new RegExp(`(?<!\\p{L})(?:${label})(?!\\p{L})`, "giu");
const VOOR = /^(?:[ :#.=€]|-(?!\d)){0,8}(?:eur(?:o)? ?)?/i;
const VORM: Record<Veld, RegExp> = { nummer: /^[A-Z0-9][A-Z0-9./-]{2,30}(?: \d{2,10}$)?/i, datum: new RegExp(`^(?:${DATUM})`, "i"), vervalt: new RegExp(`^(?:${DATUM})`, "i"), incl: new RegExp(`^(?:${BEDRAG})`), btw: new RegExp(`^(?:${BEDRAG})`) };
/** De waarde direct achter een label, of vooraan de volgende regel als het label alleen staat. `los`: bij een bedrag mag er nog een paar woorden tussen staan. */
function achter(r: string[], label: RegExp, veld: Veld, los = false): string[] {
  const uit: string[] = [];
  for (let i = 0; i < r.length; i++) for (const x of r[i].matchAll(label)) {
    const rest = r[i].slice(x.index + x[0].length).replace(VOOR, ""), w = VORM[veld].exec(rest)?.[0] ?? (los ? new RegExp(`(?:${BEDRAG})`).exec(rest.slice(0, 60))?.[0] : undefined);
    if (w) uit.push(w); else if (rest.replace(/[^\p{L}\d]/gu, "").length < 4 && (x.index === 0 || los) && r[i + 1]) { const v = VORM[veld].exec(r[i + 1].replace(VOOR, "")); if (v) uit.push(v[0]); }
  }
  return uit;
}
const NUMMER = labelZoeker(L.nummer), FACTUUR_NR = /(?<!\p{L})(?:factuur|invoice|nota|rechnung|bon)[ :#.]{1,4}([A-Z]{0,4}[-/]?\d[A-Z0-9/-]{3,29})(?![A-Z0-9])/giu;
const DATUM_STERK = labelZoeker(L.datum.replace("|datum|date", "")), DATUM_ZWAK = /(?<!\p{L})(?<!(?:due|payment|verval|uiterste|betaal|betalings|lever|geboorte|order|bestel) ?)(?:datum|date)(?!\p{L})/giu, VERVALT = labelZoeker(L.vervalt);
const TOTAAL = [labelZoeker(L.incl.replace("|totaal|total", "")), /(?<!\p{L}|sub[- ]?)(?:totaal|total)(?!\p{L})(?! ?(?:excl|exclusief|btw|vat|ex\b))/giu, /(?<!\p{L})bedrag(?!\p{L})/giu];
const BTW_BEDRAG = /(?<!\p{L})(?<!(?:excl|incl|exclusief|inclusief)\.? )(?:btw|vat|omzetbelasting|mwst)(?![\p{L}-])(?!-?(?: ?nummer|nr|id))(?: ?\d{1,2}(?:[.,]\d)? ?%)?/giu;

/** Alles wat we uit de tekst kunnen halen. Wat je bij deze leverancier verbeterde (`leer`), gaat voor. */
export function herken(tekst: string, leer: Leer = {}, eigen: Set<string> = new Set()): Gelezen {
  const r = schoon(tekst), m: Gelezen = { valuta: "EUR", ibans: [], btwNummers: [], kvks: [], naam: "", domein: "", hoe: {} };
  const eerste = (veld: Veld, waarden: string[], hoe: string) => { for (const w of waarden) if (m[veld] === undefined) zet(m, veld, w, hoe); };
  for (const veld of VELDEN) for (const l of leer.labels?.[veld] ?? []) {
    const w = labelGoed(l) ? achter(r, labelZoeker(letterlijk(l)), veld) : [];
    eerste(veld, veld === "incl" ? w.reverse() : w, "geleerd");
  }
  tabellen(r, m);
  eerste("nummer", achter(r, NUMMER, "nummer"), "label");
  eerste("nummer", r.flatMap((x) => [...x.matchAll(FACTUUR_NR)].map((y) => y[1])), "factuur");
  eerste("datum", achter(r, DATUM_STERK, "datum"), "sterk"); eerste("datum", achter(r, DATUM_ZWAK, "datum"), "datum");
  eerste("vervalt", achter(r, VERVALT, "vervalt"), "label");
  // Het laatste bedrag bij zo'n woord is meestal het eindbedrag.
  TOTAAL.forEach((p, i) => eerste("incl", achter(r, p, "incl", true).reverse(), ["te-betalen", "totaal", "bedrag"][i]));
  eerste("btw", achter(r, BTW_BEDRAG, "btw"), "btw");
  if (m.btw !== undefined && m.incl !== undefined && Math.abs(m.btw) >= Math.abs(m.incl)) { delete m.btw; delete m.hoe.btw; }
  if (m.datum && m.vervalt && m.vervalt < m.datum) { delete m.vervalt; delete m.hoe.vervalt; }
  if (!r.some((x) => /€|\beur\b|\beuro\b/i.test(x))) m.valuta = r.some((x) => /\bUSD\b|US\$|\$ ?\d/.test(x)) ? "USD" : r.some((x) => /\bGBP\b|£ ?\d/.test(x)) ? "GBP" : "EUR";
  return { ...m, ...afzenderIn(r, eigen) };
}

// ───────── Wie stuurde hem ─────────

const kaal = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const BIJ_KLANT = /(?:(?:uw|jouw|je|your) (?:btw|kvk|vat|iban|rekening|account|klant|coc|bedrijf|gegevens)|klantgegevens|klantnummer|klant|afnemer|customer|client|debiteur|bill(?:ed)? to|invoice to|factuuradres)(?!\p{L})/iu;
const INCASSO = /(?:afgeschreven|afschrijven|incasso|incasseren|machtiging|van (?:uw |je )?rekening|direct debit|debited)(?!\p{L})/iu;
const BTW_NR = /(?<![A-Z0-9])(?:NL[ .]?(?:\d[ .]?){9}B[ .]?\d[ .]?\d|BE[ .]?[01](?:[ .]?\d){9}|DE[ .]?\d(?:[ .]?\d){8}|(?:ATU|FR|IE|LU|DK|ES|IT|PL|SE|PT|FI)[ .]?[0-9A-Z](?:[ .]?[0-9A-Z]){7,11})(?![A-Z0-9])/gi;
const KVK = /(?<!\p{L})(?:kvk|k\.v\.k\.?|kamer van koophandel|chamber of commerce|coc|handelsregister)(?!\p{L})[^\d]{0,25}((?:\d ?){7}\d)(?!\d)/giu;
const IBAN = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}(?![A-Z0-9])/gi, IBAN_LENGTE: Record<string, number> = { NL: 18, BE: 16, DE: 22, FR: 27, LU: 20, GB: 22, IE: 22, ES: 24, AT: 20, DK: 18, SE: 24, IT: 27, PT: 25, PL: 28, FI: 18, CH: 21, NO: 15 };
const VORMEN = /(?<![\p{L}.])(?:B\. ?V\.?|BV|N\. ?V\.?|NV|V\. ?O\. ?F\.?|VOF|C\. ?V\.?|GmbH|Ltd\.?|LLC|Inc\.?|BVBA|S\. ?A\.?|AG)(?!\p{L})/gu;
const KLANTBLOK = /(?<!\p{L})(?:klantgegevens|klantadres|klantnaam|klant ?:|t\. ?a\. ?v\.?|factuuradres|afleveradres|leveradres|uw gegevens|gefactureerd aan|bill(?:ed)? to|ship to|aan ?:)/iu;
const GEEN_NAAM = /(?<!\p{L})(?:factuur|facturen|invoice|totaal|subtotaal|btw|vat|kvk|iban|bic|datum|bedrag|klant|pagina|page|adres|telefoon|tel|e-?mail|website|betaal\p{L}*|rekening\p{L}*|vervaldatum|omschrijving|aantal|prijs|periode|referentie|kenmerk|ordernummer|postbus)(?!\p{L})/iu;
const WEB = /(?<![a-z0-9@._-])(?:https?:\/\/)?www\.([a-z0-9.-]{3,80})(?![a-z0-9-])|(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}@([a-z0-9.-]{3,80})(?![a-z0-9-])/gi;

/** "Bouwmarkt Jansen B.V." heet gewoon Bouwmarkt Jansen. */
export const zonderVorm = (s: string) => s.replace(/[ ,]+(?:B\. ?V\.?|BV|N\. ?V\.?|NV|V\. ?O\. ?F\.?|VOF|Ltd\.?|GmbH|LLC|Inc\.?)$/u, "").trim();
/** Kortere stukken van een te lang gevonden rekeningnummer ("NL91ABNA0417164300 BIC") tellen op hun eigen lengte. */
export function ibansIn(regel: string): string[] {
  return [...regel.matchAll(IBAN)].map((x) => { const k = kaal(x[0]), n = IBAN_LENGTE[k.slice(0, 2)]; return n ? k.slice(0, n) : ""; }).filter((x) => x.length > 14 && ibanGoed(x));
}
function nummersIn(regel: string) {
  const voor = (i: number) => regel.slice(Math.max(0, i - 60), i), goed = (p: RegExp, neem: (m: RegExpMatchArray) => string) => [...regel.matchAll(p)].filter((x) => !BIJ_KLANT.test(voor(x.index!))).map(neem);
  return { ibans: BIJ_KLANT.test(regel) || INCASSO.test(regel) ? [] : ibansIn(regel), btwNummers: goed(BTW_NR, (x) => kaal(x[0])).filter((x) => btwGoed(x) && !ibanGoed(x) && x.replace(/\D/g, "").length > 5), kvks: goed(KVK, (x) => kaal(x[1])).filter((x) => x.length === 8) };
}
export const domeinVan = (host: string) => { const d = host.toLowerCase().replace(/\.+$/, "").split("."); return d.length < 2 || d.at(-1)!.length < 2 || d.some((x) => !x) ? "" : d.slice(/^(co|com|org|net|gov|ac)$/.test(d.at(-2)!) && d.length > 2 ? -3 : -2).join("."); };
/** Mailadressen waar iedereen er een kan hebben, en diensten die namens anderen factureren: zo'n domein zegt niet wie de leverancier is. */
export const GEDEELD = new Set("gmail.com googlemail.com outlook.com hotmail.com live.com live.nl msn.com hotmail.nl outlook.nl icloud.com me.com mac.com yahoo.com ziggo.nl kpnmail.nl planet.nl hetnet.nl xs4all.nl home.nl upcmail.nl telfort.nl proton.me protonmail.com gmx.net gmx.de web.de moneybird.com moneybird.nl e-boekhouden.nl exactonline.nl exact.com jortt.nl rompslomp.nl teamleader.eu stripe.com paypal.com paypal.nl mollie.com snelstart.nl informer.eu yuki.nl twinfield.com visma.com xero.com quickbooks.com intuit.com paddle.com fastspring.com wefact.nl wefact.email sendgrid.net mailgun.org amazonses.com".split(" "));

function afzenderIn(r: string[], eigen: Set<string>): Pick<Gelezen, "ibans" | "btwNummers" | "kvks" | "naam" | "domein"> {
  const uit = { ibans: [] as string[], btwNummers: [] as string[], kvks: [] as string[] }, dicht: boolean[] = [], klant = new Set<number>(), domeinen = new Map<string, number>();
  r.forEach((regel, i) => {
    if (KLANTBLOK.test(regel)) for (let j = i; j < i + 3; j++) klant.add(j);
    for (const x of regel.matchAll(WEB)) { const d = domeinVan(x[1] ?? x[2]); if (d && !GEDEELD.has(d) && !eigen.has(d)) domeinen.set(d, (domeinen.get(d) ?? 0) + 1); }
    if (!/\d{2}[ .]?\d{2}[ .]?\d/.test(regel)) return;
    const n = nummersIn(regel);
    for (const k of ["ibans", "btwNummers", "kvks"] as const) for (const x of n[k]) if (!eigen.has(x)) { dicht[i] = true; if (!uit[k].includes(x) && uit[k].length < 5) uit[k].push(x); }
  });
  // De naam met een rechtsvorm die het dichtst bij zo'n nummer staat; anders de eerste buiten het blok van de klant.
  let naam = "", beste = 0;
  r.forEach((regel, i) => { if (!klant.has(i)) for (const x of regel.matchAll(VORMEN)) {
    const v = naamNetjes(regel.slice(0, x.index + x[0].length).split(/[|•·;:,/–]| - /).at(-1)!.split(" ").filter(Boolean).slice(-7).join(" ")), af = [0, 1, 2, 3].find((n) => dicht[i - n] || dicht[i + n]) ?? 4, punt = 5 - af;
    if (v && v !== x[0] && !eigen.has(v.toLowerCase()) && punt > beste) { beste = punt; naam = v; }
  } });
  return { ...uit, naam, domein: [...domeinen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "" };
}
const ALGEMEEN = /^(?:no[- ]?reply|do[- ]?not[- ]?reply|facturen|factuur|facturatie|facturering|invoices?|billing|administratie|debiteuren|accounts?|accounting|info|support|klantenservice|customer service|service|notifications?|mailer|team|nieuwsbrief|newsletter|e?-?mail|online|uw factuur|je factuur|your invoice|receipts?)$/i;
const naamNetjes = (s: string) => { const v = s.replace(/^[^\p{L}\d]+/u, "").trim().slice(0, 60); return v.length < 2 || !/\p{L}/u.test(v) || v.includes("@") || GEEN_NAAM.test(v) || ALGEMEEN.test(v) || /^(?:B\. ?V\.?|N\. ?V\.?|BV|NV|VOF)$/i.test(v) || v.replace(/\D/g, "").length * 2 > v.length ? "" : v; };
/** De naam van de afzender zonder "via Moneybird" en "- Facturen"; leeg als er alleen "noreply" of "Facturen" staat. */
export function afzenderNaam(s: string): string {
  let v = s.slice(0, 200).replace(/\s+/g, " ").replace(/["']/g, "").trim();
  for (const w of [" via "]) { const i = v.toLowerCase().indexOf(w); if (i > 0) v = v.slice(0, i); }
  const delen = v.split(/ [-|–] |: /), over = delen.filter((x) => !ALGEMEEN.test(x.trim())); v = (over[0] ?? "").trim();
  const woorden = v.split(" "); while (woorden.length > 1 && ALGEMEEN.test(woorden.at(-1)!)) woorden.pop();
  v = woorden.join(" "); return ALGEMEEN.test(v) || v.includes("@") || !/\p{L}/u.test(v) ? "" : v.slice(0, 60);
}

// ───────── Is het een factuur? ─────────

const los = (w: string) => new RegExp(`(?<!\\p{L})(?:${w})(?!\\p{L})`, "iu");
const WOORD = los("factuur|facturen|invoice|nota|creditnota|creditfactuur|rekening|afrekening|jaarafrekening|eindafrekening|betalingsherinnering|herinnering|aanmaning|bill|rechnung|faktura|factura|facture|receipt|kwitantie|kassabon"), WOORD_NAAM = /factuur|invoice|nota|rekening|herinnering|aanmaning|rechnung|faktura|factura|facture|receipt|kwitantie|kassabon|fact[_ .-]?\d/i;
const TE_BETALEN = los("te betalen|totaal te voldoen|amount due|total due|balance due|zu zahlen|totaal incl|totaalbedrag|factuurbedrag");
/** Alleen geteld in de naam, de kop en het onderwerp: onderaan een echte factuur staat vaak "algemene voorwaarden". */
const NIET = [
  "algemene voorwaarden|leveringsvoorwaarden|gebruiksvoorwaarden|voorwaarden|terms and conditions|terms of service|agb", "privacyverklaring|privacybeleid|privacy statement|privacy policy|cookieverklaring|datenschutz", "offerte|quotation|quote|angebot|prijsopgave",
  "orderbevestiging|bestelbevestiging|opdrachtbevestiging|order confirmation|reserveringsbevestiging|boekingsbevestiging|bevestiging van je bestelling|bevestiging van uw bestelling|auftragsbestätigung",
  "verzendbevestiging|pakbon|packing slip|leverbon|afleverbon|lieferschein|verzendlabel|retourlabel|shipping label", "nieuwsbrief|newsletter|brochure|folder|magazine|catalogus|catalogue|actie|aanbieding|promotie", "handleiding|manual|gebruiksaanwijzing|instructies|installatiegids|quick start",
  "overeenkomst|contract|polisblad|polisvoorwaarden|verzekeringsbewijs|aanvraagformulier|machtiging|herroepingsformulier|retourformulier|garantiebewijs|garantiecertificaat", "tarievenoverzicht|tarievenkaart|prijslijst|price list|tarieven", "jaaropgaaf|jaaropgave|rekeningafschrift|statement of account", "e-ticket|ticket|boarding pass|instapkaart|toegangsbewijs|voucher|cadeaubon|tegoedbon",
].map(los);
/** De vorm van een naam: cijfers als #, zonder .pdf en Re:. Zo past "Nieuwsbrief 12" ook op "Nieuwsbrief 13". */
export const patroon = (s: string) => s.slice(0, 200).toLowerCase().replace(/\.(pdf|xml|jpe?g|png)$/, "").replace(/\d+/g, "#").replace(/[\s_]+/g, " ").trim().replace(/^(?:re|fw|fwd|tr|aw|wg) ?: ?/, "").slice(0, 60);
const leerbaar = (p: string) => p.replace(/[^\p{L} ]/gu, " ").split(" ").filter((w) => !/^(documents?|doc|scan|bijlage|attachment|file|bestand|pdf|img|image|print|nr|no)$/.test(w)).join("").length >= 3;
const treffer = (l: Vorm[] | undefined, b: string, o: string) => Math.max(0, ...(l ?? []).map((x) => { const nb = !!b && b === x.b, no = !!o && o === x.o; return nb && no ? 2 : nb || (no && !x.b) ? 1 : 0; }));

export function beoordeel(tekst: string, g: Gelezen, bijlage: string, onderwerp: string, leer: Leer = {}): { factuur: boolean; score: number } {
  const heeft = tekst.replace(/\s/g, "").length >= 40, b = patroon(bijlage), o = patroon(onderwerp), wel = treffer(leer.wel, b, o), geen = treffer(leer.geen, b, o), kop = heeft ? schoon(tekst).slice(0, 3).join("\n").slice(0, 200) : "";
  const inTekst = heeft && WOORD.test(tekst), inNaam = WOORD_NAAM.test(bijlage), naam = bijlage.replace(/_/g, " ");
  let score = (inTekst ? 3 : 0) + (inNaam ? 2 : WOORD.test(onderwerp) ? 1 : 0) + (g.nummer ? 2 : 0) + (g.incl !== undefined ? 2 : 0) + (g.btw !== undefined ? 1 : 0) + (g.vervalt ? 1 : 0) + (heeft && TE_BETALEN.test(tekst) ? 1 : 0) - (geen > wel || (geen && !wel) ? 3 + geen * 2 : 0);
  const min = !inNaam && NIET.some((p) => p.test(naam)) ? 6 : kop && !WOORD.test(kop) && NIET.some((p) => p.test(kop)) ? 5 : !WOORD.test(onderwerp) && NIET.some((p) => p.test(onderwerp)) ? 2 : 0;
  score -= min;
  if (wel > geen) return { factuur: true, score };
  if (!heeft) return { factuur: geen <= wel && min < 5, score };
  // Een duidelijke factuur wijzen we alleen af als je precies deze bijlage met dit onderwerp eerder afwees.
  return { factuur: (inTekst && !!g.nummer && g.incl !== undefined && geen < 2 && !min) || score >= 3, score };
}

// ───────── Leren ─────────

const letterlijk = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const labelGoed = (l: string) => /^\p{L}[\p{L} .]{1,28}[\p{L}.]$/u.test(l) && l.split(" ").length <= 3;
/** Hoort dit woord al vast bij een ander veld, dan leren we het niet: "totaal" bij de btw zou het verkeerde veld vullen. */
const botst = (veld: Veld, l: string) => !new RegExp(`^(?:${L[veld]})$`, "iu").test(l) && NAMEN.some((n) => n !== veld && new RegExp(`^(?:${L[n]})$`, "iu").test(l));
/** Het woord vlak vóór een waarde die jij invulde, of de regel erboven. Leeg als hij niet in de tekst staat. */
export function labelVan(tekst: string, veld: Veld, waarde: string | number): string {
  const r = schoon(tekst), p = veld === "nummer" ? new RegExp(`(?<![A-Z0-9])${letterlijk(String(waarde).trim())}(?![A-Z0-9])`, "gi") : new RegExp(veld === "datum" || veld === "vervalt" ? DATUM : BEDRAG, "gi");
  const zelfde = (s: string) => veld === "nummer" || (veld === "datum" || veld === "vervalt" ? leesDatum(s) : leesBedrag(s)) === waarde;
  for (let i = 0; i < r.length; i++) for (const x of r[i].matchAll(p)) if (zelfde(x[0])) {
    const voor = r[i].slice(Math.max(0, x.index - 80), x.index).replace(/[ :#€=-]+$/, "").replace(/ ?(?:eur|euro)$/i, "").replace(/[ :#€=-]+$/, ""), bron = voor || (x.index < 4 ? (r[i - 1] ?? "").replace(/[ :#]+$/, "") : "");
    const woorden = bron.toLowerCase().split(" "), stuk: string[] = [];
    if (voor) { while (woorden.length && stuk.length < 3 && /^\p{L}+\.?$/u.test(woorden.at(-1)!)) stuk.unshift(woorden.pop()!); } else stuk.push(...woorden);
    const l = stuk.join(" "); if (labelGoed(l) && !botst(veld, l)) return l;
  }
  return "";
}
export function leerLabel(leer: Leer, veld: Veld, label: string): Leer {
  return label ? { ...leer, labels: { ...leer.labels, [veld]: [label, ...(leer.labels?.[veld] ?? []).filter((x) => x !== label)].slice(0, MAX_LABELS) } } : leer;
}
export function leerSoort(leer: Leer, factuur: boolean, bijlage: string, onderwerp: string): Leer {
  let b = patroon(bijlage), o = patroon(onderwerp); if (!leerbaar(b)) b = ""; if (!leerbaar(o)) o = ""; if (!b && !o) return leer;
  const [bij, uit] = factuur ? ["wel", "geen"] as const : ["geen", "wel"] as const, zelfde = (x: Vorm) => (b ? x.b === b : !x.b && x.o === o);
  return { ...leer, [uit]: (leer[uit] ?? []).filter((x) => !zelfde(x)), [bij]: [{ b, o }, ...(leer[bij] ?? []).filter((x) => x.b !== b || x.o !== o)].slice(0, MAX_VORMEN) };
}

// ───────── E-factuur ─────────

const lees = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, processEntities: false, isArray: (n) => ["TaxTotal", "PaymentMeans", "PartyTaxScheme", "PartyIdentification", "PartyLegalEntity"].includes(n) });
const ont = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, x: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[x]!);
const tekstVan = (x: unknown): string => ont(String(x && typeof x === "object" ? (x as Record<string, unknown>)["#text"] ?? "" : x ?? "").trim()).slice(0, 200);
/** Leest een UBL-factuur of -creditfactuur (ook NLCIUS en Peppol). Geen factuur of niet te lezen: null. */
export function leesUbl(xml: string): Gelezen | null {
  if (xml.length > 20_000_000 || /<!DOCTYPE/i.test(xml.slice(0, 5000))) return null;
  let d: any; try { d = lees.parse(xml); } catch { return null; }
  const credit = !!d?.CreditNote, f = d?.Invoice ?? d?.CreditNote, p = f?.AccountingSupplierParty?.Party; if (!f || !p) return null;
  const cent = (x: unknown) => { const t = tekstVan(x), n = /^-?\d{1,9}(\.\d{1,6})?$/.test(t) ? Math.round(Number(t) * 100) : undefined; return n === undefined ? undefined : credit ? -n : n; }, totaal = f.LegalMonetaryTotal ?? {}, dag = (x: unknown) => leesDatum(tekstVan(x).slice(0, 10)) ?? undefined;
  const g: Gelezen = { nummer: tekstVan(f.ID).slice(0, 60) || undefined, datum: dag(f.IssueDate), vervalt: dag(f.DueDate ?? f.PaymentMeans?.[0]?.PaymentDueDate), incl: cent(totaal.TaxInclusiveAmount ?? totaal.PayableAmount), btw: cent(f.TaxTotal?.[0]?.TaxAmount),
    valuta: /^[A-Z]{3}$/.test(tekstVan(f.DocumentCurrencyCode)) ? tekstVan(f.DocumentCurrencyCode) : "EUR", ibans: (f.PaymentMeans ?? []).map((x: any) => kaal(tekstVan(x?.PayeeFinancialAccount?.ID))).filter(ibanGoed), btwNummers: (p.PartyTaxScheme ?? []).map((x: any) => kaal(tekstVan(x?.CompanyID))).filter(btwGoed),
    kvks: (p.PartyLegalEntity ?? []).map((x: any) => kaal(tekstVan(x?.CompanyID))).filter((x: string) => /^\d{8}$/.test(x)), naam: tekstVan(p.PartyLegalEntity?.[0]?.RegistrationName) || tekstVan(p.PartyName?.Name), domein: "", hoe: {} };
  for (const v of VELDEN) if (g[v] !== undefined) g.hoe[v] = "efactuur";
  return g.nummer || g.incl !== undefined ? g : null;
}
