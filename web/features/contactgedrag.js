import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { opVolgorde, STANDAARD } from "/shared/contactorde.js";
import { maakRijen } from "./contactrijen.js";
import { foldSections } from "./fold.js";

/** Twee mensen om te laten zien wat een keuze doet. */
const VOORBEELD = [
  { id: "1", name: "Anna Bakker", email: "anna@voorbeeld.nl", phone: "06 12345678", updated: 1, details: { adressen: [{ plaats: "Utrecht" }], verjaardag: "--04-12", bedrijf: "Bakkerij Zon", groepen: ["Familie"] } },
  { id: "2", name: "Jan van der Berg", email: "jan@voorbeeld.nl", phone: "06 87654321", updated: 2, details: { adressen: [{ plaats: "Zwolle" }], verjaardag: "--10-03", bedrijf: "", groepen: [] } },
];

/** Hoe Contacten werkt: volgorde, letters en wat je van iemand ziet, door iedereen zelf te kiezen. */
function createContactgedrag({ api, esc, me, section, post }, delen) {
  const root = section("contactgedrag", "Hoe Contacten werkt"), fold = {}, rijen = maakRijen({ esc, post, stip: () => "" });
  const voorbeeld = () => rijen(opVolgorde(VOORBEELD, alles()), alles());
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Hoe Contacten werkt</h2><p class="muted">Zo zie je je contacten, op al je apparaten.</p></header>
      <div class="contact-voorbeeld" aria-hidden="true" inert>${voorbeeld()}</div><p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>
      <h3>Volgorde</h3><div class="form">
        ${kies("sorteer", "Sorteren op", [["voornaam", "Voornaam"], ["achternaam", "Achternaam"], ["nieuwste", "Laatst gewijzigd"]], "Bij achternaam staat Jan van der Berg onder de B.")}
        ${kies("kopjes", "Kopjes in de lijst", [["letter", "Per letter"], ["groep", "Per groep"], ["bedrijf", "Per bedrijf"], ["geen", "Geen"]], "Sorteer je op laatst gewijzigd, dan staan er geen letters.")}
        ${kies("naam", "Naam tonen als", [["voor", "Jan van der Berg"], ["achter", "Berg, Jan van der"]])}</div>
      <h3>Letters en bladeren</h3><div class="form">
        ${kies("letterbalk", "Letters naast de lijst", JA_NEE, "Tik op een letter of schuif erlangs, en je bent er meteen.")}
        ${kies("bladeren", "Lange lijst op de telefoon", [["blad", "Per bladzijde"], ["alles", "Alles onder elkaar"]])}</div>
      <h3>Wat je van iemand ziet</h3><div class="form">
        ${kies("rondje", "Voor de naam", [["foto", "Foto, of anders de eerste letter"], ["initialen", "Foto, of anders de initialen"], ["letter", "Altijd de eerste letter"], ["niets", "Niets"]])}
        ${kies("regel", "Onder de naam", [["beide", "Mailadres en nummer"], ["mail", "Mailadres"], ["nummer", "Nummer"], ["bedrijf", "Bedrijf"], ["plaats", "Plaats"], ["verjaardag", "Verjaardag"], ["niets", "Niets"]])}
        ${kies("knop", "Knop achter de naam", [["verwijderen", "Verwijderen"], ["bellen", "Bellen"], ["mailen", "Mailen"], ["niets", "Geen"]], "Alleen in een lijst. Verwijderen kan ook altijd als je een contact opent.")}</div>
      <h3>Lijst of tegels</h3><div class="form">
        ${kies("vorm", "Contacten tonen als", [["lijst", "Lijst"], ["tegels", "Tegels"]])}
        ${kies("ruimte", "Ruimte tussen de regels", [["ruim", "Ruim"], ["compact", "Compact"]])}</div>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon, is } = maakKeuzes({ api, me, root, id: "contactgedrag", standaard: STANDAARD, teken, na: () => {
    root.querySelector(".contact-voorbeeld").innerHTML = voorbeeld(); delen.contacts.teken();
  } });
  return { toon, is, alles };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createContactgedrag, instellingen: (d, naam) => { if (naam === "contactgedrag") d.toon(); } };
