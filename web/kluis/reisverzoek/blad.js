/**
 * Een toegestuurde reistoestemming: welke persoon die toestemming geeft ben jij, en wat moet er nog op. Het formulier is meestal de
 * officiële pdf van rijksoverheid.nl; de plekken uit ../formulier/reis.js kloppen alleen als het dezelfde uitgave is.
 */
import { BLAD, REIS_PDF, reisVelden, vulReis } from "../formulier/reis.js";
import { openPdf } from "../formulier/blad.js";

const plat = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
/** De teksten op de eerste twee bladzijden met hun plek in punten vanaf linksboven, ook wat in invulvelden staat. */
async function teksten(doc) {
  const uit = [];
  for (let n = 1; n <= Math.min(2, doc.numPages); n++) {
    const p = await doc.getPage(n), vp = p.getViewport({ scale: 1 });
    for (const t of (await p.getTextContent()).items) if (t.str?.trim()) { const [x, y] = vp.convertToViewportPoint(t.transform[4], t.transform[5]); uit.push({ blad: n - 1, x, y, tekst: t.str.trim() }); }
    for (const a of await p.getAnnotations({ intent: "display" })) if (a.subtype === "Widget" && typeof a.fieldValue === "string" && a.fieldValue && a.fieldValue !== "Off") { const [x, y] = vp.convertToViewportPoint(a.rect[0], a.rect[1]); uit.push({ blad: n - 1, x: x + 1, y: y - 2, tekst: a.fieldValue.trim() }); }
  }
  return uit;
}
/** Is dit dezelfde uitgave als ons blanco formulier? Dan staat vrijwel elke gedrukte regel op dezelfde plek. */
export function zelfdeUitgave(blanco, echt) {
  const raak = blanco.filter((b) => echt.some((e) => e.blad === b.blad && e.tekst === b.tekst && Math.abs(e.x - b.x) < 2 && Math.abs(e.y - b.y) < 2)).length;
  return blanco.length > 0 && raak / blanco.length > 0.9;
}
/** Wat er al is ingevuld: de tekst in het vak van een veld, zonder wat er gedrukt staat. */
const alIn = (v, los) => los.filter((t) => t.blad === v.blad && t.x >= v.x - 3 && t.x < v.x + v.b && t.y > v.y - 1 && t.y <= v.y + v.h + 3).map((t) => t.tekst).join(" ");

/** Het verzoek openen: { doc, past, gevuld: Map van veld-id naar tekst }. `past` is onwaar bij een scan of een andere uitgave. */
export async function lees(bytes) {
  const doc = await openPdf(bytes); if (doc.numPages < 2) { doc.destroy?.(); throw new Error("Dit is niet het formulier van twee bladzijden. Kijk bij Formulieren of je het daar kunt invullen."); }
  const leeg = await openPdf(new Uint8Array(await (await fetch(REIS_PDF)).arrayBuffer())), blanco = await teksten(leeg), echt = await teksten(doc); leeg.destroy?.();
  const los = echt.filter((e) => !blanco.some((b) => b.blad === e.blad && b.tekst === e.tekst && Math.abs(e.x - b.x) < 2 && Math.abs(e.y - b.y) < 2));
  return { doc, past: zelfdeUitgave(blanco, echt), gevuld: new Map(reisVelden().filter((v) => v.soort === "tekst").map((v) => [v.id, alIn(v, los)]).filter(([, t]) => t)) };
}
/** Op welke plek jij hoort: waar je naam al staat, anders de eerste lege. */
export function plekVoor(gevuld, achternaam) {
  const naam = plat(achternaam ?? ""), op = (n) => plat(gevuld.get(`gever${n}-naam`) ?? "");
  if (naam) for (const n of [1, 2]) if (op(n).includes(naam)) return `gever${n}`;
  return op(1) && !op(2) ? "gever2" : "gever1";
}
/** Alleen de velden van één persoon die toestemming geeft, en alleen wat nog leeg is. Een burgerservicenummer vullen we nooit in. */
export function veldenVoor(rol, gevuld, { persoon, document, datum, plaats, handtekening, vandaag }) {
  const waarde = vulReis({ [rol]: persoon.id, document: !!document, van: "", tot: "" }, { vind: (id) => (id === persoon.id ? persoon : null), documentVan: () => document, relaties: [], vandaag, mij: persoon.id, handtekening });
  waarde.set(`${rol}-datum`, datum); waarde.set(`${rol}-tekenplaats`, plaats);
  return reisVelden().filter((v) => v.id.startsWith(`${rol}-`) && v.wat !== "bsn" && waarde.get(v.id) && !gevuld.get(v.id))
    .map((v) => ({ ...v, x: v.x / BLAD.b, y: v.y / BLAD.h, b: v.b / BLAD.b, h: v.h / BLAD.h, waarde: waarde.get(v.id) }));
}
