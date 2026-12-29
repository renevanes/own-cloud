// taal: niet vertalen (woorden om namen op websites mee te vergelijken, in twee talen tegelijk)
/** Hoe goed lijken twee namen van knoppen op elkaar? Alleen rekenen: geen database en geen AI. */
const plat = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const MAAND = /^(jan(uari|uary)?|feb(ruari|ruary)?|maart|mrt|march|mar|apr(il)?|mei|may|jun[ie]?|jul[iy]?|aug(ustus|ust)?|sep(t|tember)?|okt(ober)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;
const LEEG = new Set(["de", "het", "een", "mijn", "je", "jouw", "uw", "naar", "van", "voor", "met", "en", "in", "op", "bij", "alle", "the", "my", "your", "a", "to", "of", "for", "all", "and"]);
/** Woorden die op websites voor hetzelfde staan. Elke regel is één betekenis. */
const ZELFDE = [
  "factuur facturen nota notas rekening rekeningen invoice invoices bill bills termijnfactuur factuuroverzicht eindnota afrekening jaarafrekening jaarnota", "download downloaden downloads pdf ophalen opslaan bewaren export exporteren exporteer save",
  "document documenten documents bestand bestanden files paperassen correspondentie archief", "bericht berichten postvak post inbox messages mailbox", "account profiel profile gegevens accountgegevens persoonsgegevens instellingen settings",
  "verbruik verbruiksoverzicht gebruik usage consumption meterstand meterstanden", "zoeken zoek search vind", "bekijk bekijken toon tonen view open openen details show", "overzicht dashboard home start startpagina overview", "bestelling bestellingen orders order bestelgeschiedenis aankopen purchases",
  "jaaroverzicht jaaropgave jaaropgaaf jaaropgaven annual statement jaarcijfers", "polis polissen verzekering verzekeringen policy policies polisblad", "loonstrook loonstroken salarisstrook salarisspecificatie loonspecificatie payslip payslips", "volgende verder doorgaan next continue", "betaling betalingen betaald payments transacties transactions",
  "contract contracten overeenkomst overeenkomsten abonnement abonnementen subscription agreement", "rapport rapporten rapportage rapportages report reports", "emailadres email mailadres mail gebruikersnaam username", "datum vanaf begindatum startdatum from date", "tot einddatum until", "jaar year periode period maand month",
].map((r) => new Set(r.split(" ")));
const woorden = (s: string) => plat(s).replace(/e-mail/g, "email").split(/[^a-z0-9]+/).filter((w) => w && !LEEG.has(w) && !/^\d+$/.test(w) && !MAAND.test(w));
const betekenis = (w: string) => { const kaal = w.replace(/(en|s)$/, ""); return ZELFDE.findIndex((r) => r.has(w) || r.has(kaal)); };
/** Hoe goed twee namen op elkaar lijken, van 0 tot 1: hetzelfde woord, dezelfde betekenis, of hetzelfde begin. */
export function lijkt(a: string, b: string): number {
  const x = woorden(a), y = woorden(b); if (!x.length || !y.length) return 0;
  const paar = (p: string, q: string) => { if (p === q) return 1; const m = betekenis(p); if (m >= 0 && m === betekenis(q)) return 0.8; let i = 0; while (i < p.length && p[i] === q[i]) i++; return i >= 5 && i >= Math.min(p.length, q.length) - 2 ? 0.7 : p.length > 4 && q.includes(p) || q.length > 4 && p.includes(q) ? 0.6 : 0; };
  const som = (l: string[], r: string[]) => l.reduce((n, w) => n + Math.max(...r.map((v) => paar(w, v))), 0) / l.length; return (2 * som(x, y) + som(y, x)) / 3;
}
/** Hoeveel een naam op ophalen lijkt. */
export const haaltOp = (tekst: string) => lijkt("download pdf", tekst);
