/**
 * Versies en bijwerken, op één plek. De app en de cloud hebben hetzelfde versienummer, dus is er ook maar één melding:
 * een smalle strook onderin met "Versie X staat klaar" en één knop. Die knop haalt de nieuwe app op, of ververst de pagina
 * als alleen de cloud nieuwer is. De versie zelf staat klein onderaan Meer, onderaan de balk op de computer en bij het inloggen.
 *
 * De app geeft de stand van het ophalen door als { versie, fase, procent } (UpdateStand.java); een oudere app doet dat niet.
 */
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

const LANG = 15 * 60_000, NOG_EENS = 10 * 60_000;

/** Is versie a nieuwer dan b? "1.120" is nieuwer dan "1.99"; wat na het nummer staat (-dev) telt niet. */
export function nieuwer(a, b) {
  const deel = (v) => /^\d+(\.\d+)*/.exec(v ?? "")?.[0].split(".").map(Number);
  const x = deel(a), y = deel(b);
  if (!x || !y) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

function maak({ esc }) {
  const strook = document.createElement("div");
  strook.id = "bijwerkBalk"; strook.className = "bijwerk-balk"; strook.hidden = true;
  document.querySelector("#app").append(strook);
  const telefoon = window.EigenPhone ?? null;
  /** app: versie van de app; appKlaar: de nieuwere die klaarstaat; voortgang: hoe ver het ophalen is. */
  let app = null, appKlaar = null, voortgang = null, magInstalleren = true, zelfKijken = false;
  /** Van de cloud: geladen hoort bij deze pagina, nu is wat hij draait. */
  let geladen = null, nu = null;
  /** De cloud werkt zichzelf bij: "bezig" of "weg" (start opnieuw op). */
  let cloud = { stand: null, sinds: 0 };
  let later = null, getikt = false, gevraagd = { versie: null, om: 0 };

  const APP = {
    ophalen: (p) => `Nieuwe versie van de app ophalen: ${p}%`,
    wacht: (p) => `Even geen verbinding. Het ophalen van de nieuwe app gaat zo verder bij ${p}%.`,
    wifi: (p) => `De nieuwe app wacht op wifi. ${p}% is binnen.`,
    later: (p) => `Het ophalen van de nieuwe app gaat straks verder. ${p}% is binnen.`,
    half: (p) => `De nieuwe app is nog niet helemaal binnen: ${p}%.`,
    installeren: () => "De nieuwe app wordt geïnstalleerd. De app sluit zo even.",
  };
  const CLOUD = {
    bezig: () => "Je cloud wordt bijgewerkt. Een scherm kan zo even niet laden.",
    weg: () => "Je cloud start opnieuw op met de nieuwe versie. Dat duurt meestal een minuut.",
  };

  function leesApp() {
    let i = null;
    try { i = JSON.parse(telefoon?.info() ?? "null"); } catch { /* geen of een oudere app */ }
    if (!i?.version) return;
    const s = i.updates?.status;
    app = i.version; appKlaar = nieuwer(s?.available, app) ? s.available : null;
    voortgang = s?.voortgang ?? null; magInstalleren = s?.canInstall !== false; zelfKijken = !!i.updates?.on;
  }
  /** Wat er klaarstaat, voor de app of anders voor de pagina. */
  const klaar = () => (appKlaar ? { versie: nieuwer(nu, appKlaar) ? nu : appKlaar, app: true } : geladen && nu !== geladen ? { versie: nu, app: false } : null);

  function teken() {
    const delen = [], k = klaar(), bezig = voortgang && APP[voortgang.fase];
    if (cloud.stand) delen.push(`<div role="status"><span>${CLOUD[cloud.stand]()}</span></div>`);
    if (bezig) {
      const p = Math.max(0, Math.min(100, Math.round(Number(voortgang.procent) || 0))), rust = ["wifi", "later", "half"].includes(voortgang.fase);
      delen.push(`<div><span>${bezig(p)}</span>${rust ? `<button type="button" class="ghost" data-bijwerken>Nu verder</button>` : ""}<progress max="100" ${voortgang.fase === "installeren" ? "" : `value="${p}"`} aria-label="Voortgang van het bijwerken"></progress></div>`);
    } else if (k && !cloud.stand && later !== k.versie) {
      delen.push(`<div role="status"><span>Versie ${esc(k.versie)} staat klaar.${k.app && !magInstalleren ? " <small>Android vraagt één keer om toestemming.</small>" : ""}</span><button type="button" class="primary" data-bijwerken ${getikt ? "disabled" : ""}>${getikt ? "Bezig…" : "Bijwerken"}</button><button type="button" class="ghost icoonknop" data-later aria-label="Later">${icoon("sluit")}</button></div>`);
    }
    strook.innerHTML = delen.join(""); strook.hidden = !delen.length;
    for (const el of document.querySelectorAll("[data-versies]")) {
      el.hidden = !nu && !app;
      el.classList.toggle("nieuw", !!k);
      const los = app && nu && (nieuwer(app, nu) || nieuwer(nu, app));
      el.innerHTML = los ? `<span>App <b>${esc(app)}</b></span> <span>Cloud <b>${esc(nu)}</b></span>` : `<span>Versie <b>${esc(nu ?? app)}</b></span>`;
      el.title = k ? `Versie ${k.versie} staat klaar.` : "";
    }
  }
  strook.addEventListener("click", (e) => {
    if (e.target.closest("[data-later]")) { later = klaar()?.versie; return teken(); }
    if (!e.target.closest("[data-bijwerken]")) return;
    if (!voortgang && !klaar()?.app) return location.reload();
    getikt = magInstalleren; teken();
    if (voortgang) strook.querySelector("[data-bijwerken]")?.setAttribute("disabled", "");
    telefoon.installUpdate();
  });
  window.addEventListener("eigenphone", ({ detail: d }) => {
    if (!["updateStand", "update", "changed"].includes(d?.type)) return;
    leesApp();
    if (d.type === "updateStand") { voortgang = d.voortgang; getikt = false; }
    if (d.type === "update" && !d.installing) {
      if (getikt && d.error) melding(d.error);
      getikt = false;
    }
    teken();
  });

  leesApp(); teken();

  return {
    /** De versie van de cloud, zoals de server die net noemde. */
    versie(v) {
      if (v) { geladen ??= v; nu = v; }
      leesApp();
      // De cloud is al verder dan wat de app weet: laat de app meteen kijken in plaats van op zijn eigen moment.
      if (zelfKijken && nieuwer(nu, app) && nieuwer(nu, appKlaar ?? app) && (gevraagd.versie !== nu || Date.now() - gevraagd.om > NOG_EENS)) {
        gevraagd = { versie: nu, om: Date.now() };
        telefoon.checkUpdate?.();
      }
      teken();
    },
    /** Wat de cloud nu draait. */
    nu: () => nu,
    /**
     * Na elke blik op de cloud: info van /api/login/info, of null als hij niet antwoordt. Geeft true als het de moeite
     * waard is om over een paar tellen weer te kijken.
     */
    cloud(info) {
      const was = cloud.stand;
      if (info?.bijwerken) cloud = { stand: "bezig", sinds: was ? cloud.sinds : Date.now() };
      else if (was) cloud.stand = info || Date.now() - cloud.sinds > LANG ? null : "weg"; // duurt het te lang, dan is er iets anders aan de hand
      if (cloud.stand !== was) teken();
      return !!cloud.stand;
    },
  };
}

export const onderdeel = { maak };
