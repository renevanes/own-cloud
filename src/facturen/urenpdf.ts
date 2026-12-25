// taal: niet vertalen (de taal van een urenbriefje is die van de klant)
/** Een urenbriefje op papier, in dezelfde stijl als de factuur. */
import { A4, Pdf } from "./pdf.js";

export interface UrenBrief { taal: "nl" | "en"; van: string; tot: string; bedrijf: { naam: string; kleur: string; kvk: string; mail: string }; aan: { naam: string }; uren: { dag: string; minuten: number; tekst: string }[] }
const WOORDEN = {
  nl: { titel: "Urenbriefje", voor: "Voor", periode: "Periode", tot: "tot en met", dag: "Dag", wat: "Wat", uren: "Uren", totaal: "Totaal", werk: "Werkzaamheden", kvk: "KVK", akkoord: "Akkoord", naam: "Naam", datum: "Datum", teken: "Handtekening", blad: "Bladzijde" },
  en: { titel: "Timesheet", voor: "For", periode: "Period", tot: "to", dag: "Day", wat: "Description", uren: "Hours", totaal: "Total", werk: "Services", kvk: "Chamber of Commerce", akkoord: "Approved", naam: "Name", datum: "Date", teken: "Signature", blad: "Page" },
};
const L = 56, R = A4.b - 56, ONDER = A4.h - 84, ZACHT = "#5c6570", LIJN = "#dfe3e8";
export function urenPdf(b: UrenBrief): Buffer {
  const w = WOORDEN[b.taal], streek = b.taal === "en" ? "en-GB" : "nl-NL", duur = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  const dag = (d: string, kort = false) => new Date(`${d}T12:00:00Z`).toLocaleDateString(streek, { ...(kort ? { weekday: "short" as const, month: "short" as const } : { month: "long" as const, year: "numeric" as const }), day: "numeric", timeZone: "UTC" });
  const p = new Pdf({ titel: `${w.titel} ${b.van}`, maker: b.bedrijf.naam, taal: b.taal }); p.blad();
  p.tekst(b.bedrijf.naam, R, 58, { maat: 9, rechts: true, dikte: "vet" }); [b.bedrijf.mail, b.bedrijf.kvk && `${w.kvk} ${b.bedrijf.kvk}`].filter(Boolean).forEach((x, i) => p.tekst(x, R, 71 + i * 12.5, { maat: 8.5, rechts: true, kleur: ZACHT }));
  p.tekst(w.titel, L, 78, { maat: 22, dikte: "vet", kleur: b.bedrijf.kleur });
  for (const [i, [k, v]] of [[w.voor, b.aan.naam], [w.periode, `${dag(b.van)} ${w.tot} ${dag(b.tot)}`]].entries()) { p.tekst(k, L, 108 + i * 15, { kleur: ZACHT }); p.tekst(v, L + 70, 108 + i * 15); }
  let y = 156; const kop = () => { p.tekst(w.dag, L, y, { maat: 8.5, kleur: ZACHT }); p.tekst(w.wat, L + 90, y, { maat: 8.5, kleur: ZACHT }); p.tekst(w.uren, R, y, { maat: 8.5, kleur: ZACHT, rechts: true }); y += 7; p.vlak(L, y, R - L, 0.8, b.bedrijf.kleur); y += 15; };
  kop(); let vorige = "";
  for (const u of b.uren) {
    const z = p.regels(u.tekst || w.werk, R - L - 150); if (y + Math.min(z.length, 4) * 12.5 > ONDER) { p.blad(); y = 72; kop(); vorige = ""; }
    if (u.dag !== vorige) p.tekst(dag(u.dag, true), L, y); vorige = u.dag; p.tekst(duur(u.minuten), R, y, { rechts: true });
    for (const x of z) { if (y > ONDER) { p.blad(); y = 72; kop(); } p.tekst(x, L + 90, y); y += 12.5; }
    p.vlak(L, y - 3, R - L, 0.5, LIJN); y += 11;
  }
  if (y + 100 > ONDER) { p.blad(); y = 72; }
  p.tekst(w.totaal, L + 90, y + 4, { maat: 11.5, dikte: "vet" }); p.tekst(duur(b.uren.reduce((n, u) => n + u.minuten, 0)), R, y + 4, { maat: 11.5, dikte: "vet", rechts: true });
  y += 52; p.tekst(w.akkoord, L, y, { dikte: "vet" }); y += 34; const breed = (R - L - 40) / 3;
  [w.naam, w.datum, w.teken].forEach((x, i) => { const links = L + i * (breed + 20); p.vlak(links, y - 12, breed, 0.6, ZACHT); p.tekst(x, links, y, { maat: 8, kleur: ZACHT }); });
  if (p.aantal > 1) for (let i = 1; i <= p.aantal; i++) p.tekst(`${w.blad} ${i} / ${p.aantal}`, R, A4.h - 46, { maat: 8, kleur: ZACHT, rechts: true, blad: i });
  return p.klaar();
}
