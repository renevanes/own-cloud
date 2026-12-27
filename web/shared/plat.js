/** Kleine letters en zonder accenten: "ideeen" vindt ook "Ideeën", en andersom. Zelfde regel als src/plat.ts en web/sw-zoeken.js. */
export const plat = (s) => String(s ?? "").replace(/[^\x00-\x7f]+/g, (d) => d.normalize("NFD").replace(/\p{M}/gu, "")).toLowerCase();
/** Hetzelfde voor doorlopende tekst: elke letter houdt zijn plek, zodat je kunt aanwijzen waar het staat. */
export const platOpPlek = (s) => s.replace(/[A-Z\u0080-\uffff]/g, (c) => { const l = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return l.length === 1 ? l : c; });
