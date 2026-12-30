import { schermVan } from "/shared/binnen.js";
import { MENU } from "/shared/menu.js";
import { melding } from "./melding.js";

const ELKE = 10_000, EVEN = 2_000, SNEL = 3_000, MET_LIJN = 60_000, NET = 5_000;
/** Per scherm: van welke onderdelen het iets laat zien (src/stand.ts). Verandert daar iets, dan haalt het scherm het opnieuw op. */
const SCHERMEN = {
  vandaag: ["mail", "agenda", "taken", "notities", "fotos", "thuis", "papieren"], mail: ["mail"], agenda: ["agenda", "taken"], fotos: ["fotos"], bestanden: ["bestanden"],
  taken: ["taken"], notities: ["notities"], contacten: ["contacten"], meldingen: ["meldingen"], thuis: ["thuis", "agenda", "contacten"], werk: ["werk", "agenda", "taken", "mail", "tekenen"],
  deel: ["ereader", "spotify", "later-lezen", "papieren", "tekenen", "geheimlink", "webtaken", "vragenlijsten", "chat", "wiki", "onkosten", "rooster", "tickets", "apparaten", "vereniging"], // de uitbreiding die open staat
};
const DEEL = { contacten: "contacts", deel: "uitbreidingen" }; // het onderdeel heet anders dan het scherm

/**
 * Houdt het scherm dat je ziet vanzelf bij: over de open lijn (lijn.js) hoort de app meteen dat er iets veranderde, en alleen dan haalt het scherm
 * de gegevens op. Zonder lijn vraagt de app het elke tien seconden. Ook meteen als je de app weer opent, van scherm wisselt of weer verbinding hebt.
 * De knop haalt alles direct op.
 */
