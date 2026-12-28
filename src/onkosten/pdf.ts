// taal: niet vertalen (de taal is die van de eigenaar van de administratie)
/** Een declaratie op papier, voor een rit of een aankoop zonder bon. In dezelfde stijl als het urenbriefje (src/facturen). */
import { A4, Pdf } from "../facturen/pdf.js";
import type { Rij } from "./opslag.js";

const WOORDEN = {
  nl: { titel: "Declaratie", wie: "Van", dag: "Datum", van: "Van adres", naar: "Naar adres", km: "Kilometers", tarief: "Per kilometer", waar: "Gekocht bij", waarvoor: "Waarvoor", project: "Klant of project", btw: "Waarvan btw", bedrag: "Bedrag", door: "Goedgekeurd door", vanzelf: "vanzelf, volgens de regels van het bedrijf", retour: "heen en terug", geenBon: "Bij deze aankoop is geen bon ingediend." },
  en: { titel: "Expense claim", wie: "From", dag: "Date", van: "From address", naar: "To address", km: "Kilometres", tarief: "Per kilometre", waar: "Bought at", waarvoor: "Purpose", project: "Client or project", btw: "VAT included", bedrag: "Amount", door: "Approved by", vanzelf: "automatically, under the company's rules", retour: "there and back", geenBon: "No receipt was submitted for this purchase." },
};
const L = 56, R = A4.b - 56, ZACHT = "#5c6570", LIJN = "#dfe3e8";
export function declaratiePdf(r: Rij, o: { wie: string; door: string; taal: string; bedrijf: string }): Buffer {
  const taal = o.taal === "en" ? "en" : "nl", w = WOORDEN[taal], streek = taal === "en" ? "en-GB" : "nl-NL", geld = (c: number) => (c / 100).toLocaleString(streek, { style: "currency", currency: "EUR" });
  const dag = (d: string | number) => new Date(typeof d === "number" ? d : `${d}T12:00:00Z`).toLocaleDateString(streek, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const p = new Pdf({ titel: `${w.titel} ${o.wie} ${r.datum}`, maker: o.bedrijf || o.wie, taal }); p.blad();
  if (o.bedrijf) p.tekst(o.bedrijf, R, 58, { maat: 9, rechts: true, dikte: "vet" });
  p.tekst(w.titel, L, 78, { maat: 22, dikte: "vet" });
  let y = 122;
  const regel = (k: string, v: string, vet = false) => { if (!v) return; const z = p.regels(v, R - L - 150, vet ? 11.5 : 9.5); p.tekst(k, L, y, { kleur: ZACHT }); for (const x of z) { p.tekst(x, L + 150, y, vet ? { maat: 11.5, dikte: "vet" } : {}); y += 13; } p.vlak(L, y - 3, R - L, 0.5, LIJN); y += 13; };
  regel(w.wie, o.wie); regel(w.dag, dag(r.datum!));
  if (r.soort === "km") { regel(w.van, r.van); regel(w.naar, r.naar); regel(w.km, `${((r.meters ?? 0) / 1000).toLocaleString(streek, { maximumFractionDigits: 1 })}${r.retour ? `, ${w.retour}` : ""}`); regel(w.tarief, geld(r.tarief ?? 0)); }
  else regel(w.waar, r.winkel);
  regel(w.waarvoor, r.omschrijving); regel(w.project, r.project); if (r.btw) regel(w.btw, geld(r.btw)); regel(w.bedrag, geld(r.bedrag ?? 0), true);
  regel(w.door, `${o.door || w.vanzelf}, ${dag(Date.now())}`);
  if (r.soort === "zonder") p.tekst(w.geenBon, L, y + 8, { kleur: ZACHT });
  return p.klaar();
}
