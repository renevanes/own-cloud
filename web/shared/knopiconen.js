/**
 * Geeft elke knop met tekst vanzelf een icoon dat past bij wat erop staat, ook knoppen die later op het scherm komen of een andere
 * tekst krijgen. Een nieuwe knop hoeft dus niets te doen. Zelf kiezen kan altijd: zet een icoon in de knop (dan blijft deze module
 * eraf), of data-geen-icoon op de knop of iets eromheen als er geen hoort. Past een woord nergens bij, voeg het dan hieronder toe.
 */
import { icoon } from "./iconen.js";

/** Van boven naar beneden: de eerste die past wint. Bijzondere woorden staan dus boven algemene. */
const REGELS = [
  ["vingerafdruk", /vingerafdruk/],
  ["ververs", /^(bezig|even |even…|in postvak uit zetten|opnieuw|ververs|vernieuw|hervat|heropen|\d+%)|opnieuw proberen|^nieuwe (link|herstelcode)/],
  ["vink", /^(gekopieerd|verstuurd|klaar|ja\b|ik heb|aannemen|bevestig|toestaan|ontvangst bevestigd|goed\b|gelukt)/],
  ["verboden", /^(afwijzen|niet meer versturen|weiger|blokkeer|opschort|intrekken|alle links uit)/],
  ["let-op", /^(zeker weten|toch (doorgaan|versturen))/],
  ["terugdraai", /^(ongedaan|terugzetten|herstel uit|herstellen|alles terug|terug naar (de )?standaard|nu terug)/],
  ["sluit", /^(annuleer|annuleren|sluit|nee\b|niet nu|stop|deze keer niet|opzeggen|be[eë]indig|opheffen|overslaan|import stoppen|aanpassen of niet)|weghalen uit de lijst|^uit (de lijst|mijn agenda)/],
  ["terug", /^terug\b|^vorige stap/],
  ["links", /^(vorige|eerder|gisteren)/],
  ["rechts", /^(volgende|later laden)/],
  ["verder", /^(verder|doorgaan|begin|start|kies uit|naar |hierheen|toch )/],
  ["print", /afdruk|^print/],
  ["los", /loskoppel|ontkoppel|^vrijgeven/],
  ["prullenbak", /verwijder|weghalen|wissen|^weg$|legen|opruim|vrijmaken|teruggeven|^uit je cloud/],
  ["aanuit", /aanzetten|uitzetten|inschakel|uitschakel|^weer aan|activeer|iedereen weer/],
  ["download", /download|exporte|bewaar als|^herstelblad/],
  ["kopieer", /kopi[eë]r|begin met kopi/],
  ["plak", /plakken/],
  ["uit", /uitlog|^log uit/],
  ["slot", /^op slot|tweede stap|^vergrendel|kluis$/],
  ["sleutel", /sleutel|passkey|wachtwoord|herstelcode|authenticator|token|verhuiscode|ontgrendel/],
  ["inloggen", /inlog|^verbinden|aanmelden/],
  ["persoon-erbij", /account (maken|aanmaken|toevoegen)|uitnodig|iemand|toegang geven|nieuw contact|desec-account/],
  ["antwoord", /^(beantwoord|antwoord)/],
  ["allen", /^allen beantwoord/],
  ["doorsturen", /^doorstur/],
  ["archief", /archiv/],
  ["inbox", /naar (de )?inbox|geen spam/],
  ["spam", /^spam$/],
  ["ongelezen", /gelezen/],
  ["ster", /\bster\b/],
  ["label", /\b(labels?|tags)\b/],
  ["bericht", /^publiceer|publiceren/],
  ["verzonden", /verstu|verzend|^stuur|sturen|^proef|^plaatsen/],
  ["bewaar", /opslaan|bewaren|^bewaar/],
  ["verhuis", /verhuiz|overstap|overzetten/],
  ["betaal", /betaal|betalen|afrekenen|abonnement/],
  ["koop", /^kopen|^koop|^bestel/],
  ["bon", /factuur|afboeken/],
  ["kosten", /budget|kosten|prijzen|limiet/],
  ["upload", /^(upload|importe|takeout-bestanden|in je cloud zetten)/],
  ["ophalen", /ophalen|^van google|bijwerken|nieuwe versie|bijwerk|synchronis|op deze telefoon zetten|alleen nieuwe foto|^meer laden|^oudere/],
  ["klok", /back-?up|reservekopie|^hersteltest|geleden$|^\d+ (uur|minuten|dag|dagen|weken)$|geschiedenis|oud(e|ere) versie|eerdere versies/],
  ["wekker", /^later|snooze|^tot (morgen|straks)|herinner/],
  ["maan", /slapen|donker/],
  ["zon", /wakker|vandaag|^licht$/],
  ["pauze", /^pauze/],
  ["gezond", /control|nagaan|testen|^test|nu kijken/],
  ["schrijf", /wijzig|aanpassen|^bewerk|^andere? (naam|e-mail|adres)|handtekening|naam geven/],
  ["wissel", /^andere?\b|^iets anders|gebruiken$/],
  ["bijlage", /^bijlage/],
  ["plus", /^\+|^nieuwe?\b|toevoeg|erbij|^nog (een|iets)|^maak|maken$|^aanmaken|^maken/],
  ["stekker", /koppel/],
  ["hulp", /hulp|^laat zien hoe|vraag|uitleg/],
  ["instellingen", /instel|behe(er|ren)|opzetten|zelf regelen|regel de rest|zet het voor me|klaarzetten|zelf per/],
  ["bedrijf", /aanbieder/],
  ["server", /server|witness/],
  ["wereld", /\bdns\b|domein|\badres\b/],
  ["agenda", /agenda|afspra|^week$|^maand$|^dag$/],
  ["taken", /\btaken\b|^taak|lijst/],
  ["foto", /foto|afbeelding|plaatje|galerij|album/],
  ["camera", /camera/],
  ["scan", /scan|tekst herkennen/],
  ["mail", /mail|postvak|\bbcc\b/],
  ["telefoon", /telefoon|iphone/],
  ["computer", /computer/],
  ["wolk", /in je cloud|eigen cloud/],
  ["logboek", /logboek|gebeurtenis|wat is er nieuw|fouten/],
  ["personen", /samenvoeg|gebruikers|gezin|personen|deze persoon/],
  ["map", /^map|\bmap\b/],
  ["pakket", /pakket/],
  ["zoek", /^zoek/],
  ["delen", /^dele?n?\b/],
  ["link", /\blink\b/],
  ["vergroot", /^groter/],
  ["bel", /melding/],
  ["geluid", /^geluid/],
  ["extern", /^open|openen/],
  ["oog", /bekijk|tonen|laten zien|voorbeeld|zoals klanten/],
  ["vink", /^(kies|kiezen|geven|gebruik|toepassen|alles|alle\b)|toepassen/],
  ["puntjes", /^meer|opties/],
];

