/**
 * Versies en bijwerken, op één plek. De app en de cloud hebben hetzelfde versienummer, dus is er ook maar één melding:
 * een smalle strook onderin met "Versie X staat klaar" en één knop. Die knop haalt de nieuwe app op, of ververst de pagina
 * als alleen de cloud nieuwer is. De versie zelf staat klein onderaan Instellingen, onderaan de balk op de computer en bij het inloggen.
 *
 * De app geeft de stand van het ophalen door als { versie, fase, procent } (UpdateStand.java); een oudere app doet dat niet.
 * Weigert de telefoon de nieuwe versie, dan zegt de strook dat, met wat je kunt doen (shared/updateweigering.js).
 */
import { icoon } from "/shared/iconen.js";
import { houdtTegen, toonWeigering, weigering, weigerZin } from "/shared/updateweigering.js";
import { tijd } from "/shared/weergave.js";
import { melding } from "./melding.js";
import { duurt } from "./voortgang.js";

const MINUUT = 60_000, NOG_EENS = 10 * MINUUT;
/** Zo lang mag een server wegblijven voordat we zeggen dat het te lang duurt, en daarna kijken we minder vaak. */
const WEG_LANG = 3 * MINUUT, RUSTIG_AAN = 15 * MINUUT;
/** Dat Google de app tegenhoudt kan weken duren. Heb je het weggetikt, dan zegt de strook het pas na een week weer. Dit gaat over de app zelf en staat dus
 *  gewoon in localStorage: shared/lade.js zou bij het inloggen, vóór er iets van je cloud is, al een sleutel op de telefoon maken. */
