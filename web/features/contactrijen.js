import { icoon } from "/shared/iconen.js";
import { initialen, toonNaam } from "/shared/contactorde.js";
import { metFoto } from "./contactfoto.js";

const ZONDER = { groep: "Zonder groep", bedrijf: "Zonder bedrijf" };
const dag = (v) => (v ? new Date(2000, Number(v.slice(-5, -3)) - 1, Number(v.slice(-2))).toLocaleDateString("nl-NL", { day: "numeric", month: "long" }) : "");
/** Een nummer breekt niet halverwege af. */
const heel = (nummer) => nummer?.replace(/\s+/g, "\u00a0");
/** Wat er onder de naam staat. */
const REGEL = {
  beide: (c) => [c.email, heel(c.phone)].filter(Boolean).join(" · ") || c.details?.bedrijf, mail: (c) => c.email, nummer: (c) => heel(c.phone), bedrijf: (c) => c.details?.bedrijf,
  plaats: (c) => c.details?.adressen?.find((a) => a.plaats)?.plaats, verjaardag: (c) => dag(c.details?.verjaardag), niets: () => "",
};
export const regelVan = (c, g) => REGEL[g.regel](c) ?? "";
export const belNummer = (nummer) => `tel:${String(nummer).replace(/[^\d+*#]/g, "")}`;

/** De rijen of tegels van Contacten, zoals je dat koos bij Hoe Contacten werkt. `rijen` komt uit opVolgorde (shared/contactorde.js). */
export function maakRijen({ esc, post, stip }) {
  function rondje(c, g) {
    if (g.rondje === "niets") return "";
    const letter = post.rondje({ from_name: c.name }); if (g.rondje === "letter") return letter;
    return metFoto(g.rondje === "initialen" ? letter.replace(/>[^<]*</, () => `>${esc(initialen(c))}<`) : letter, c);
  }
  function knop(c, g) {
    if (g.vorm === "tegels") return "";
    if (g.knop === "verwijderen" && !c.kijken) return `<button class="ghost danger" data-delete="${esc(c.id)}">Verwijderen</button>`;
    if (g.knop === "bellen" && c.phone) return `<a class="btn ghost icoonknop" href="${esc(belNummer(c.phone))}" title="Bellen" aria-label="${esc(c.name)} bellen">${icoon("telefoon")}</a>`;
    if (g.knop === "mailen" && c.email) return `<button type="button" class="ghost icoonknop" data-mail="${esc(c.id)}" title="Mailen" aria-label="${esc(c.name)} mailen">${icoon("mail")}</button>`;
    return "";
  }
  const rij = ({ c, letter }, g) => `<li data-letter="${esc(letter)}"><button class="ghost grow" data-edit="${esc(c.id)}">${rondje(c, g)}<b>${stip(c)}${esc(toonNaam(c, g))}</b><small>${esc(regelVan(c, g))}</small></button>${knop(c, g)}</li>`;
  return (rijen, g) => {
    const vakken = [];
    for (const r of rijen) { if (vakken.at(-1)?.[0].kop !== r.kop) vakken.push([]); vakken.at(-1).push(r); }
    return `<div class="contact-rijen ${g.vorm} ${g.ruimte}${rijen[0]?.kop && g.kopjes === "letter" ? " met-letter" : ""}${g.rondje === "niets" ? " zonder-rondje" : ""}${rijen.length > 300 ? " veel" : ""}">${vakken.map((v) => `<section>${v[0].kop === "" ? "" : `<h3>${esc(v[0].kop ?? ZONDER[g.kopjes])}</h3>`}<ul class="feature-list">${v.map((r) => rij(r, g)).join("")}</ul></section>`).join("")}</div>`;
  };
}
