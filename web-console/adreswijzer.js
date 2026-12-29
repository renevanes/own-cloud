/** Regel je je domein zelf en draait je cloud ergens anders verder, dan zegt dit blokje op het overzicht welk adres er bij je domein moet staan (src/console/adreswijzer.ts). */
import { $, esc, kopieer } from "./basis.js";

const lijst = (x) => x.map((ip) => `<code>${esc(ip)}</code>`).join("");

export function adresNoot(a) {
  if (!a) return "";
  return `<div class="note warn" id="adresNoot"><b>Zet het nieuwe adres bij je domein</b>
    <p>Je cloud draait op een andere plek dan je domein zegt. Open de DNS van je domein en laat <b>${esc(a.namen[0])}</b> en <b>${esc(a.namen[1])}</b> hiernaar wijzen:</p>
    <div class="ns">${lijst(a.moet)}</div>
    ${a.weg.length ? `<p>Dit staat er nu nog en moet weg:</p><div class="ns">${lijst(a.weg)}</div>` : ""}
    <p class="muted"><small>Daarna kan het een paar uur duren tot iedereen je cloud weer vindt. Dit bericht verdwijnt vanzelf.</small></p>
    <div class="actions"><button type="button" class="btn" id="adresKopie">Nieuwe adres kopiëren</button><a class="btn" href="#domein">Laat je cloud dit zelf doen</a></div></div>`;
}

export function koppelAdres(a) {
  const knop = $("#adresKopie");
  if (knop) knop.onclick = async () => { knop.textContent = (await kopieer(a.moet.join("\n"))) ? "Gekopieerd" : "Kopiëren lukt hier niet"; };
}
