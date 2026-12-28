/**
 * Het venster bij een melding: wat er is, of het nog speelt, wat je kunt doen en waar het vandaan komt (src/meldingen/details.ts). Bij
 * "Er is iets mis met je cloud" staan de punten van Gezondheid er zelf in, met de knoppen om ze op te lossen.
 */
import { icoon } from "/shared/iconen.js";
import { punt, puntKnoppen } from "./gezondheid.js";
import { melding } from "./melding.js";

export function createMeldingDetail({ api, esc, wanneer, icoonVan, naar, stelIn }) {
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "meldingDetail"; document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);

  /** Hoe het nu met je cloud is. Alleen de eigenaar krijgt de punten zelf; een ander ziet of het nog speelt. */
  async function gezondheid(vers) {
    try {
      const { checks, summary } = await api(`/api/health${vers ? "?fresh=1" : ""}`);
      return { punten: checks.filter((c) => c.status === "fail"), nu: summary.fail ? { klaar: false, tekst: "Dit speelt nog." } : { klaar: true, tekst: "Alles is weer in orde." } };
    } catch { return { punten: [], nu: null }; }
  }

  return async function toon(soort, d, vers = false) {
    const g = soort === "cloud.gezondheid" ? await gezondheid(vers) : null, punten = g?.punten ?? [];
    const nu = punten.length ? null : g ? g.nu : d.nu, klaar = !!nu?.klaar, doen = klaar ? [] : d.doen;
    dlg.innerHTML = `<form method="dialog"><div class="md-kop"><span class="tegel">${icoon(icoonVan(d.onderdeel))}</span><div><h3>${esc(d.titel)}</h3><small class="muted">${esc(d.deel)} · ${wanneer(d.gemaakt)}</small></div></div>
      ${d.tekst && !punten.length ? `<p class="md-tekst">${esc(d.tekst)}</p>` : ""}
      ${nu ? `<p class="md-nu ${klaar ? "klaar" : ""}">${icoon(klaar ? "vink" : "let-op", "klein")}<span>${esc(nu.tekst)}</span></p>` : ""}
      ${punten.length ? `<ul class="gezond-nu">${punten.map((c) => punt(c, esc)).join("")}</ul>` : ""}
      ${punten.length ? `<div class="row-actions"><button type="button" class="ghost" data-probleem>Problemen kopiëren</button></div>` : ""}
      ${punten.length ? "" : `<h4>Wat kun je doen?</h4>${doen.length > 1 ? `<ol class="md-doen">${doen.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : `<p>${esc(doen[0] ?? "") || (klaar ? "Je hoeft niets meer te doen." : "Je hoeft niets te doen.")}</p>`}`}
      <h4>Waar komt dit vandaan?</h4><p><b>${esc(d.naam)}</b><br>${esc(d.uitleg)}</p>
      ${d.eerder ? `<p class="muted">${d.eerder.aantal === 1 ? `Je kreeg dit al eens eerder: ${wanneer(d.eerder.laatst)}` : `Je kreeg dit al ${d.eerder.aantal} keer eerder, het laatst: ${wanneer(d.eerder.laatst)}`}</p>` : ""}
      <div class="row"><button type="button" class="link" data-stel>Dit soort meldingen instellen</button><span class="grow"></span><button class="ghost" ${d.link ? "" : "autofocus"}>Sluiten</button>${d.link ? `<button type="button" class="primary" data-naar autofocus>${esc(d.knop)}</button>` : ""}</div></form>`;
    $("[data-stel]").onclick = async () => { dlg.close(); try { await stelIn(soort); } catch (err) { melding(err.message); } };
    if (d.link) $("[data-naar]").onclick = async () => { dlg.close(); try { await naar(d.link); } catch (err) { melding(err.message); } };
    const lijst = $(".gezond-nu");
    if (lijst) puntKnoppen(lijst, { api, weg: () => dlg.close(), klaar: (tekst) => { melding(tekst); setTimeout(() => { if (dlg.open) toon(soort, d, true); }, 1500); } });
    if (!dlg.open) dlg.showModal();
  };
}
