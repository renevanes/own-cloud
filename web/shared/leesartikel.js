/** Een artikel in stukken (src/luisteren/tekst.ts: { s: soort, t: tekst }) tonen en voorlezen. Voor Nieuws en Later lezen. */
const VORM = { h: (t) => `<h3>${t}</h3>`, li: (t) => `<p class="punt">• ${t}</p>`, q: (t) => `<blockquote>${t}</blockquote>`, p: (t) => `<p>${t}</p>` };
export const artikelTekst = (esc, tekst) => tekst.map((x) => (VORM[x.s] ?? VORM.p)(esc(x.t))).join("");
/** Engels of Nederlands? De gewone woordjes verraden het. */
export function taalVan(a) {
  const t = ` ${a.titel} ${a.tekst.map((x) => x.t).join(" ")} `.toLowerCase(), n = (r) => (t.match(r) ?? []).length;
  return n(/ (?:the|and|of|is|was|with) /g) > n(/ (?:de|het|een|en|van|met) /g) ? "en" : "nl";
}
const los = (t) => t.match(/[^.!?]+[.!?]*["”']?\s*/g) ?? [t];
/** De titel en dan de tekst, zin voor zin, voor voorlezer().start. */
export const zinnenVan = (a) => [a.titel, ...a.tekst.flatMap((x) => los(x.t))].filter((t) => /[\p{L}\p{N}]/u.test(t)).map((t) => ({ t: t.trim().slice(0, 3000) }));
