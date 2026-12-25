/** Waarvoor je je cloud gebruikt, en welke onderdelen aan staan (src/gebruik). Alleen voor de eigenaar; het geldt voor iedereen in de cloud. */
import { melding } from "./melding.js";

const SOORT = {
  alleen: ["Alleen", "Voor jezelf."],
  gezin: ["Gezin", "Samen thuis, ook met kinderen."],
  zelfstandige: ["Zelfstandige", "Werk en privé, met klanten en uren."],
  bedrijf: ["Bedrijf", "Samen met collega's."],
};

function maak({ api, esc, me, section }) {
  const root = section("gebruik", "Soort gebruik");
  let bezig = false;

  function teken(d) {
    root.innerHTML = `<h2>Soort gebruik</h2><p class="muted">Je keuze zet de onderdelen aan die erbij horen. Later wijzigen kan altijd; er gaat niets weg.</p>
      <form>${Object.entries(SOORT).map(([k, [naam, uitleg]]) => `<label class="check"><input type="radio" name="soort" value="${k}" ${k === d.soort ? "checked" : ""}><span><b>${naam}</b><small class="muted" style="display:block">${uitleg}</small></span></label>`).join("")}</form>
      ${d.delen.length ? `<h3>Onderdelen</h3><p class="muted">Wat uit staat, ziet niemand in je cloud.</p>${d.delen.map((o) => `<label class="check"><input type="checkbox" data-deel="${esc(o.id)}" ${o.aan ? "checked" : ""} ${o.inPakket ? "" : "disabled"}><span><b>${esc(o.naam)}</b><small class="muted" style="display:block">${esc(o.uitleg)}${o.inPakket ? "" : " Dit zit niet in je pakket."}</small></span></label>`).join("")}` : ""}`;
    // De rest van de app kijkt hiernaar, bijvoorbeeld het menu.
    Object.assign(me(), { gebruik: d.soort, onderdelen: d.delen.filter((o) => o.aan).map((o) => o.id) });
  }
  async function laad() {
    try { teken(await api("/api/gebruik")); } catch (err) { root.innerHTML = `<h2>Soort gebruik</h2><p class="error">${esc(err.message)}</p>`; }
  }
  root.addEventListener("change", async (e) => {
    if (bezig) return;
    bezig = true;
    const t = e.target, body = t.name === "soort" ? { soort: t.value } : { onderdelen: { [t.dataset.deel]: t.checked } };
    root.querySelectorAll("input").forEach((i) => { i.disabled = true; });
    try { teken(await api("/api/gebruik", { method: "PUT", body })); melding("Opgeslagen."); } catch (err) { melding(err.message); await laad(); } finally { bezig = false; }
  });
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "gebruik") d.show(); } };
