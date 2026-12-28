import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "./fold.js";

/** Wat de knop meteen doet op een scherm: het icoon, de naam en de knop van dat scherm zelf. Is die er nu niet, dan komt het vel. */
const HIER = {
  mail: ["schrijf", "Nieuw bericht", "#composeFab"], agenda: ["plus", "Afspraak maken", "#newEvent"], notities: ["plus", "Nieuwe notitie", "#notesNew"],
  fotos: ["upload", "Foto's uploaden", "#uploadInput"], bestanden: ["upload", "Bestanden uploaden", "#filesInput"],
};

/**
 * De ronde plusknop naast de balk op de telefoon: vanaf elk scherm iets nieuws maken, of de assistent iets vragen. Bovenin staat het veld van
 * Vandaag (snel.js): typ "morgen 15 uur tandarts" en het staat in je agenda. Dat veld verhuist hierheen zolang het vel open is, dus er is er maar één.
 * Heeft een scherm zelf iets om te maken, zoals een bericht in Mail, dan doet de knop dat meteen, en opent het vel als je hem lang indrukt. Of hij er is, bepaalt de skin (shared/mozaiek.css); zonder blijft alles op zijn eigen scherm.
 */
function createPlus({ agenda, metTerugknop }, delen) {
  const $ = (s) => document.querySelector(s), form = $("#snelForm"), veld = form.elements.zin, uitleg = $("#snelUitleg"), thuis = form.parentElement;
  const knop = document.createElement("button"), dlg = document.createElement("dialog"); let hier = null;
  Object.assign(knop, { type: "button", id: "plusKnop", className: "primary" }); $("#app > .topbar").append(knop);
  Object.assign(dlg, { id: "plusDlg", className: "dlg", tabIndex: -1, autofocus: true }); dlg.setAttribute("aria-label", "Iets nieuws");

  /** Naam, icoon en wat er gebeurt. Een bestand kiezen mag alleen meteen na een tik, dus dat gaat voor het andere scherm uit. */
  const KEUZES = {
    bericht: ["Bericht", "mail", () => $("#composeFab").click()],
    afspraak: ["Afspraak", "agenda", () => agenda.nieuw({})],
    taak: ["Taak", "taken", async () => metTerugknop(await delen.taken.open({ titel: "" }))],
    notitie: ["Notitie", "notitie", () => { location.hash = "notities/nieuw"; }],
    foto: ["Foto", "foto", () => { location.hash = "fotos"; $("#uploadInput").click(); }],
    bestand: ["Bestand", "map", () => { location.hash = "bestanden"; $("#filesInput").click(); }],
    scan: ["Scannen", "scan", () => $("#filesScan").click()],
    vraag: ["Assistent", "assistent", () => delen.zwevend.open()],
  };
  dlg.innerHTML = `<div class="plus-veld"></div><button type="button" class="ghost" data-vraag hidden>${icoon("assistent")}Vraag het de assistent</button>
    <div class="menu-apps plus-raster">${Object.entries(KEUZES).map(([id, [naam, ic]]) => `<button type="button" data-geen-icoon data-nieuw="${id}"><span class="tegel">${icoon(ic)}</span>${naam}</button>`).join("")}</div>`;
  document.body.append(dlg);

  function open() {
    if (dlg.open) return;
    dlg.querySelector(".plus-veld").append(form, uitleg); bij(); dlg.showModal(); dlg.focus(); metTerugknop(dlg); // niet meteen het toetsenbord
  }
  dlg.addEventListener("close", () => thuis.append(form, uitleg));
  /** Sluiten en de stap van dit venster uit de geschiedenis halen; pas daarna mag er een ander scherm of venster open. */
  const dicht = () => new Promise((klaar) => { addEventListener("popstate", () => klaar(), { once: true }); dlg.close(); });
  const bij = () => { dlg.querySelector("[data-vraag]").hidden = !veld.value.trim(); dlg.querySelector(".plus-raster").hidden = !!veld.value.trim(); };
  form.addEventListener("input", bij); form.addEventListener("reset", () => setTimeout(bij)); form.addEventListener("toegevoegd", () => dlg.open && dlg.close());
  dlg.addEventListener("click", async (e) => {
    if (e.target === dlg) return dlg.close(); // naast het vel
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.nieuw) { await dicht(); await KEUZES[b.dataset.nieuw][2](); }
    if ("vraag" in b.dataset) { const tekst = veld.value.trim(); form.reset(); await dicht(); await delen.zwevend.open(tekst); }
  });
  // Eerst aanpassen opent een ander venster: dit gaat dan eerst dicht.
  dlg.addEventListener("click", async (e) => { if (!e.target.closest("[data-aanpassen]")) return; e.stopPropagation(); await dicht(); delen.vandaag.pasAan(); }, true);
  knop.onclick = () => { const eigen = hier && $(hier[2]); if (eigen && !eigen.disabled && !eigen.closest("label[hidden]") && (eigen.type === "file" || !eigen.hidden)) eigen.click(); else open(); };
  knop.addEventListener("contextmenu", (e) => { e.preventDefault(); open(); }); // lang indrukken

  return {
    /** Je ging naar een ander scherm. */
    open(tab) {
      hier = HIER[tab]; const [ic, naam] = hier ?? ["plus", "Iets nieuws"]; knop.toggleAttribute("data-hier", !!hier);
      knop.innerHTML = icoon(ic); knop.title = naam; knop.setAttribute("aria-label", naam);
    },
    /** De plusknop van een widget: het vel als dat er is, en anders het veld op Vandaag. */
    vanWidget() { if (phoneScreen() && knop.getClientRects().length) open(); else veld.focus(); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createPlus };
