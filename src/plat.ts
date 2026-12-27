/**
 * Kleine letters en zonder accenten: "ideeen" vindt ook "Ideeën", en andersom. Zo vergelijkt elk zoekveld, ook de mail (FTS).
 * In een vraag aan de database: instr(plat(kolom), ?) met plat(wat iemand typte); meer kolommen samen met concat_ws(' ', …), dat scheelt tijd. In de webapp: web/shared/plat.js, zonder verbinding web/sw-zoeken.js.
 */
export const plat = (s: unknown) => String(s ?? "").replace(/[^\x00-\x7f]+/g, (d) => d.normalize("NFD").replace(/\p{M}/gu, "")).toLowerCase();
