import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { WEERGAVEN } from "./bestandrijen.js";
import { foldSections } from "./fold.js";

/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/bestanden/gedrag.ts. */
const STANDAARD = { weergave: "laatst", sorteer: "naam", mappen: "boven", voorbeeld: "ja", regel: "beide" };

/** Hoe Bestanden werkt: de weergave, de volgorde en wat je van een bestand ziet, door iedereen zelf te kiezen. */
function createBestandengedrag({ api, esc, me, section }, delen) {
  const root = section("bestandengedrag", "Hoe Bestanden werkt"), fold = { open: "Weergave" };
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Hoe Bestanden werkt</h2><p class="muted">Zo zie je je bestanden, op al je apparaten.</p></header><p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>
      <h3>Weergave</h3><div class="form">
        ${kies("weergave", "Bestanden openen met", [["laatst", "Wat ik het laatst koos"], ...Object.entries(WEERGAVEN).map(([id, w]) => [id, w.naam])], "Wisselen kan altijd met de knop Weergave boven je bestanden. Elk apparaat onthoudt zijn eigen weergave.")}
        ${kies("voorbeeld", "Kleine voorbeelden van foto's", JA_NEE)}
        ${kies("regel", "Onder de naam", [["beide", "Grootte en datum"], ["datum", "Datum"], ["grootte", "Grootte"], ["niets", "Niets"]], "Bij Details staat alles er altijd.")}</div>
      <h3>Volgorde</h3><div class="form">
        ${kies("sorteer", "Een map openen", [["naam", "Op naam"], ["naam-af", "Op naam, van Z naar A"], ["nieuw", "Nieuwste eerst"], ["oud", "Oudste eerst"], ["groot", "Grootste eerst"], ["klein", "Kleinste eerst"], ["soort", "Op soort"]])}
        ${kies("mappen", "Mappen", [["boven", "Bovenaan"], ["tussen", "Tussen de bestanden"]])}</div>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon, is } = maakKeuzes({ api, me, root, id: "bestandengedrag", standaard: STANDAARD, teken, na: (w) => delen.bestanden.keuze(w) });
  return { toon, is, alles, /** Met welke weergave Bestanden opent; null = wat je het laatst koos. */ weergave: () => (is("weergave", "laatst") ? null : alles().weergave) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createBestandengedrag, instellingen: (d, naam) => { if (naam === "bestandengedrag") d.toon(); } };
