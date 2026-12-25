/** Uren, bedragen en kilometers lezen en tonen (features/werk.js). */
/** 90 minuten is 1:30. */
export const uurTekst = (minuten) => `${Math.floor(minuten / 60)}:${String(Math.round(minuten) % 60).padStart(2, "0")}`;
/** Centen als bedrag; zonder teken voor in een invulveld. */
export const euro = (centen, teken = true) => (centen / 100).toLocaleString("nl-NL", teken ? { style: "currency", currency: "EUR" } : { minimumFractionDigits: 2, useGrouping: false });
export const kilometers = (meters) => (meters / 1000).toLocaleString("nl-NL", { maximumFractionDigits: 1, useGrouping: false });
/** Wat iemand intikt als duur: 1:30, 1,5, 1.5, 90m of 2u. In minuten. */
export function leesDuur(s) {
  const t = String(s).trim().toLowerCase().replace(/\s+/g, ""), klok = /^(\d{1,5}):([0-5]?\d)$/.exec(t), min = /^(\d{1,5})(m|min|minuten|minutes)$/.exec(t), uur = /^(\d{1,5}(?:[.,]\d{1,2})?)(u|uur|h|hours?)?$/.exec(t);
  const n = klok ? Number(klok[1]) * 60 + Number(klok[2]) : min ? Number(min[1]) : uur ? Math.round(Number(uur[1].replace(",", ".")) * 60) : 0;
  if (!n) throw new Error("Vul de uren in als 1:30 of 1,5");
  return n;
}
/** 1.250,50 en 1250.50 zijn allebei 125050 centen. */
export function leesEuro(s) {
  let t = String(s).replace(/[€\s]/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) t = t.replace(/\./g, "");
  t = t.replace(",", ".");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(t)) throw new Error("Vul een bedrag in, zoals 85 of 85,50");
  return Math.round(Number(t) * 100);
}
