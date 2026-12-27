/**
 * Bij Profiel: wat de eigenaar in zijn DNS aanpast als hij die zelf bijhoudt (src/cluster/adreshand.ts). Er staat alleen iets als er iets te
 * doen of te wachten is. De knoppen koppelt profiel.js.
 */
import { icoon } from "/shared/iconen.js";

/** `knop`: wat er nog naast de knop komt om het na te kijken. */
export function adresHtml(a, { esc, moment, knop = "" }) {
  if (!a) return "";
  if (a.nodig && a.klaar) return `<p class="note">Je DNS klopt. Je oude server gaat pas weg na ${esc(moment(a.klaar))}, want tot dan kan iemand het oude adres nog bewaard hebben.</p>`;
  const rij = (ip, erbij) => `<li><div><span class="sv-naam"><b>${esc(ip)}</b><small>${erbij ? "Nieuwe regel van het type A" : "Elke regel met dit adres"}</small></span>${erbij ? `<button type="button" class="ghost" data-ip="${esc(ip)}" aria-label="Adres kopiëren">${icoon("kopieer")}</button>` : ""}<span class="sv-merk ${erbij ? "goed" : "slecht"}">${erbij ? "Erbij" : "Weg"}</span></div></li>`;
  return `<p><b>${a.nodig ? "Pas nu je DNS aan" : "Je DNS klopt nog niet met je servers"}</b></p>
    ${a.leesbaar ? `<p>Dat doe je bij de partij waar je je domein hebt, voor cloud.${esc(a.domein)} en mail.${esc(a.domein)}. Dat kan ook één regel met een sterretje zijn.</p>
    <ul class="sv-lijst pf-dns">${a.erbij.map((ip) => rij(ip, true)).join("")}${a.weg.map((ip) => rij(ip, false)).join("")}</ul>`
      : `<p class="muted">Je cloud kan je DNS nu niet lezen. Hij probeert het vanzelf opnieuw.</p>`}
    ${a.nodig ? `<p class="muted">Tot het klopt gaat er niets weg en blijft alles werken. Je cloud ziet het vanzelf.</p>` : ""}
    <div class="row wrap"><button type="button" class="ghost" data-adres>${icoon("ververs")}Kijk nu na</button>${knop}</div>`;
}
