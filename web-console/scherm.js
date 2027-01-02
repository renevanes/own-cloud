/** Welk scherm bij welk adres hoort, en het begin. */
import { $, api } from "./basis.js";
import { renderCreate } from "./beginnen.js";
import { renderBladProef, renderNieuwBlad } from "./blad.js";
import { renderDash } from "./dashboard.js";
import { renderRecover, renderRecoverDienst } from "./herstel.js";
import { renderHub } from "./hub.js";
import { alsKlant, neemUitnodiging, renderKlant, renderKlantStart, uitnodiging } from "./klant.js";
import { renderAanbiederCreate, renderLock, renderStart } from "./kluis.js";
import { renderOphalen } from "./ophalen.js";
import { renderTechniekDash } from "./techniek.js";
import { renderTechniekOphalen } from "./techniekophalen.js";
import { renderNakijken } from "./nakijken.js";
import { renderOpruimen } from "./opruimen.js";
import { renderOpslagMaken } from "./opslagmaken.js";
import { renderOpslot } from "./opslot.js";
import { aanbiederTimer, config, dienstTimer, LATER_STEPS, overstapTimer, state, STEPS, stepsFor, timer, zetConfig, zetState, zetSTEPS } from "./stand.js";
import { renderStep, stepKey } from "./stappen.js";
import { updateDienstLink } from "./terug.js";
import { renderVerder } from "./verder.js";
import { renderWachtwoorden } from "./wachtwoorden.js";

export async function boot() {
  // Eerst (hooguit anderhalve seconde) de lijst van aanbieders: dan weet de eerste stap of er een aanbieder antwoordt.
  await Promise.race([api("/api/aanbieders").catch(() => null), new Promise((r) => setTimeout(r, 1500))]);
  zetState(await api("/api/state"));
  render();
}

/** "#aanbieder" en "#aanbieder/<onderdeel>": aanbieder worden, of "Je dienst" met al zijn onderdelen. */
export const isDienstHash = (h) => h === "aanbieder" || h.startsWith("aanbieder/");

/** "#ophalen", of met het adres en de code erachter als je uit je cloud in de app komt. */
const isOphalen = (h) => h === "ophalen" || h.startsWith("ophalen/");
const isTechniek = (h) => h === "techniek" || h.startsWith("techniek/");

export async function render() {
  clearInterval(timer);
  clearTimeout(dienstTimer);
  clearInterval(aanbiederTimer);
  clearTimeout(overstapTimer);
  $("#lockBtn").hidden = !state.unlocked;
  const hash = location.hash.slice(1);
  if (!state.vault) {
    $("#dienstLink").hidden = true;
    // Ook vóór de kluis heeft elk scherm een eigen adres: dan werken terug en vooruit (en de terugknop van Android).
    if (isDienstHash(hash)) return renderAanbiederCreate();
    if (hash === "klant" || (!hash && uitnodiging())) return renderKlantStart();
    if (hash === "jij") return renderCreate();
    if (isOphalen(hash)) return renderOphalen(...hash.split("/").slice(1));
    if (isTechniek(hash)) return renderTechniekOphalen(...hash.split("/").slice(1));
    if (hash === "herstellen") return renderRecover();
    if (hash === "herstellen-dienst") return renderRecoverDienst();
    return renderStart();
  }
  if (!state.unlocked) { $("#dienstLink").hidden = true; return renderLock(); }
  zetConfig(await api("/api/config"));
  if (config.techniek) return renderTechniekDash();
  await neemUitnodiging();
  if (location.hash.slice(1) !== hash) return; // intussen naar een ander scherm: dat tekent zichzelf
  zetSTEPS(stepsFor(config));
  void updateDienstLink();
  if (hash === "wachtwoorden") return renderWachtwoorden();
  // De herstelsleutel bekijken of controleren (ook vanaf de herinnering op het overzicht).
  if (hash === "sleutelcontrole" || hash === "herstelsleutel") return stepKey(!!config.alleenDienst, hash === "sleutelcontrole" ? "check" : "show");
  if (hash === "nieuwblad") return renderNieuwBlad();
  if (hash === "bladproef") return renderBladProef();
  if (hash === "opslagmaken") return renderOpslagMaken();
  if (hash === "opslot") return renderOpslot();
  if (hash === "nakijken") return renderNakijken();
  if (hash === "opruimen") return renderOpruimen();
  if (hash === "verder") return renderVerder();
  if (isOphalen(hash)) return renderOphalen(...hash.split("/").slice(1));
  if (alsKlant()) return renderKlant();
  if (config.alleenDienst) {
    // Kluis alleen voor een Dienst: eerst de herstelsleutel, daarna "Je dienst". "#jij": toch een eigen cloud erbij.
    if (state.step === "sleutel") return stepKey(true);
    if (hash === "jij") return renderCreate(true);
    return renderHub(isDienstHash(hash) ? hash : "aanbieder");
  }
  if (isDienstHash(hash)) return renderHub(hash);
  const known = (h) => STEPS.some((s) => s.id === h) || LATER_STEPS.includes(h);
  if (state.done && !known(hash)) return renderDash();
  renderStep(known(hash) ? hash : STEPS.some((s) => s.id === state.step) ? state.step : state.step === "domein" || state.step === "mail" ? "starten" : state.step ?? "sleutel");
}
