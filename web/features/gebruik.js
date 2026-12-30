/** Waarvoor je je cloud gebruikt (src/gebruik): dat zet de apps aan die erbij horen. Alleen voor de eigenaar. Een losse app kies je bij Meer. */
import { melding } from "./melding.js";

const SOORT = {
  alleen: ["Alleen", "Voor jezelf."],
  gezin: ["Gezin", "Samen thuis, ook met kinderen."],
  vereniging: ["Vereniging", "Een club of stichting, met leden en een bestuur."],
  zelfstandige: ["Zelfstandige", "Werk en privé, met klanten en uren."],
  bedrijf: ["Bedrijf", "Samen met collega's."],
};

function maak({ api, esc, me, section }) {
  const root = section("gebruik", "Soort gebruik");
  let bezig = false;

  function teken(d) {
    const aan = d.delen.filter((o) => o.aan).map((o) => o.naam);
    root.innerHTML = `<h2>Soort gebruik</h2><p class="muted">Je keuze zet de apps aan die erbij horen. Later wijzigen kan altijd; er gaat niets weg.</p>
      <form>${Object.entries(SOORT).map(([k, [naam, uitleg]]) => `<label class="check"><input type="radio" name="soort" value="${k}" ${k === d.soort ? "checked" : ""}><span><b>${naam}</b><small class="muted" style="display:block">${uitleg}</small></span></label>`).join("")}</form>
      ${d.delen.length ? `<p class="muted">${aan.length ? `${esc(`Nu staat aan: ${aan.join(", ")}.`)} ` : ""}<a href="#meer">Apps kiezen bij Meer</a></p>` : ""}
      <label class="switch"><input type="checkbox" role="switch" data-proef ${d.proef ? "checked" : ""}><span>Ook proefapps bij Meer<small>Die werken, maar kunnen nog veranderen.</small></span></label>`;
    // De rest van de app kijkt hiernaar, bijvoorbeeld het menu.
    Object.assign(me(), { gebruik: d.soort, onderdelen: d.onderdelen });
  }
  async function laad() {
    try { teken(await api("/api/gebruik")); } catch (err) { root.innerHTML = `<h2>Soort gebruik</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  root.addEventListener("change", async (e) => {
    if (bezig) return;
    bezig = true;
    const proef = "proef" in e.target.dataset; root.querySelectorAll("input").forEach((i) => { i.disabled = true; });
    try {
      if (proef) { await api("/api/uitbreidingen", { method: "PUT", body: { proef: e.target.checked } }); await laad(); } else teken(await api("/api/gebruik", { method: "PUT", body: { soort: e.target.value } }));
      root.querySelector(proef ? "[data-proef]" : "[name=soort]:checked")?.focus(); melding("Opgeslagen.");
    } catch (err) { melding(err.message); await laad(); } finally { bezig = false; }
  });
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "gebruik") d.show(); } };
