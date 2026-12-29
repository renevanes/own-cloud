import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "./fold.js";

const BEWAAR = "assistentZwevend";
export const zwevendAan = () => localStorage.getItem(BEWAAR) === "aan";
export function zetZwevend(aan) { if (aan) localStorage.setItem(BEWAAR, "aan"); else localStorage.removeItem(BEWAAR); document.body.classList.toggle("ai-zweef", aan); }

/**
 * De assistent vanaf elk scherm: met de knop rechtsboven, en wie dat bij Instellingen, Assistent aanzet ook met een icoon dat onderin zweeft. Het gesprek
 * komt over het huidige scherm heen: op de telefoon van onderaf (de terugknop sluit het), op de computer als vak aan de kant van de knop waar je naast door
 * kunt werken. Het is hetzelfde gesprek als op de pagina Assistent: de onderdelen verhuizen (assistent.js, verplaats). Opmaak: shared/zwevend.css.
 */
export function createZwevend({ assistent }) {
  const app = document.querySelector("#app"), boven = document.querySelector("#assistentKnop"), knop = document.createElement("button"), achter = document.createElement("div"), paneel = document.createElement("section"), vak = document.createElement("div");
  Object.assign(knop, { type: "button", id: "aiZweef", innerHTML: icoon("assistent") }); knop.setAttribute("aria-label", "Assistent openen");
  Object.assign(achter, { id: "aiAchter", hidden: true }); Object.assign(paneel, { id: "aiPaneel", hidden: true }); vak.className = "ai-vak";
  paneel.setAttribute("role", "dialog"); paneel.setAttribute("aria-label", "Assistent"); paneel.tabIndex = -1;
  const sluit = document.createElement("button"); Object.assign(sluit, { type: "button", className: "ghost icoonknop ai-sluit", innerHTML: icoon("sluit") }); sluit.setAttribute("aria-label", "Assistent sluiten");
  paneel.append(vak, sluit); app.append(knop); document.body.append(achter, paneel); zetZwevend(zwevendAan());

  const eigenStap = () => history.state?.venster === "aiPaneel";
  let van = boven;
  function open(e) {
    if (!paneel.hidden || !document.querySelector("#tab-assistent").hidden) return; // op zijn eigen pagina staat het gesprek er al
    van = e?.currentTarget ?? boven; paneel.classList.toggle("van-onder", van === knop);
    assistent.verplaats(vak); paneel.hidden = false;
    if (phoneScreen()) { achter.hidden = false; app.inert = true; history.pushState({ venster: "aiPaneel" }, ""); }
    paneel.focus({ preventScroll: true }); return assistent.toon();
  }
  function dicht() {
    if (paneel.hidden) return;
    const had = paneel.contains(document.activeElement);
    paneel.hidden = achter.hidden = true; app.inert = false; assistent.verplaats();
    if (had) van.focus({ preventScroll: true });
  }
  /** Sluiten en onze stap uit de geschiedenis halen; pas daarna mag er een ander scherm open. */
  async function weg() {
    if (eigenStap()) { const klaar = new Promise((r) => { window.addEventListener("popstate", r, { once: true }); }); history.back(); await klaar; }
    dicht();
  }
  knop.onclick = open; boven.onclick = (e) => (paneel.hidden ? open(e) : weg()); sluit.onclick = weg; achter.onclick = weg;
  paneel.addEventListener("keydown", (e) => { if (e.key === "Escape") weg(); });
  // Terug van een venster dat boven het gesprek openging (een afspraak aanpassen) houdt het gesprek open.
  window.addEventListener("popstate", () => { if (!achter.hidden && !eigenStap()) dicht(); });
  assistent.bijVerlaten(async () => { if (!achter.hidden) await weg(); });
  paneel.addEventListener("click", async (e) => { const a = e.target.closest("a[href^='#']"); if (!a) return; e.preventDefault(); await weg(); location.hash = a.getAttribute("href"); });
  // De eigen pagina gaat open terwijl het gesprek zweeft (computer), of je logt uit.
  document.addEventListener("assistentpagina", dicht);
  new MutationObserver(() => { if (app.hidden) dicht(); }).observe(app, { attributeFilter: ["hidden"] });
  return { open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createZwevend({ assistent: delen.assistent }) };
