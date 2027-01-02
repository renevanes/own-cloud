/** Van het ene onderdeel naar het andere. */
import { magNiet } from "/shared/mag.js";
import { melding } from "../features/melding.js";
import { initAgenda, loadCalendar } from "./agenda.js";
import { $, $$ } from "./basis.js";
import { albumNr } from "../features/cloudalbums.js";
import { initPhotos, ph, showAlbum } from "./fotos.js";
import { me, opentZo } from "./inloggen.js";
import { initSettings, showSettings } from "./instellingen.js";
import { initMail, mail } from "./mail.js";
import { features } from "./onderdelen.js";
import { initNodes } from "./servers.js";

export const loaded = {};
const TABS = ["vandaag", "meldingen", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "contacten", "thuis", "werk", "nodes", "meer", "instellingen", "zoeken", "assistent", "deel"];
/** Adressen van voor 28 december 2026, toen Instellingen nog onder Meer hing: in oude meldingen, links en de app. */
const VERHUISD = { "instellingen/meer": "instellingen", "instellingen/voorkeuren": "instellingen", "instellingen/uitbreidingen": "meer", "instellingen/apps": "meer/anderen" };
/** De knop van het scherm waar je bent, ook voor een schermlezer. */
function wijs(knop, hier) { knop.classList.toggle("active", hier); if (hier) knop.setAttribute("aria-current", "page"); else knop.removeAttribute("aria-current"); }
export function switchTab(target) {
  target = VERHUISD[target] ?? target;
  let [tab, sub] = String(target).split("/");
  if (!TABS.includes(tab)) tab = "vandaag";
  // Een app die je niet hebt: laat zien wat hij doet, met de knop om hem toe te voegen. Voor het inloggen is dat nog niet bekend.
  if (tab === "deel" && me && !me.onderdelen?.includes(sub)) tab = "meer";
  if (me && ["thuis", "werk"].includes(tab) && $(`.tabs [data-tab="${tab}"]`).hidden) [tab, sub] = ["meer", tab];
  if (tab === "nodes" && me && !me.owner) [tab, sub] = ["instellingen", ""]; // servers zijn van de eigenaar
  if (["meldingen", "thuis", "werk", "deel", "bestanden"].includes(tab)) sub = String(target).slice(tab.length + 1); // kan zelf een pad zijn, zoals agenda/12/1766…
  if (me && magNiet(me, `app-${tab}`)) { [tab, sub] = ["meer", ""]; melding("Deze app staat voor jou uit. De eigenaar van de cloud kan dat veranderen."); }
  const wie = tab === "instellingen" && sub === "rechten" ? String(target).split("/")[2] : ""; // #instellingen/rechten/12: het venster van die persoon of groep
  const album = tab === "fotos" && sub === "album" ? albumNr(String(target).split("/")[2] ?? "") : 0; if (tab === "fotos") sub = ""; // #fotos/album/12, vanuit zoeken of een melding
  if (tab !== "deel") features.uitbreidingen.leave();
  if (tab !== "taken" && loaded.taken) features.taken.leave();
  if (tab !== "notities" && loaded.notities) features.notities.leave(); // wat je net typte nog bewaren
  // Staat een stuk van een scherm zelf in de balk (Boodschappen, Facturen), dan licht die knop op en niet die van het hele scherm.
  const stuk = `${tab}-${String(sub ?? "").split("/")[0]}`, eigen = tab === "deel" || $$(".tabs button:not(.uit-balk)").some((b) => b.dataset.tab === stuk);
  $$(".tabs button").forEach((b) => wijs(b, b.dataset.tab === (eigen ? stuk : tab)));
  $$(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + tab));
  // Bij Instellingen kan er één ding open staan, zoals een server: #instellingen/onderdelen/<kenmerk>. Het scherm leest dat zelf uit het adres.
  const ding = tab === "instellingen" && String(target).startsWith(`${tab}/${sub}/`) ? String(target).slice(tab.length + 1 + sub.length) : "";
  const adres = "#" + tab + (sub ? "/" + sub + ding : ""); if (location.hash !== adres || history.state) history.replaceState(null, "", adres);
  features.terug.open(location.hash);
  if (!loaded[tab]) {
    loaded[tab] = true;
    // Alleen deze onderdelen laden iets de eerste keer dat je ze opent; de rest doet dat elke keer in show().
    const eerste = new Map(Object.entries({ mail: initMail, agenda: initAgenda, fotos: initPhotos, contacten: features.contacts.load, nodes: initNodes, instellingen: initSettings })).get(tab);
    if (typeof eerste === "function") eerste();
  }
  if (album) showAlbum(album).then(() => { if (!ph.album) melding("Dit album is er niet meer."); });
  features.opbouw.open(tab); features.verversen.open(tab); features.cijfers.open(tab, sub);
  if (tab === "instellingen") showSettings(sub || "begin"); if (wie) features.rechten.open(wie);
  features.bovenbalk.open(tab); features.appmenu.open(tab); features.vantelefoon.open(tab); features.verband.open(tab);
  wijs($("#zoekKnop"), tab === "zoeken");
  wijs($("#belKnop"), tab === "meldingen");
  wijs($("#assistentKnop"), tab === "assistent");
  wijs($("#kopTandwiel"), tab === "instellingen");
  if (tab === "zoeken") features.zoeken.show();
  if (tab === "deel") return features.uitbreidingen.show(sub);
  if (mail.vanZoeken) { mail.vanZoeken = false; $("#tab-mail").classList.remove("reading"); }
  if (["vandaag", "meldingen", "bestanden", "taken", "notities", "assistent", "thuis", "werk", "meer"].includes(tab)) return features[tab].show(sub);
}

/** Kondigde de browser een ander adres aan (popstate, meteen) waarvan het bericht (hashchange, even later) nog moet komen? En welk adres staat er dan al open? */
let onderweg = false, alOpen = "";
/** Het eerste scherm, als we weten wie je bent. Ging je net hiervoor ergens heen, dan is dit dat al: het bericht dat nog komt zou het nog eens tekenen, over wat je intussen koos of typte heen. */
export function openEerste(target) {
  switchTab(target);
  if (onderweg) { alOpen = location.hash; setTimeout(() => { alOpen = ""; }, 1000); }
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startTabs() {
  window.addEventListener("popstate", () => { onderweg = true; });
  // Weten we nog niet wie je bent, dan opent boot() straks waar je heen wilt: anders tekent dat scherm zich zonder je eigen keuzes.
  window.addEventListener("hashchange", () => { const h = location.hash.slice(1), al = alOpen; onderweg = false; alOpen = ""; if (al && al === location.hash) return; if (me && !opentZo && TABS.includes(h.split("/")[0])) switchTab(h); });
  // Andere klok of eerste weekdag gekozen: de agenda meteen opnieuw tekenen (als hij al geladen is).
  window.addEventListener("weergave", () => { if (loaded.agenda) loadCalendar().catch(() => {}); });
  $$(".tabs button").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
}
