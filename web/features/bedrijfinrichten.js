import { icoon } from "/shared/iconen.js";

/** Je bedrijf inrichten (src/bedrijfinrichten.ts): de stappen, wat al klaar is, en overslaan wat je niet nodig hebt. Alleen voor de eigenaar. */
function maak({ api, esc, section }) {
  const root = section("bedrijfinrichten", "Je bedrijf inrichten");
  const rij = (s) => `<li><a class="meer-row" href="#${esc(s.naar)}"><span class="tegel">${icoon(s.klaar ? "goed" : s.icoon)}</span><span class="grow">${esc(s.naam)}<small>${s.klaar ? "Klaar" : esc(s.uitleg)}</small></span>${s.klaar ? icoon("rechts", "chev") : ""}</a>${s.klaar ? "" : `<button type="button" class="ghost icoonknop" data-over="${esc(s.id)}" title="Overslaan" aria-label="${esc(s.naam)} overslaan">${icoon("sluit")}</button>`}</li>`;
  function teken({ stappen, wachtOp }) {
    const open = stappen.filter((s) => !s.klaar && !s.over), klaar = stappen.filter((s) => s.klaar), over = stappen.filter((s) => s.over);
    root.innerHTML = `<h2>Je bedrijf inrichten</h2><p class="muted">${open.length ? (open.length === 1 ? "Nog één stap. De volgorde maakt niet uit." : `Nog ${open.length} stappen. De volgorde maakt niet uit.`) : "Alles staat klaar."}</p>
      ${open.length ? `<ul class="meer-group doen-lijst">${open.map(rij).join("")}</ul>` : ""}
      ${wachtOp ? `<p class="muted">${wachtOp === 1 ? "Eén persoon heeft de uitnodiging nog niet gebruikt." : `${wachtOp} mensen hebben hun uitnodiging nog niet gebruikt.`} <a href="#instellingen/gebruikers">Bekijken</a></p>` : ""}
      ${klaar.length ? `<details class="fold"><summary>Klaar<span class="fold-state">${klaar.length}</span></summary><ul class="meer-group">${klaar.map(rij).join("")}</ul></details>` : ""}
      ${over.length ? `<details class="fold"><summary>Overgeslagen<span class="fold-state">${over.length}</span></summary><ul class="feature-list">${over.map((s) => `<li><span class="grow">${esc(s.naam)}</span><button type="button" class="ghost" data-toch="${esc(s.id)}">Toch doen</button></li>`).join("")}</ul></details>` : ""}`;
  }
  const fout = (err) => { root.innerHTML = `<h2>Je bedrijf inrichten</h2><p class="error" role="alert">${esc(err.message)}</p>`; };
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-over], [data-toch]"); if (!b) return; b.disabled = true;
    try { teken(await api("/api/bedrijf-inrichten", { method: "PUT", body: { id: b.dataset.over ?? b.dataset.toch, over: !!b.dataset.over } })); } catch (err) { fout(err); }
  });
  return { async show() { try { teken(await api("/api/bedrijf-inrichten")); } catch (err) { fout(err); } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "bedrijfinrichten") d.show(); } };
