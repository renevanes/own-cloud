/**
 * Geeft elke knop met tekst vanzelf een icoon dat past bij wat erop staat, ook knoppen die later op het scherm komen of een andere
 * tekst krijgen. Een nieuwe knop hoeft dus niets te doen. Zelf kiezen kan altijd: zet een icoon in de knop (dan blijft deze module
 * eraf), of data-geen-icoon op de knop of iets eromheen als er geen hoort. Past een woord nergens bij, voeg het dan hieronder toe.
 */
import { icoon } from "./iconen.js";
import { noemVensters } from "./schermlezer.js";
import { volgTooltips } from "./tooltip.js";

/** Van boven naar beneden: de eerste die past wint. Bijzondere woorden staan dus boven algemene. */
const REGELS = [
  ["bestand", /^(sjabloon lezen|maandstaat)$/],
  ["klok", /^uren uit jira$/],
  ["wissel", /^vergelijken$/],
  ["klok", /^(wel|niet meer) onthouden$/],
  ["ster", /^(wat (is|was) er nieuw|wat verandert er|wat er zou veranderen|what(’|')?s new|what (is|was) new|what changes|what would change)/],
  ["taken", /^klussen( en collectief)?$/],
  ["personen", /^(collectief|aan al mijn klanten)$/],
  ["plus", /^lid worden$/],
  ["sluit", /^niet meer doen$/],
  ["sluit", /^niet meer wijzen$/],
  ["map-in", /^(nu verplaatsen|move now|ruimte maken|make room|verplaatsen|een hele omgeving verplaatsen)$/],
  ["herhaal", /^(herstarten|nu proberen)$/],
  ["spaarpot", /^(zuiniger bewaren|store more cheaply)$/], ["sluit", /^(zo laten|leave it like this)$/], ["kosten", /^(verhogen|grens verhogen|raise$|raise limit)/],
  ["vergroot", /^inzoomen$/],
  ["notitie", /^als notitie$/],
  ["bestand", /^uit een bestand$/],
  ["camera", /^maak een foto/],
  ["plek", /^(zelf een plek kiezen|op de kaart)$/],
  ["kosten", /^toezeggen$/],
  ["schrijf", /^opschrijven$/],
  ["doorsturen", /^doorzetten/],
  ["bericht", /aankondigen$/],
  ["delen", /^iets delen$/],
  ["los", /^verbinding verbreken$/],
  ["vink", /^akkoord$/],
  ["sluit", /ontbinden$|^ontbinding/],
  ["bon", /^(offertes|crediteren|doorberekenen|aan klanten|per maand|geld)$/],
  ["klok", /^(urenbriefjes|hele week invullen)$/],
  ["bedrijf", /^(leveranciers|werk|per klant)$/],
  ["herhaal", /^(herhalen|gaat vanzelf)$/],
  ["slot", /^privé$/],
  ["slot", /op slot zetten$/],
  ["slot", /^(vasthouden|houden)$/], ["los", /^slot eraf$/], ["archief", /^uit archief halen$/], ["agenda", /^(eind volgend jaar|zeven jaar|tien jaar)$/],
  ["map", /^blijft in bestanden$/],
  ["opslag", /^opslag$/],
  ["schrijf", /^(zelf kiezen|zelf samenstellen)$/],
  ["vink", /^(dat was ik|dit klopt|goedgekeurde adressen|nu afronden|onthouden)$/],
  ["terugdraai", /^teruggaan$/],
  ["vink", /^(ik deed het zelf al$|akkoord, )/],
  ["antwoord", /^(teruggeven|zet in mijn antwoord)$/],
  ["assistent", /^voorstel\b/],
  ["personen", /^(samen met collega.s$|eén collega schrijft|\d+ collega.s schrijven)/],
  ["schrijf", /^zelf invullen$/],
  ["bestand", /^(bestanden kiezen|afschrift kiezen)$/],
  ["hulp", /^hoe kom ik eraan/],
  ["agenda", /^allebei$|moment laten kiezen$/],
  ["ververs", /^weer openzetten$/],
  ["wissel", /^overdragen|^overdragen en sluiten$/],
  ["oog", /^meekijken/],
  ["klok", /^(verlengen met|extend by) /], ["ververs", /^(nu kijken|check now)$/], ["persoon", /^(eerst één persoon|one person first)$/], ["sluit", /^(niemand|nobody|meteen stoppen|stop right away)$/], ["verder", /^(niet langer wachten|don.t wait any longer)$/],
  ["sluit", /^(overgeslagen|niet doen|niets overdragen|nu stoppen|niet dezelfde|hoeft niet)$/],
  ["vink", /^(dit is goed|ik ben er nog|opgeruimd)$/],
  ["schrijf", /^(hernoemen|bijstellen|zelf bijstellen)/],
  ["gezond", /^(back-ups )?nakijken$/], ["vink", /^dit heb ik zelf gewist$/],
  ["vink", /^(clouds|onderdelen|klanten) kiezen$/],
  ["vink", /^(dit klopt|de rest is goed zo|gemeld|verteld|in één keer nalopen)$/], ["assistent", /^(schrijven|wat mist er nog\?)$/], ["zoek", /^(opzoeken en antwoorden|onderzoek naar de risico's)$/],
  ["schrijf", /^(zet dit in het veld|neem over|overnemen)$/], ["terugdraai", /^geldt toch wel$/], ["sluit", /^niet van toepassing$/], ["slot", /^afsluiten$/],
  ["hulp", /^vragen$/],
  ["let-op", /^er is ingebroken/], ["verder", /^(hier|nu) verder$/], ["let-op", /^melden$/],
  ["vingerafdruk", /vingerafdruk/],
  ["ververs", /^(bezig|even |even…|in postvak uit zetten|opnieuw|ververs|vernieuw|hervat|heropen|\d+%)|opnieuw proberen|^nieuwe (link|herstelcode)/],
  ["vink", /^(gekopieerd|verstuurd|klaar|ja\b|ik heb|aannemen|bevestig|toestaan|ontvangst bevestigd|goed\b|gelukt|toelaten|(nu )?doorvoeren|uitvoeren|vastleggen|afronden|volgen$|boodschappen gedaan|duidelijk)/],
  ["verboden", /^(afwijzen|niet meer versturen|weiger|blokkeer|opschort|intrekken|alle links uit|niet uitvoeren|niet nodig|tegenhouden)|^afzender blokkeren/],
  ["let-op", /^(zeker weten|toch (doorgaan|versturen|installeren))/],
  ["terugdraai", /^(ongedaan|terugzetten|herstel uit|herstellen|alles terug|alle (schuiven|eisen) terug|terug naar (de )?standaard|nu terug)/],
  ["sluit", /^(annuleer|annuleren|sluit|nee\b|niet nu|stop|deze keer niet|opzeggen|be[eë]indig|opheffen|overslaan|import stoppen|aanpassen of niet|weg)|weghalen uit de lijst|^uit (de lijst|mijn agenda)/],
  ["terug", /^terug\b|^vorige stap/],
  ["links", /^(vorige|eerder|gisteren)/],
  ["rechts", /^(volgende|later laden)/],
  ["verder", /^(verder|doorgaan|begin|start|kies uit|naar |hierheen|toch )/],
  ["print", /afdruk|^print/],
  ["los", /loskoppel|ontkoppel|^vrijgeven/],
  ["prullenbak", /verwijder|weghalen|wissen|^weg$|legen|opruim|vrijmaken|weggooien|teruggeven|^uit je cloud|^eraf$/],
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
  ["archief", /archiv/], ["ophalen", /^terughalen$/], ["terugdraai", /^voorgoed uit het archief$/], ["sluit", /^laten staan$/],
  ["inbox", /naar (de )?inbox|geen spam/],
  ["spam", /^spam$/],
  ["goed", /gelezen en akkoord|^zo klopt het$/], ["lijst", /^de afspraken lezen$/],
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
  ["kosten", /budget|^zakgeld$|kosten|prijzen|limiet/],
  ["upload", /^(upload|importe|takeout-bestanden|in je cloud zetten)/],
  ["ophalen", /ophalen|^van google|bijwerken|nieuwe versie|bijwerk|synchronis|op deze telefoon zetten|alleen nieuwe foto|^meer laden|^oudere/],
  ["klok", /back-?up|reservekopie|^hersteltest|geleden$|^\d+ (uur|minuten|dag|dagen|weken)$|geschiedenis|oud(e|ere) versie|eerdere versies/],
  ["wekker", /^later|snooze|^tot (morgen|straks)|herinner/],
  ["maan", /slapen|donker/],
  ["zon", /wakker|vandaag|^licht$/],
  ["pauze", /^pauze|^alles stilzetten/], ["speel", /^(alles )?verder laten gaan|^nu doen/], ["klok", /^een uur$|^tot ik het aanzet/],
  ["gezond", /control|nagaan|testen|^test|nu kijken/],
  ["schrijf", /wijzig|aanpassen|^bewerk|^andere? (naam|e-mail|adres)|handtekening|naam geven|^zelf (schrijven|invullen)/],
  ["wissel", /^andere?\b|^iets anders|gebruiken$/],
  ["bijlage", /^bijlage/],
  ["plus", /^\+|^nieuwe?\b|toevoeg|erbij|^nog (een|iets)|^maak|maken$|^aanmaken|^maken/],
  ["stekker", /koppel/],
  ["hulp", /hulp|^laat zien hoe|vraag|uitleg/],
  ["instellingen", /instel|behe(er|ren)|opzetten|zelf regelen|regel de rest|zet het voor me|klaarzetten|zelf per/],
  ["bedrijf", /aanbieder/],
  ["server", /server|witness/],
  ["wereld", /\bdns\b|domein|van een website|\badres\b/],
  ["agenda", /agenda|afspra|^(elke )?week$|op het menu|^maand$|^dag$/],
  ["taken", /\btaken\b|^recepten$|^taak|lijst/],
  ["foto", /foto|afbeelding|plaatje|galerij|album|^achter de app$/],
  ["camera", /camera/],
  ["scan", /scan|tekst herkennen/],
  ["mail", /mail|postvak|\bbcc\b/],
  ["telefoon", /telefoon|iphone/],
  ["computer", /computer|^liever niets installeren$/],
  ["wolk", /in je cloud|eigen cloud/],
  ["logboek", /logboek|gebeurtenis|wat is er nieuw|fouten/],
  ["personen", /samenvoeg|gebruikers|gezin|^iedereen$|personen|deze persoon/],
  ["map", /^map|\bmap\b/],
  ["pakket", /pakket/],
  ["zoek", /^zoek/],
  ["delen", /^dele?n?\b/],
  ["link", /\blink\b/],
  ["vergroot", /^groter/], ["opslag", /^kleiner/], ["server", /^deze server$/], ["herhaal", /^laat de cloud weer kiezen/],
  ["bel", /melding/],
  ["geluid", /^geluid/],
  ["extern", /^open|openen/],
  ["oog", /bekijk|tonen|laten zien|voorbeeld|zoals klanten/],
  ["vink", /^(kies|kiezen|geven|gebruik|toepassen|alles|alle\b)|toepassen/],
  ["puntjes", /^meer|opties/],
];

/** Dezelfde iconen bij Engelse knoppen; de namen horen bij REGELS hierboven. */
const ENGELS = [
  ["taken", /^jobs( and collective)?$/], ["personen", /^collective$/], ["plus", /^become a member$/], ["kosten", /^pledge$/], ["vink", /^agree(d)?$/],
  ["assistent", /^(suggestion|ask for a proposal)$/], ["antwoord", /^put in my reply$/], ["sluit", /^not needed$/],
  ["vingerafdruk", /fingerprint/],
  ["slot", /^(hold|keep)$/], ["los", /^remove lock$/], ["agenda", /^(end of next year|seven years|ten years)$/],
  ["wissel", /^hand over/], ["oog", /^look(ing)? along/], ["hulp", /^questions$/],
  ["ververs", /^(working|one moment|again|refresh|renew|resume|reopen|restart|\d+%)|try again|^new (link|recovery code)/],
  ["vink", /^(copied|sent|done|yes\b|i have|accept|confirm|allow|complete|receipt confirmed|got it)/],
  ["verboden", /^(decline|don.t send|refuse|block|suspend|revoke|turn off all links)/],
  ["gezond", /^check backups$/], ["vink", /^i deleted this myself$/], ["let-op", /^(are you sure|(continue|send) anyway|someone broke in)/], ["verder", /^continue (here|now)$/],
  ["vink", /^this is right$/], ["terugdraai", /^(undo|restore|recover|put everything back|put all (sliders|requirements) back|put back|back to (the )?default|back to inbox)/],
  ["sluit", /^(cancel|close|no\b|not now|stop|skip|end\b)|remove from (the |my )?(list|calendar)/],
  ["terug", /^back\b|^previous step/],
  ["links", /^(previous|earlier|yesterday)/],
  ["rechts", /^next( |$)(?!step)/],
  ["verder", /^(continue|start|go to|here$|move here)/],
  ["print", /^print/],
  ["los", /disconnect|^release/],
  ["prullenbak", /delete|remove|erase|^empty|clean up/],
  ["aanuit", /turn (back )?(on|off)|enable|disable|^back on|activate|everyone again/],
  ["download", /download|^export|save outside/],
  ["kopieer", /^cop(y|ies)|start copying/],
  ["uit", /sign out/],
  ["slot", /^lock|second step|vault$/],
  ["map", /^stays in files$/],
  ["sleutel", /key|password|recovery code|authenticator|token|unlock/],
  ["inloggen", /sign in|^connect\b/],
  ["persoon-erbij", /account|invit|add (someone|user)|new contact/],
  ["allen", /^reply all/], ["antwoord", /^reply/], ["doorsturen", /^forward/],
  ["inbox", /to (the )?inbox|not spam/], ["archief", /archive/], ["spam", /^spam$/], ["ongelezen", /\bread\b|unread/], ["ster", /\bstar\b/], ["label", /\b(labels?|tags)\b/],
  ["bericht", /publish/],
  ["verzonden", /^send|\bsend\b/],
  ["bewaar", /^save|^keep/],
  ["verhuis", /^move|^switch/],
  ["betaal", /\bpay|subscription/], ["koop", /^buy|^order/], ["bon", /invoice/], ["kosten", /budget|costs|limit|^pocket money$/],
  ["upload", /^(upload|import|put in your cloud)/],
  ["ophalen", /fetch|update|new version|sync|put on this phone|new photos|^load more|^older/],
  ["klok", /backup|ago$|^\d+ (hours?|minutes|days?|weeks)$|history|(older|earlier) version/],
  ["wekker", /^later|snooze|^until|remind/], ["maan", /sleep|dark/], ["zon", /wake|today|^light$/], ["pauze", /^pause/], ["speel", /^resume|^do it now/], ["klok", /^one hour$/],
  ["gezond", /check|\btest/],
  ["schrijf", /change|edit|rename|signature|^take over$|^use this$/],
  ["wissel", /^(an)?other\b|^use$/],
  ["bijlage", /^attachment/],
  ["plus", /^\+|^new\b|\badd\b|^one more|^create|^make/],
  ["stekker", /connect/], ["hulp", /help|show me how|question|explan/], ["instellingen", /set ?up|settings|manage/],
  ["bedrijf", /provider/], ["server", /server|witness/], ["wereld", /\bdns\b|domain|from a website|\baddress\b/],
  ["agenda", /calendar|appoint|on the menu|^every week$|^week$|^month$|^day$/], ["taken", /\btasks?\b|^recipes$|\blist\b/],
  ["camera", /camera/], ["scan", /scan|recognise text/], ["foto", /photo|image|picture|gallery|album|^behind the app$/], ["mail", /mail|\bbcc\b/],
  ["telefoon", /phone/], ["computer", /computer|^rather not install/], ["wolk", /cloud/], ["logboek", /\blog\b|what.s new|errors/], ["personen", /merge|users|family|people|person/],
  ["map", /folder/], ["zoek", /^search/], ["delen", /^share?\b/], ["link", /\blink\b/], ["vergroot", /^larger/], ["opslag", /^smaller/], ["server", /^this server$/], ["herhaal", /^let the cloud choose again/], ["bel", /notif/], ["geluid", /^sound/],
  ["extern", /^open/], ["oog", /view|show|preview|compare/],
  ["vink", /^(choose|select|give|use|apply|all\b|everything)/],
  ["puntjes", /^more|options/],
];

/** Hier wijst het icoon vooruit, dus staat het achter de tekst. */
const ACHTERAAN = new Set(["rechts", "verder"]);

/** De naam van het icoon bij een knoptekst, of null als er geen past. */
export function icoonBij(tekst) {
  const t = String(tekst).replace(/\s+/g, " ").trim().toLowerCase();
  return t ? (globalThis.document?.documentElement.lang === "en" ? ENGELS : REGELS).find(([, past]) => past.test(t))?.[0] ?? null : null;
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
  const kort = naam === "sluit" && !tekst.includes(" ") ? knop.previousElementSibling?.matches("h1, h2, h3") : knop.closest("[data-kort]") || naam === "prullenbak" && !tekst.includes(" ") && knop.closest(".feature-list li");
  knop.classList.toggle("kort", !!kort && !!naam); if (kort) knop.title = tekst;
  if (naam) knop.insertAdjacentHTML(ACHTERAAN.has(naam) ? "beforeend" : "afterbegin", icoon(naam, "kn"));
}

const zoek = (el) => { if (el.matches?.(KNOP)) geef(el); el.querySelectorAll?.(KNOP).forEach(geef); };

/**
 * Eén keer per pagina aanroepen: geeft de knoppen die er zijn een icoon en houdt de rest bij, en zet de uitleg bij iconen aan. `ook` krijgt alles
 * wat erbij komt, zoals `geefTekens` voor kopjes en keuzes (keuzeiconen.js).
 */
export function volgKnoppen(root = document.documentElement, ook = () => {}) {
  zoek(root); ook(root); volgTooltips(); noemVensters();
  new MutationObserver((lijst) => {
    for (const m of lijst) {
      const knop = m.target.closest?.(KNOP);
      if (knop) geef(knop); else m.addedNodes.forEach(zoek);
      m.addedNodes.forEach((n) => ook(n));
    }
  }).observe(root, { childList: true, subtree: true });
}
