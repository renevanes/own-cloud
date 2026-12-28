import { hulpAdres } from "/shared/hulpadres.js";
import { icoon } from "/shared/iconen.js";

/**
 * Het vraagteken: de uitleg bij het scherm waar je bent, op de openbare site (shared/hulpadres.js kiest de pagina). Op de computer staat het onderin de
 * zijbalk. Op de telefoon in de kop, op schermen waar geen tandwiel staat; bij de rest vind je het een tik verder, bij de instellingen. Op het
 * inlogscherm gaat het over inloggen. Er gaat alleen de naam van een pagina mee, niets over jou of je cloud.
 */
function maak() {
  const $ = (s) => document.querySelector(s), tandwiel = $("#kopTandwiel"), NAAM = "Uitleg over dit scherm";
  function link(klasse, inhoud, adres) {
    const a = document.createElement("a"); a.className = klasse; a.target = "_blank"; a.rel = "noopener noreferrer"; a.innerHTML = inhoud;
    // Ook bij het openen nog eens kijken waar je bent: een scherm kan onderweg zijn adres veranderen.
    a.zet = () => { a.href = hulpAdres(adres ?? (location.hash || "#vandaag")); }; for (const e of ["pointerdown", "click"]) a.addEventListener(e, a.zet); a.zet(); return a;
  }
  const kop = link("zoek-knop", icoon("vraagteken")), balk = link("uitleg-balk", icoon("vraagteken")); kop.id = "kopUitleg"; balk.classList.add("btn", "ghost");
  for (const a of [kop, balk]) { a.title = NAAM; a.setAttribute("aria-label", NAAM); }
  tandwiel.after(kop);
  // Naast uitloggen in plaats van erboven: op een laptop is de zijbalk al vol.
  const voet = document.createElement("div"), uit = $("#logout"); voet.className = "balk-voet"; uit.before(voet); voet.append(balk, uit);
  const inloggen = document.createElement("p"); inloggen.append(link("login-hulp", "Hulp bij inloggen", "#inloggen")); $("#loginKeuzes").after(inloggen);
  return { bij() { kop.hidden = !tandwiel.hidden; kop.zet(); balk.zet(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
