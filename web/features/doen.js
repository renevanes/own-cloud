import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

const ICOON = { cloud: "wolk", veilig: "beveiligd", over: "verhuis", mij: "instellingen" };

/**
 * Wat moet er nog: alles wat openstaat bij Gezondheid, de Veiligheidscheck en het overstappen in één lijst (src/doen.ts). Op
 * Vandaag staat er één knopje bovenaan, en alleen als er iets is.
 */
function maak({ api, esc, section }) {
  const root = section("doen", "Wat moet er nog"), regel = document.querySelector("#dagDoen"), kaart = document.querySelector("#dagInrichten");
  let info = null;

  const punt = (d) => `<li><a class="meer-row" href="#${d.naar.includes("/") ? "" : "instellingen/"}${esc(d.naar)}"><span class="tegel">${icoon(ICOON[d.soort] ?? "taken")}</span><span class="grow">${esc(d.titel)}<small>${esc(d.uitleg)}</small></span>${d.weg ? "" : icoon("rechts", "chev")}</a>${d.weg ? `<button type="button" class="ghost icoonknop" data-weg="${esc(d.id)}" title="Van de lijst halen" aria-label="Van de lijst halen">${icoon("sluit")}</button>` : ""}</li>`;
  function teken() {
    // Problemen met de cloud hebben op Vandaag al hun eigen balk bovenaan, en je werkomgeving instellen een kaart.
    const n = info.items.filter((d) => !["cloud:fout", "mij:inrichten"].includes(d.id)).length, stel = info.items.find((d) => d.id === "mij:inrichten");
    kaart.hidden = !stel; kaart.innerHTML = stel ? `<span class="tegel">${icoon("instellingen")}</span><a class="grow" href="#instellingen/inrichten"><b>${esc(stel.titel)}</b><small>${esc(stel.uitleg)}</small></a><button type="button" class="ghost icoonknop" title="Niet meer tonen" aria-label="Niet meer tonen">${icoon("sluit")}</button>` : "";
    regel.hidden = !n; regel.innerHTML = n ? `${icoon("taken")}<b>${n}</b><span>te doen</span>` : "";
    regel.title = n === 1 ? "Er is nog één ding te doen" : `Er zijn nog ${n} dingen te doen`; regel.setAttribute("aria-label", `${n} te doen`);
    root.innerHTML = `<h2>Wat moet er nog</h2>${info.items.length ? `<ul class="meer-group doen-lijst">${info.items.map(punt).join("")}</ul>` : `<p>Je bent helemaal bij.</p>`}
      ${info.eraf ? `<button type="button" class="linkknop" data-geen-icoon data-terug>Toon weer wat je van de lijst haalde</button>` : ""}`;
  }
  async function laad() { info = await api("/api/doen"); teken(); }
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-weg], [data-terug]"); if (!b) return;
    b.disabled = true;
    try { info = await api("/api/doen/weg", { method: "PUT", body: b.dataset.weg ? { id: b.dataset.weg } : {} }); teken(); } catch (err) { b.disabled = false; melding(err.message); }
  });
  kaart.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    b.disabled = true;
    try { info = await api("/api/doen/weg", { method: "PUT", body: { id: "mij:inrichten" } }); teken(); dispatchEvent(new Event("resize")); melding("Je vindt dit terug bij Instellingen."); } catch (err) { b.disabled = false; melding(err.message); }
  });
  return {
    /** Het knopje en de kaart op Vandaag. Lukt het niet (oude server, geen verbinding), dan staat hij er gewoon niet. */
    bij: () => laad().catch(() => { regel.hidden = kaart.hidden = true; }),
    async show() { if (!info) root.innerHTML = "<h2>Wat moet er nog</h2><p>Bezig met laden…</p>"; try { await laad(); } catch (e) { root.innerHTML = `<h2>Wat moet er nog</h2><p class="error" role="alert">${esc(e.message)}</p>`; } },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "doen") d.show(); } };