/** Hier wijst het icoon vooruit, dus staat het achter de tekst. */
const ACHTERAAN = new Set(["rechts", "verder"]);

/** De naam van het icoon bij een knoptekst, of null als er geen past. */
export function icoonBij(tekst) {
  const t = String(tekst).replace(/\s+/g, " ").trim().toLowerCase();
  return t ? REGELS.find(([, past]) => past.test(t))?.[0] ?? null : null;
}

const KNOP = "button, a.btn", VOL = "svg, img, i, b, small, input, .swatch";
// Het schrijfscherm kiest zijn iconen zelf; in een tekst die je aan het opmaken bent hoort niets erbij te komen.
const NIET = "[data-geen-icoon], [contenteditable], .opmaak-balk, #composeDlg";

function geef(knop) {
  if (knop.querySelector(VOL) || knop.closest(NIET)) return;
  // Een link midden in een zin blijft gewone tekst.
  if (knop.matches(".link") && [...knop.parentNode?.childNodes ?? []].some((n) => n.nodeType === 3 && n.data.trim())) return;
  const tekst = knop.textContent.trim(), naam = icoonBij(tekst);
  // Op een telefoon genoeg aan het kruisje naast een kop en de prullenbak in een lijst (of zet data-kort
  // op een knop of een balk vol knoppen); de tekst blijft er voor een schermlezer.
  const kort = tekst === "Sluiten" ? knop.previousElementSibling?.matches("h1, h2, h3") : knop.closest("[data-kort]") || /^(Verwijderen|Weghalen)$/.test(tekst) && knop.closest(".feature-list li");
  knop.classList.toggle("kort", !!kort && !!naam); if (kort) knop.title = tekst;
  if (naam) knop.insertAdjacentHTML(ACHTERAAN.has(naam) ? "beforeend" : "afterbegin", icoon(naam, "kn"));
}

const zoek = (el) => { if (el.matches?.(KNOP)) geef(el); el.querySelectorAll?.(KNOP).forEach(geef); };

/** Eén keer per pagina aanroepen: geeft de knoppen die er zijn een icoon en houdt de rest bij. */
export function volgKnoppen(root = document.documentElement) {
  zoek(root);
  new MutationObserver((lijst) => {
    for (const m of lijst) {
      const knop = m.target.closest?.(KNOP);
      if (knop) geef(knop); else m.addedNodes.forEach(zoek);
    }
  }).observe(root, { childList: true, subtree: true });
}
