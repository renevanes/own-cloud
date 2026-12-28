// taal: niet vertalen (het bewijs is in de taal van het stuk zelf, niet in die van wie het maakt of leest)
/**
 * Wat er bij een ondertekende pdf komt: per persoon een stempel met de handtekening, en achteraan de bewijspagina met wie, wanneer en hoe. Er staat ook
 * op wat zo'n handtekening waard is, zonder het mooier te maken dan het is.
 */
import { A4, Pdf } from "../facturen/pdf.js";
import { streek } from "../taal/index.js";
import { STEMPEL } from "./pdfdraad.js";
import type { Mens, Regel, Stuk } from "./opslag.js";
import type { Tekening } from "./lijnen.js";

const NL = {
  titel: "Bewijs van ondertekening", document: "Document", bestand: "Bestand", bladen: (n: number) => (n === 1 ? "1 bladzijde" : `${n} bladzijden`), klaar: "Klaargezet door", kenmerk: "Kenmerk", sha: "Vingerafdruk (SHA-256) van de pdf die ze te zien kregen",
  mensen: "Wie er tekenden", op: "Ondertekend op", ip: "Ip-adres", toestel: "Apparaat", onbekend: "Onbekend", geopend: "Voor het eerst geopend", mail: "Mailadres volgens de afzender", link: "Eigen geheime link", code: "Eigen geheime link en een aparte code van zes cijfers", app: "Ingelogd in de eigen cloud", hoe: "Hoe", getekend: "Handtekening getekend", getypt: "Naam getypt als handtekening",
  gebeurd: "Wat er gebeurde", waard: "Wat dit is",
  uitleg: (wie: string) => [
    "Dit is een gewone elektronische handtekening. Voor de meeste afspraken is dat genoeg, en een rechter mag hem niet weigeren alleen omdat hij digitaal is (Europese verordening 910/2014, artikel 25; Burgerlijk Wetboek boek 3, artikel 15a).",
    "Het is geen gekwalificeerde handtekening. Zegt iemand later dat hij niet tekende, dan moet de ander aantonen dat hij het wel was. Deze bladzijde helpt daarbij, maar geeft geen zekerheid: niemand controleerde een identiteitsbewijs.",
    `De tijden en gegevens zijn vastgelegd door de cloud van ${wie}, met de klok van die server. Ze zijn niet bevestigd door een onafhankelijke partij.`,
  ],
  controle: "Is dit bestand daarna veranderd? Kijk het na op", tijd: "Alle tijden zijn Nederlandse tijd.", blad: (n: number, van: number) => `${n} van ${van}`,
  log: { klaargezet: "Klaargezet om te ondertekenen", geopend: "Geopend door", getekend: "Ondertekend door", nee: "Niet ondertekend door", verlengd: "Meer tijd gegeven", link: "Nieuwe link voor", klaar: "Iedereen heeft ondertekend", ingetrokken: "Ingetrokken" } as Record<Regel["wat"], string>,
};
const EN: typeof NL = {
  titel: "Certificate of signing", document: "Document", bestand: "File", bladen: (n) => (n === 1 ? "1 page" : `${n} pages`), klaar: "Prepared by", kenmerk: "Reference", sha: "Fingerprint (SHA-256) of the pdf that was shown",
  mensen: "Who signed", op: "Signed on", ip: "IP address", toestel: "Device", onbekend: "Unknown", geopend: "First opened", mail: "Email address according to the sender", link: "Personal secret link", code: "Personal secret link and a separate six-digit code", app: "Signed in to their own cloud", hoe: "How", getekend: "Signature drawn", getypt: "Name typed as signature",
  gebeurd: "What happened", waard: "What this is",
  uitleg: (wie) => [
    "This is a simple electronic signature. For most agreements that is enough, and a court may not refuse it only because it is electronic (Regulation (EU) No 910/2014, article 25; Dutch Civil Code book 3, article 15a).",
    "It is not a qualified signature. If someone later says they did not sign, the other party has to show that they did. This page helps with that, but gives no certainty: nobody checked an identity document.",
    `The times and details were recorded by the cloud of ${wie}, using the clock of that server. No independent party confirmed them.`,
  ],
  controle: "Was this file changed afterwards? Check it at", tijd: "All times are in Dutch time (Europe/Amsterdam).", blad: (n, van) => `${n} of ${van}`,
  log: { klaargezet: "Prepared for signing", geopend: "Opened by", getekend: "Signed by", nee: "Declined by", verlengd: "More time given", link: "New link for", klaar: "Everyone has signed", ingetrokken: "Withdrawn" },
};
export const bewijsTaal = (taal: string) => (taal === "en" ? EN : NL);

