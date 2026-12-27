import { icoon } from "/shared/iconen.js";

/** De weergaven waaruit je kiest boven je notities; hoe het verder werkt kies je in notitiegedrag.js. */
export const WEERGAVEN = {
  lijst: { naam: "Lijst", uitleg: "Met het begin van de tekst", icoon: "opsomming" }, compact: { naam: "Compact", uitleg: "Alles op één regel, meer onder elkaar", icoon: "compact" },
  tegels: { naam: "Tegels", uitleg: "Kaartjes waarop je al leest wat erin staat", icoon: "tegels" },
};
/** Hoeveel regels er hooguit op een kaartje staan. */
const REGELS = 8, PUNT = /^\s*([☐☑])\s?(.*)$/;

/** De regels van een notitie, zonder lege. `vink` = een punt van een lijstje: open (false) of klaar (true). */
const regelsVan = (tekst) => tekst.split("\n").map((r) => { const p = PUNT.exec(r); return p ? { tekst: p[2].trim(), vink: p[1] === "☑" } : { tekst: r.trim() }; }).filter((r) => r.tekst);
/** Op één regel, met een punt ertussen en bij een lijstje komma's. Van een lijstje alleen wat nog open staat (is alles klaar, dan alles). */
function opEen(regels) {
  const over = regels.some((r) => r.vink === false) ? regels.filter((r) => r.vink !== true) : regels;
  return over.map((r, i) => (i ? (r.vink !== undefined && over[i - 1].vink !== undefined ? ", " : /[.,:;!?]$/.test(over[i - 1].tekst) ? " " : " · ") : "") + r.tekst.replace(/^[-*•–]\s+/, "")).join("").slice(0, 200);
}

/** Eén notitie in de lijst. `o`: vorm (een van WEERGAVEN), begin (het begin van de tekst tonen), wanneer (de datum), open (staat ernaast), weg (in de prullenbak) en stip (het rondje van de omgeving). */
export function notitieRij(n, esc, { vorm, begin, wanneer, open, weg, stip }) {
  const regels = regelsVan(n.kaart ?? n.begin ?? ""), titel = n.titel || regels[0]?.tekst || "Lege notitie", rest = n.titel ? regels : regels.slice(1);
  const vast = n.vast && !weg ? icoon("vast", "klein") : "", stand = n.lijstje ? `<span class="nt-stand${n.lijstje.klaar === n.lijstje.totaal ? " klaar" : ""}">${icoon("vink", "klein")}${n.lijstje.klaar} van ${n.lijstje.totaal}</span>` : "", van = n.eigenaar ? `Van ${esc(n.eigenaar)}` : n.gedeeld ? "Gedeeld" : "";
  const rij = (binnen) => `<li><button type="button" class="file-row${open ? " open" : ""}" data-id="${n.id}">${binnen}</button></li>`, kop = `<b>${stip}${esc(titel)}</b>`, datum = `<time>${esc(wanneer)}</time>`;
  if (vorm === "tegels") {
    const lijst = begin ? rest.slice(0, REGELS).map((r) => `<span class="nt-regel${r.vink ? " klaar" : ""}">${r.vink === undefined ? "" : `<i class="nt-vak">${r.vink ? icoon("vink", "klein") : ""}</i>`}<span>${esc(r.tekst)}</span></span>`).join("") : "";
    return rij(`<span class="nt-kop">${kop}${vast}</span>${lijst ? `<span class="nt-tekst">${lijst}</span>` : ""}<small>${[stand, van, datum].filter(Boolean).join(" ")}</small>`);
  }
  const tekst = begin ? esc(opEen(rest)) : "", onder = [van, tekst].filter(Boolean).join(" · ");
  if (vorm === "compact") return rij(`${kop}<small class="nt-begin">${onder}</small>${vast}${stand}${datum}`);
  return rij(`<span class="grow"><span class="nt-kop">${kop}${vast}${datum}</span>${stand || onder ? `<small>${stand}${onder}</small>` : ""}</span>`);
}
