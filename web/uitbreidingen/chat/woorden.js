import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";

/** Hoe gesprekken, mensen en berichten in Chat heten en eruitzien. */
const DING = { groep: "personen", mensen: "personen", klant: "bedrijf", project: "map", bestand: "bestand" };
/** Een adres in een bericht. Leestekens erachter horen bij de zin. */
const LINK = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

export const tekstMetLinks = (tekst, esc) => {
  let uit = "", at = 0;
  for (const m of tekst.matchAll(LINK)) { uit += `${esc(tekst.slice(at, m.index))}<a href="${esc(m[0])}" target="_blank" rel="noopener noreferrer">${esc(m[0])}</a>`; at = m.index + m[0].length; }
  return uit + esc(tekst.slice(at));
};
const noem = (namen, over) => (over > 0 ? (over === 1 ? `${namen.join(", ")} en nog 1` : `${namen.join(", ")} en nog ${over}`) : namen.length > 1 ? `${namen.slice(0, -1).join(", ")} en ${namen.at(-1)}` : namen[0] ?? "");
/** Hoe het gesprek voor deze persoon heet. */
export function naamVan(g, ik) {
  if (g.zelf) return "Aan jezelf";
  if (g.naam) return g.naam;
  const anderen = g.mensen.filter((m) => m.id !== ik).map((m) => m.naam);
  if (!anderen.length) return g.soort === "mens" && g.laatst?.van !== ik && g.laatst?.naam || "Alleen jij";
  return noem(anderen.slice(0, 3), g.aantal - 1 - Math.min(3, anderen.length));
}
export function rondje(g, ik, esc) {
  const ding = g.zelf ? "notitie" : DING[g.soort]; if (ding) return `<span class="ava chat-ding" aria-hidden="true">${icoon(ding)}</span>`;
  return ava(naamVan(g, ik), esc);
}
export const ava = (naam, esc) => { const t = String(naam || "?").replace(/^[^\p{L}\p{N}]+/u, "") || "?"; return `<span class="ava" style="--tint:${[...t].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 360, 7)}" aria-hidden="true">${esc([...t][0].toUpperCase())}</span>`; };

/** Wat er gebeurde, als zin. `naam(id)` geeft de naam, of null voor jezelf. */
export function gebeurtenis(b, naam) {
  const wie = naam(b.van), wien = (b.wie ?? []).map((id) => naam(id) ?? "jou"), ze = noem(wien, 0);
  if (b.wat === "begin") return wie ? `${wie} begon dit gesprek.` : "Jij begon dit gesprek.";
  if (b.wat === "naam") return b.naam ? (wie ? `${wie} noemde dit gesprek ${b.naam}.` : `Jij noemde dit gesprek ${b.naam}.`) : wie ? `${wie} haalde de naam van dit gesprek weg.` : "Jij haalde de naam van dit gesprek weg.";
  if (b.wat === "erbij") return wie ? `${wie} zette ${ze} erbij.` : `Jij zette ${ze} erbij.`;
  if (b.wat === "eruit") return wie ? `${wie} haalde ${ze} uit dit gesprek.` : `Jij haalde ${ze} uit dit gesprek.`;
  return wie ? `${wie} ging uit dit gesprek.` : "Jij ging uit dit gesprek.";
}
/** De laatste regel in de lijst. */
export function laatsteRegel(g, ik) {
  const l = g.laatst; if (!l) return g.soort === "groep" ? "Nog geen berichten" : "";
  if (l.wat) return l.wat === "begin" ? "Gesprek begonnen" : "Er veranderde iets aan dit gesprek";
  if (l.weg) return "Dit bericht is weggehaald.";
  return l.van === ik ? (g.zelf ? l.tekst : `Jij: ${l.tekst}`) : g.soort === "mens" ? l.tekst : `${l.naam || "Iemand"}: ${l.tekst}`;
}

const middag = (ms) => new Date(ms).setHours(12, 0, 0, 0), dagenTerug = (ms) => Math.round((middag(Date.now()) - middag(ms)) / 864e5);
/** Boven de berichten van een dag. */
export function dagKop(ms) {
  const n = dagenTerug(ms); if (n === 0) return "Vandaag"; if (n === 1) return "Gisteren";
  const d = new Date(ms); return d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}
/** In de lijst: vandaag de tijd, deze week de dag, daarvoor de datum. */
export const wanneer = (ms) => { const n = dagenTerug(ms); return n <= 0 ? tijd(ms) : n === 1 ? "Gisteren" : new Date(ms).toLocaleDateString("nl-NL", n < 7 ? { weekday: "short" } : { day: "numeric", month: "short" }); };
export const zelfdeDag = (a, b) => middag(a) === middag(b);
/** Hoelang berichten hier blijven: dat kiest de eigenaar bij Regels (src/bewaren.ts). */
export const bewaarTekst = (dagen) => (dagen ? `Berichten gaan hier na ${dagen} dagen vanzelf weg.` : "Berichten blijven hier staan tot iemand ze weghaalt.");