const GRIJS = "#5b6470", LICHT = "#d9dde2", RAND = 56, BREED = A4.b - 2 * RAND;
export const wanneer = (ms: number, taal: string, seconden = false) => new Date(ms).toLocaleString(streek(taal), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", ...(seconden ? { second: "2-digit" } : {}), timeZone: "Europe/Amsterdam" });

/** Eén handtekening, linksboven in een vak van STEMPEL groot: de lijnen of de getypte naam, met daaronder wie en wanneer. */
function handtekening(p: Pdf, m: Mens, taal: string, x: number, y: number) {
  const t = m.lijnen ? JSON.parse(m.lijnen) as Tekening : null, breed = STEMPEL.b - 10, hoog = 44;
  if (t) { const k = Math.min(breed / t.b, hoog / t.h, 0.25); p.lijnen(t.lijnen, x + 4, y + 4 + (hoog - t.h * k), k); }
  else { let maat = 20; while (maat > 8 && p.breedte(m.tekende, maat) > breed) maat--; p.tekst(m.tekende, x + 4, y + 42, { maat, kleur: "#14213d" }); }
  p.vlak(x, y + 52, STEMPEL.b, 0.6, GRIJS);
  let naam = m.tekende; while (naam.length > 4 && p.breedte(naam, 7.5, "vet") > STEMPEL.b) naam = `${naam.slice(0, -2)}…`;
  p.tekst(naam, x, y + 60, { maat: 7.5, dikte: "vet" }); p.tekst(wanneer(m.op!, taal), x, y + 68.5, { maat: 7, kleur: GRIJS });
}

/** Wat je de ander kunt sturen, in de taal van het stuk. Een code hoort er nooit bij: die geef je op een andere manier door. */
export function stuurTekst(s: Stuk, m: Mens, link: string, afzender: string): string {
  const en = s.taal === "en", tot = new Date(m.expires).toLocaleDateString(streek(s.taal), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" }), naam = m.naam.split(" ")[0];
  const zin = s.status === "klaar" || s.status === "maken" ? (en ? `Everyone has signed "${s.titel}". You can download the signed pdf here until ${tot}:` : `Iedereen heeft "${s.titel}" ondertekend. De getekende pdf haal je hier op tot en met ${tot}:`)
    : en ? `Would you please read and sign "${s.titel}"? You don't need an account. This link is only for you and works until ${tot}:` : `Wil je "${s.titel}" lezen en ondertekenen? Je hebt er geen account voor nodig. Deze link is alleen voor jou en werkt tot en met ${tot}:`;
  return `${en ? "Hello" : "Hallo"} ${naam},\n\n${zin}\n${link}\n\n${m.password_hash ? (en ? "You also need a six-digit code. I will give you that separately.\n\n" : "Je hebt ook een code van zes cijfers nodig. Die geef ik je apart.\n\n") : ""}${en ? "Kind regards," : "Groet,"}\n${afzender}`;
}

export interface Gegevens { stuk: Stuk; bestand: string; aantal: number; mensen: Mens[]; log: Regel[]; afzender: string }
/** Eerst per persoon een bladzijde met alleen de stempel, daarna de bewijspagina's (vanaf `bewijs`). */
export function maakBewijs({ stuk, bestand, aantal, mensen, log, afzender }: Gegevens): { pdf: Buffer; bewijs: number } {
  const t = bewijsTaal(stuk.taal), p = new Pdf({ titel: stuk.titel, maker: afzender, taal: stuk.taal });
  for (const m of mensen) { p.blad(); handtekening(p, m, stuk.taal, 0, 0); }
  const bewijs = p.aantal; let y = 0;
  const nieuw = () => { p.blad(); y = 70; }, past = (h: number) => { if (y + h > A4.h - 60) nieuw(); };
  const alinea = (s: string, o: { maat?: number; kleur?: string; dikte?: "vet"; x?: number; breed?: number } = {}) => { const { maat = 9, x = RAND, breed = BREED } = o; for (const r of p.regels(s, breed, maat, o.dikte)) { past(maat * 1.45); p.tekst(r, x, y, { ...o, maat }); y += maat * 1.45; } };
  const kop = (s: string) => { past(40); y += 14; p.tekst(s, RAND, y, { maat: 11.5, dikte: "vet" }); y += 17; };
  const rij = (naam: string, waarde: string, kolom = 110) => {
    const regels = p.regels(waarde, BREED - kolom, 8.5); past(regels.length * 12.5);
    p.tekst(naam, RAND, y, { maat: 8.5, kleur: GRIJS }); for (const r of regels) { p.tekst(r, RAND + kolom, y, { maat: 8.5 }); y += 12.5; }
  };
  nieuw(); p.tekst(t.titel, RAND, y, { maat: 19, dikte: "vet" }); y += 26;
  rij(t.document, stuk.titel); rij(t.bestand, `${bestand}, ${t.bladen(aantal)}`); rij(t.klaar, afzender); rij(t.kenmerk, stuk.id); y += 3; alinea(t.sha, { maat: 8.5, kleur: GRIJS }); alinea(stuk.sha256 ?? "", { maat: 8.5 });
  kop(t.mensen);
  for (const m of mensen) {
    past(112); const boven = y, x = RAND + STEMPEL.b + 22, breed = BREED - STEMPEL.b - 22; p.vlak(RAND, y - 10, BREED, 0.6, LICHT); handtekening(p, m, stuk.taal, RAND, y - 4);
    const blad = p.aantal, klein = (naam: string, waarde: string) => { p.tekst(naam, x, y, { maat: 7.5, kleur: GRIJS }); y += 9.5; for (const r of p.regels(waarde, breed, 8.5)) { p.tekst(r, x, y, { maat: 8.5 }); y += 11; } y += 2; };
    y += 2; klein(t.op, wanneer(m.op!, stuk.taal, true)); klein(t.hoe, `${m.ik ? t.app : m.code ? t.code : t.link}. ${m.lijnen ? t.getekend : t.getypt}.`);
    klein(`${t.ip}, ${t.toestel.toLowerCase()}`, `${m.ip || t.onbekend}, ${toestelIn(m.toestel, stuk.taal) || t.onbekend}`); if (m.first_opened && !m.ik) klein(t.geopend, wanneer(m.first_opened, stuk.taal, true)); if (m.mail) klein(t.mail, m.mail);
    if (p.aantal === blad) y = Math.max(y, boven + STEMPEL.h) + 14;
  }
  kop(t.gebeurd); for (const r of log) rij(wanneer(r.op, stuk.taal, true), `${t.log[r.wat]}${r.wie ? ` ${r.wie}` : ""}`.trim(), 160);
  y += 2; alinea(t.tijd, { maat: 8, kleur: GRIJS });
  kop(t.waard); for (const s of t.uitleg(afzender)) { alinea(s, { maat: 8.5 }); y += 4; }
  if (stuk.basis) alinea(`${t.controle} ${stuk.basis}/d/tekenen/controle`, { maat: 8.5 });
  const n = p.aantal - bewijs; for (let i = 0; i < n; i++) { p.tekst(stuk.id, RAND, A4.h - 32, { maat: 7, kleur: GRIJS, blad: bewijs + i + 1 }); p.tekst(t.blad(i + 1, n), A4.b - RAND, A4.h - 32, { maat: 7, kleur: GRIJS, rechts: true, blad: bewijs + i + 1 }); }
  return { pdf: p.klaar(), bewijs };
}
/** "Chrome op Android" komt uit het logboek en is altijd Nederlands. */
const toestelIn = (s: string, taal: string) => (taal === "en" ? s.replace(" op ", " on ").replace("Onbekend apparaat", "Unknown device") : s);