export function createVerversen({ api, ververs }, delen) {
  const knoppen = [...document.querySelectorAll("[data-ververs]")];
  /** gezien = de stand waarbij elk scherm voor het laatst is opgehaald. */
  const gezien = {};
  let stand = null, tab = null, bezig = null, straks, aangeraakt = 0, vinger = false, gevraagd = 0, oud = 0;

  const doe = (naam) => (ververs[naam] ?? delen[DEEL[naam] ?? naam].ververs)();
  const nu = (naam) => stand && SCHERMEN[naam].map((o) => stand[o]).join();
  /** Haalt een scherm op. Kreeg het intussen iets wat op dit toestel bewaard was, dan is het niet bijgewerkt: de volgende ronde nog eens. */
  async function haalOp(naam, wil) { const keer = oud; if (await doe(naam) === false) return false; gezien[naam] = keer === oud ? wil : null; return true; }
  const zichtbaar = () => !document.hidden && !document.querySelector("#app").hidden, gast = () => !document.hidden && !!document.querySelector("#gast"); // een gast heeft een eigen scherm (gasten.js)
  /** Niet onder je handen vandaan verversen: een venster open, je vinger op het scherm, of net getikt of getypt. */
  const druk = () => vinger || Date.now() - aangeraakt < EVEN - 500 || !!document.querySelector("dialog:modal");

  addEventListener("pointerdown", (e) => { vinger = e.pointerType === "touch"; aangeraakt = Date.now(); }, { capture: true, passive: true });
  for (const soort of ["pointerup", "pointercancel"]) addEventListener(soort, () => { vinger = false; aangeraakt = Date.now(); }, { capture: true, passive: true });
  addEventListener("keydown", () => { aangeraakt = Date.now(); }, { capture: true, passive: true });

  async function haalStand() { await neem(await api("/api/stand")); gevraagd = Date.now(); delen.lijn.start(); }
  async function neem(nieuw) {
    const vorige = stand; stand = nieuw;
    if (vorige && vorige.meldingen !== stand.meldingen) delen.meldingen.aantal();
    if (vorige && vorige.chat !== stand.chat) delen.chat.tel();
    if (vorige && vorige.rechten !== stand.rechten) await delen.rechten.opnieuw();
    // Op een ander toestel anders ingedeeld: opnieuw tekenen met de nieuwe indeling.
    if (vorige && vorige.omgevingen !== stand.omgevingen) { await delen.omgevingen.laad(); delen.postvakken.teken(); for (const k of Object.keys(gezien)) gezien[k] = null; }
  }
  async function bij() {
    clearTimeout(straks);
    const naam = tab, wil = SCHERMEN[naam] && nu(naam);
    if (!wil || wil === gezien[naam] || !zichtbaar()) return;
    if (druk() || !await haalOp(naam, wil)) straks = setTimeout(() => kijk(false), EVEN);
  }
  /** Eén tegelijk. Zonder verbinding gebeurt er niets; de volgende keer lukt het weer. */
  function kijk(vraag = true) {
    if (!zichtbaar()) return;
    return bezig ??= (async () => { try { if (vraag) await haalStand(); await bij(); } catch { /* straks weer */ } })().finally(() => { bezig = null; });
  }

  /** Er veranderde iets. Deed je net zelf iets, dan staat dat er al: dan pas bij de volgende ronde kijken. */
  delen.lijn.bij("stand", async (nieuw) => { try { await bezig; const eerste = !stand; await neem(nieuw); gevraagd = Date.now(); if (!eerste && Date.now() - aangeraakt > NET) kijk(false); } catch { /* straks weer */ } });

  // ───────── Werk dat loopt (houdBij) ─────────
  /** Elk scherm of venster met iets wat even duurt: `waar` zegt of je het ziet, `haal` haalt de stand op. */
  const volgers = [], plekken = {};
  let sectie = null;
  function houdBij(waar, haal) {
    const v = { waar, haal, gezien: false, vanaf: 0, loopt: false };
    if (typeof waar === "string") { const scherm = schermVan(waar); (plekken[scherm] ??= []).push(v); v.blok = scherm !== waar; v.waar = () => tab === "instellingen" && sectie === scherm; }
    volgers.push(v);
    return () => { v.vanaf = 0; };
  }
  async function haalBij(v) {
    v.loopt = true;
    try { v.vanaf = await v.haal(false) ? 0 : Date.now() + ELKE; } catch { /* straks weer */ } finally { v.loopt = false; }
  }
  function volgRonde(meteen = false) {
    if (!zichtbaar() && !gast()) return;
    for (const v of volgers) {
      if (!v.waar()) { v.gezien = false; continue; }
      if (!v.gezien && !meteen) { v.gezien = true; v.vanaf = 0; continue; } // net geopend: het scherm haalde zichzelf al op
      if (!v.loopt && (meteen || Date.now() >= v.vanaf)) void haalBij(v);
    }
  }

  async function zelf() {
    if (knoppen[0].classList.contains("draait")) return;
    knoppen.forEach((k) => k.classList.add("draait"));
    const naam = tab, klaar = new Promise((r) => setTimeout(r, 600)); // zo zie je dat er iets gebeurt
    try {
      if (tab === "instellingen") { await Promise.all((plekken[sectie] ?? []).map((v) => v.haal(true))); await klaar; return melding("Alles is bijgewerkt.", null, 2000); }
      await bezig; await haalStand();
      const wil = SCHERMEN[naam] && nu(naam);
      if (naam === "zoeken") await delen.zoeken.show(); else if (!await haalOp(naam, wil)) await haalOp(naam, wil);
      await klaar; melding("Alles is bijgewerkt.", null, 2000);
    } catch (err) { melding(err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw."); }
    finally { knoppen.forEach((k) => k.classList.remove("draait")); }
  }
  knoppen.forEach((k) => (k.onclick = zelf));

  setInterval(() => kijk(!delen.lijn.id() || delen.offline.mist() || Date.now() - gevraagd >= MET_LIJN), ELKE); // de lijn kan openstaan terwijl je cloud verder even niets doet
  setInterval(volgRonde, SNEL);
  document.addEventListener("visibilitychange", () => { kijk(); volgRonde(true); });
  addEventListener("online", () => { kijk(); volgRonde(true); });
  navigator.serviceWorker?.addEventListener("message", (e) => { if (["melding", "bijgewerkt"].includes(e.data?.type)) kijk(); });

  return {
    /**
     * Voor werk dat even duurt, zoals mail ophalen. `waar` is de naam van een scherm bij Instellingen (dan staat ook de knop erbij)
     * of een functie die zegt of je het ziet. `haal(knop)` haalt de stand op en tekent hem; geeft hij true, dan loopt er nog iets en
     * vragen we het elke drie seconden, anders elke tien. `knop` is true als je zelf op verversen tikte. Teken nooit over een
     * formulier heen waar iemand in typt. Start iemand zelf iets, roep dan de functie aan die je terugkrijgt: dan kijken we meteen weer mee.
     */
    houdBij,
    /** De app gaat open. Is de stand er al voordat het eerste scherm zijn gegevens haalt, dan hoeft dat scherm niet meteen daarna alles nog eens op te halen. */
    begin() { void haalStand().catch(() => {}); },
    /** Een scherm kreeg wat er op dit toestel bewaard was, want je cloud antwoordde niet op tijd: de volgende ronde haalt het opnieuw op. */
    bewaard() { oud++; gezien[tab] = null; },
    /** Er is een andere omgeving gekozen: elk scherm haalt alles opnieuw op, dat wat je nu ziet meteen. */
    alles() { for (const k of Object.keys(gezien)) gezien[k] = null; aangeraakt = 0; vinger = false; return Promise.resolve(bezig).then(() => (stand || !SCHERMEN[tab] ? kijk(!stand) : doe(tab))); }, // zonder verbinding is er geen stand
    /** Je opent een scherm bij Instellingen. Een blok in een lijst loopt vanzelf mee, zonder knop erbij; met `ververs` in menu.js komt die er wel. */
    sectie(naam) { sectie = naam; knoppen.forEach((k) => k.classList.toggle("weg", !plekken[naam]?.some((v) => !v.blok || MENU[naam]?.ververs))); },
    /** Je opent een scherm. Haalt het zijn gegevens nu zelf op, dan is dat genoeg; anders kijken we meteen of er iets nieuws is. */
    open(naam) {
      const zelfLaden = !(naam in gezien) || !ververs[naam] && naam !== "contacten";
      tab = naam;
      if (SCHERMEN[naam] && zelfLaden) gezien[naam] = nu(naam);
      knoppen.forEach((k) => k.classList.toggle("weg", !SCHERMEN[naam] && naam !== "zoeken"));
      aangeraakt = 0; vinger = false; // de tik op de knop van dit scherm telt niet als bezig zijn
      // Haalt het scherm zichzelf op, dan niet meteen nog eens tekenen: de volgende ronde ziet of er intussen iets bij kwam.
      if (!SCHERMEN[naam] || !zelfLaden) Promise.resolve(bezig).then(() => kijk());
      else if (!document.querySelector("#app").hidden) delen.lijn.start(); // niet pas bij de volgende ronde: in Chat wil je meteen horen wat er binnenkomt
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createVerversen, instellingen: (d, naam) => d.sectie(naam) };
