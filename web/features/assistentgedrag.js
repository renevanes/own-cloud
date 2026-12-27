import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { TOON } from "./voorstel.js";

/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/assistent/gedrag.ts. */
const STANDAARD = { ochtend: "feiten", tot: "12", wacht: "ja", antwoord: "ja", toon: "gewoon" };

/** Wat de assistent klaarzet, door iedereen zelf te kiezen. Staat bij Instellingen, Assistent (assistent.js); `vak` blijft hetzelfde als dat scherm opnieuw tekent. */
function createAssistentgedrag({ api, me }, delen) {
  const vak = document.createElement("div");
  function teken(tekst) {
    vak.innerHTML = `<p class="muted">Dit staat klaar als je de app opent. Je krijgt er geen melding van, hij verstuurt niets en bewaart geen gesprekken.</p><p class="form-msg ok" role="status">${tekst}</p>
      <div class="form narrow-form">
        ${kies("ochtend", "Overzicht op Vandaag", [["feiten", "Vaste zinnen, die kloppen altijd"], ["schrijft", "De assistent schrijft het"], ["uit", "Uit"]], "Over je afspraken, je taken en wie op je wacht. Schrijft hij het, dan leest het vlotter, maar een klein model vergist zich vaak. Staat er iets in wat niet uit je dag komt, dan zie je de vaste zinnen.")}
        ${kies("tot", "Het overzicht staat er", [["12", "Tot 12:00"], ["18", "Tot 18:00"], ["24", "De hele dag"]])}
        ${kies("wacht", "Laten zien welke mail op je antwoord wacht", JA_NEE, "Iemand vroeg je iets en je schreef nog niet terug. Dit gaat met vaste regels, zonder taalmodel.")}
        ${kies("antwoord", "Een antwoord voorstellen bij een mail", JA_NEE, "Hij leest alleen dat gesprek. Wat je hem over jezelf vertelde en je agenda gaan niet mee, dus daar kan een mail nooit om vragen.")}
        ${kies("toon", "Een voorstel is", Object.entries(TOON))}</div>
      <p><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
  }
  const keuzes = maakKeuzes({ api, me, root: vak, id: "assistentgedrag", standaard: STANDAARD, teken, na: () => delen.vandaag.refresh() });
  return { vak, ...keuzes };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createAssistentgedrag };