const TEGEN = "bijwerken.tegengehouden", WEEK = 7 * 24 * 60 * MINUUT;
const lees = () => { try { return Number(localStorage.getItem(TEGEN)) || 0; } catch { return 0; } };
const minuten = (ms) => { const m = Math.max(1, Math.round(ms / MINUUT)); return m === 1 ? "1 minuut" : `${m} minuten`; };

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
  /** geweigerd: waarom de telefoon die nieuwere niet aannam, of null. stilTot: zo lang zegt de strook daar niets over. zelf: jij tikte op bijwerken, dus je hoort hoe het afliep. */
  let geweigerd = null, stilTot = lees(), zelf = false;
  /** Van de cloud: geladen hoort bij deze pagina, nu is wat hij draait. */
  let geladen = null, nu = null;
  /**
   * De cloud werkt zichzelf bij. stand: "bezig", "weg" (antwoordt nu niet) of "gestopt" (het lukte niet). info: hoe ver hij is
   * (src/cluster/bijwerkstand.ts), sinds: wanneer het begon, gezien: het laatste antwoord.
   */
  let cloud = { stand: null, info: null, sinds: 0, gezien: 0 };
  let open = false, verborgen = null, getekend = "";
  let later = null, getikt = false, gevraagd = { versie: null, om: 0 };

  const APP = {
    ophalen: (p) => `Nieuwe versie van de app ophalen: ${p}%`,
    wacht: (p) => `Even geen verbinding. Het ophalen van de nieuwe app gaat zo verder bij ${p}%.`,
    wifi: (p) => `De nieuwe app wacht op wifi. ${p}% is binnen.`,
    later: (p) => `Het ophalen van de nieuwe app gaat straks verder. ${p}% is binnen.`,
    half: (p) => `De nieuwe app is nog niet helemaal binnen: ${p}%.`,
    installeren: () => "De nieuwe app wordt geïnstalleerd. De app sluit zo even.",
  };
  const traag = () => Date.now() - cloud.sinds > Math.max(15 * MINUUT, 2 * (cloud.info?.meestal ?? 0));
  const wegLang = () => Date.now() - cloud.gezien > WEG_LANG;
  /** In één zin: wat er gebeurt, en of je door kunt. */
  function cloudZin() {
    const i = cloud.info, v = esc(i?.versie ?? "");
    if (cloud.stand === "gestopt") return `Je cloud kon versie ${v} niet installeren. Hij werkt gewoon door op versie ${esc(nu)}.`;
    if (cloud.stand === "weg") return wegLang() ? `Je cloud antwoordt al ${minuten(Date.now() - cloud.gezien)} niet. De app blijft het proberen.` : "Je cloud antwoordt heel even niet, want hij start opnieuw op. Dat duurt meestal een minuut.";
    if (!i?.versie) return "Je cloud wordt bijgewerkt. Je kunt hem gewoon gebruiken.";
    if (traag()) return `Versie ${v} installeren duurt langer dan normaal. Je cloud werkt wel.`;
    if (!i.reserve) return `Je cloud installeert versie ${v}. Hij kan zo een paar minuten weg zijn.`;
    if (i.nog && !i.terug) return `Je cloud installeert versie ${v}, nog ongeveer ${duurt(i.nog)}. Je kunt gewoon doorwerken.`;
    return i.terug ? `Je cloud gaat terug naar versie ${v}. Je kunt gewoon doorwerken.` : `Je cloud installeert versie ${v}. Je kunt gewoon doorwerken.`;
  }
  /** De details: is hij bereikbaar, hoe ver is hij, hoe lang nog, en wat moet je doen. */
  function cloudDetails() {
    const i = cloud.info, weg = cloud.stand === "weg", duur = Date.now() - cloud.sinds, rij = (naam, wat) => `<dt>${naam}</dt><dd>${wat}</dd>`;
    const doen = weg ? (wegLang() ? "Controleer eerst je eigen internet. Werkt dat, dan hoef je alleen te wachten. Je cloud herstelt zich meestal zelf." : "Niets. De app gaat vanzelf verder zodra je cloud terug is.")
      : traag() ? "Niets. Lukt het niet, dan stopt het vanzelf en blijft je cloud op de oude versie werken." : "Niets. Een scherm kan een paar tellen niet laden als je cloud van server wisselt.";
    return `<dl id="bijwerkDetails">${rij("Bereikbaar", weg ? `Nu niet, laatste antwoord om ${tijd(cloud.gezien)}` : `Ja, gekeken om ${tijd(cloud.gezien)}`)}
      ${i ? rij("Begonnen", `Om ${tijd(cloud.sinds)}, ${minuten(duur)} bezig`) : ""}
      ${i ? rij("Duurt meestal", i.meestal ? minuten(i.meestal) : "5 tot 10 minuten") : ""}
      ${weg ? "" : i?.totaal > 1 ? rij("Servers", `${i.klaar} van ${i.totaal} klaar`) : ""}
      ${rij("Wat moet je doen?", doen)}</dl>`;
  }
  /** Weggetikt blijft weg, tot er iets anders aan de hand is. */
  const cloudSoort = () => `${cloud.stand}:${cloud.info?.versie ?? ""}:${cloud.stand === "weg" ? wegLang() : traag()}`;
  /** De eigenaar heeft een eigen scherm met elke stap (voortgang.js). Staat dat open, dan is de strook dubbel. */
  const opScherm = () => location.hash === "#instellingen/voortgang" && !!cloud.info?.nu;
  function cloudDeel() {
    if (!cloud.stand || verborgen === cloudSoort() || opScherm()) return "";
    const i = cloud.info, sluit = `<button type="button" class="ghost icoonknop" data-verberg aria-label="Verbergen">${icoon("sluit")}</button>`;
    if (cloud.stand === "gestopt") return `<div><span role="status">${cloudZin()}</span><a href="#instellingen/voortgang">Waarom?</a>${sluit}</div>`;
    const scherm = cloud.stand === "bezig" && i?.nu, balk = i?.procent ?? (i?.totaal > 1 ? Math.round((100 * i.klaar) / i.totaal) : null);
    return `<div><span role="status">${cloudZin()}</span>${scherm ? `<a href="#instellingen/voortgang">Voortgang</a>` : `<button type="button" class="ghost" data-details aria-expanded="${open}">${open ? "Minder" : "Details"}</button>`}${sluit}
      ${balk === null ? "" : `<progress max="100" value="${balk}" aria-label="Voortgang van het bijwerken"></progress>`}${open && !scherm ? cloudDetails() : ""}</div>`;
  }

  function leesApp() {
    let i = null;
    try { i = JSON.parse(telefoon?.info() ?? "null"); } catch { /* geen of een oudere app */ }
    if (!i?.version) return;
    const s = i.updates?.status;
    app = i.version; appKlaar = nieuwer(s?.available, app) ? s.available : null;
    voortgang = s?.voortgang ?? null; magInstalleren = s?.canInstall !== false; zelfKijken = !!i.updates?.on;
    geweigerd = appKlaar && weigering(s);
  }
  /** Wat er klaarstaat, voor de app of anders voor de pagina. */
  const klaar = () => {
    const pagina = geladen && nu !== geladen ? { versie: nu, app: false } : null;
    return appKlaar && !(pagina && houdtTegen(geweigerd)) ? { versie: nieuwer(nu, appKlaar) ? nu : appKlaar, app: true } : pagina;
  };
  /** De strook als er iets klaarstaat, of als de telefoon dat niet aannam. */
  function klaarDeel(k) {
    const weg = `<button type="button" class="ghost icoonknop" data-later aria-label="Later">${icoon("sluit")}</button>`, niet = k.app && geweigerd;
    if (houdtTegen(niet)) return stilTot > Date.now() ? "" : `<div role="status"><span>${esc(weigerZin(niet, k.versie))}</span><button type="button" class="ghost" data-watnu>Wat nu?</button>${weg}</div>`;
    return `<div role="status"><span>${niet ? esc(weigerZin(niet, k.versie)) : `Versie ${esc(k.versie)} staat klaar.${k.app && !magInstalleren ? " <small>Android vraagt één keer om toestemming.</small>" : ""}`}</span><button type="button" class="primary" data-bijwerken ${getikt ? "disabled" : ""}>${getikt ? "Bezig…" : "Bijwerken"}</button>${weg}</div>`;
  }
  /** Wat je kunt doen als Google de nieuwe versie tegenhoudt. Probeer je het daar opnieuw, dan hoor je ook hoe dat afliep. */
  function watNu() { toonWeigering(geweigerd, telefoon).addEventListener("click", (e) => { if (e.target.closest("[data-nu]")) zelf = true; }); }

  function teken() {
    const delen = [], k = klaar(), bezig = voortgang && APP[voortgang.fase];
    const deel = cloudDeel(); if (deel) delen.push(deel);
    if (bezig) {
      const p = Math.max(0, Math.min(100, Math.round(Number(voortgang.procent) || 0))), rust = ["wifi", "later", "half"].includes(voortgang.fase);
      delen.push(`<div><span>${bezig(p)}</span>${rust ? `<button type="button" class="ghost" data-bijwerken>Nu verder</button>` : ""}<progress max="100" ${voortgang.fase === "installeren" ? "" : `value="${p}"`} aria-label="Voortgang van het bijwerken"></progress></div>`);
    } else if (k && (!cloud.stand || cloud.stand === "gestopt") && later !== k.versie) {
      const stuk = klaarDeel(k); if (stuk) delen.push(stuk);
    }
    const html = delen.join("");
    if (html !== getekend) { // alleen bij iets nieuws, anders leest een schermlezer elke paar tellen hetzelfde voor
      const knop = strook.contains(document.activeElement) && document.activeElement.hasAttribute("data-details");
      strook.innerHTML = getekend = html; if (knop) strook.querySelector("[data-details]")?.focus();
    }
    strook.hidden = !delen.length;
    for (const el of document.querySelectorAll("[data-versies]")) {
      el.hidden = !nu && !app;
      el.classList.toggle("nieuw", !!k);
      const los = app && nu && (nieuwer(app, nu) || nieuwer(nu, app));
      el.innerHTML = los ? `<span>App <b>${esc(app)}</b></span> <span>Cloud <b>${esc(nu)}</b></span>` : `<span>Versie <b>${esc(nu ?? app)}</b></span>`;
      el.title = k ? `Versie ${k.versie} staat klaar.` : "";
    }
  }
  // Wat zweeft (een melding, de assistent) schuift precies zoveel op als de strook hoog is.
  new ResizeObserver(() => document.body.style.setProperty("--strook", `${strook.offsetHeight}px`)).observe(strook);
  strook.addEventListener("click", (e) => {
    if (e.target.closest("[data-details]")) { open = !open; return teken(); }
    if (e.target.closest("[data-verberg]")) { verborgen = cloudSoort(); open = false; return teken(); }
    if (e.target.closest("[data-watnu]")) return watNu();
    if (e.target.closest("[data-later]")) {
      if (!klaar()?.app || !houdtTegen(geweigerd)) later = klaar()?.versie;
      else { stilTot = Date.now() + WEEK; try { localStorage.setItem(TEGEN, String(stilTot)); } catch { /* geen opslag: dan tot je de app sluit */ } }
      return teken();
    }
    if (!e.target.closest("[data-bijwerken]")) return;
    if (!voortgang && !klaar()?.app) return location.reload();
    getikt = magInstalleren; zelf = true; teken();
    if (voortgang) strook.querySelector("[data-bijwerken]")?.setAttribute("disabled", "");
    telefoon.installUpdate();
  });
  window.addEventListener("eigenphone", ({ detail: d }) => {
    if (!["updateStand", "update", "changed"].includes(d?.type)) return;
    leesApp();
    if (d.type === "updateStand") { voortgang = d.voortgang; getikt = false; }
    if (d.type === "update" && !d.installing) {
      if (d.error && zelf) { zelf = false; if (d.geweigerd && houdtTegen(geweigerd)) watNu(); else melding(d.error); }
      getikt = false;
    }
    teken();
  });

  addEventListener("hashchange", teken);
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
    /** Het venster met wat je kunt doen, voor het scherm Telefoon. */
    watNu,
    /**
     * Na elke blik op de cloud: info van /api/login/info, of null als hij niet antwoordt. Geeft true als het de moeite
     * waard is om over een paar tellen weer te kijken.
     */
    cloud(info) {
      const loopt = cloud.stand === "bezig" || cloud.stand === "weg", stap = info?.bijwerken;
      if (info) cloud.gezien = Date.now();
      if (stap) {
        const i = typeof stap === "object" ? stap : null; // niet ingelogd of een oudere cloud: alleen dat hij bezig is
        if (!loopt || i?.versie !== cloud.info?.versie) open = false;
        cloud = { ...cloud, stand: "bezig", info: i, sinds: i ? Date.now() - i.bezig : loopt ? cloud.sinds : Date.now() };
      } else if (loopt && !info) cloud.stand = "weg";
      else if (loopt) {
        // Klaar, of gestopt: dan draait hij de nieuwe versie niet. Alleen de eigenaar kan daar iets mee.
        cloud.stand = cloud.info?.servers && info.version !== cloud.info.versie ? "gestopt" : null; open = false;
      } else if (cloud.stand === "gestopt" && info?.version === cloud.info.versie) cloud.stand = null; // alsnog gelukt
      teken();
      return cloud.stand === "bezig" || (cloud.stand === "weg" && Date.now() - cloud.gezien < RUSTIG_AAN);
    },
  };
}

export const onderdeel = { maak };
