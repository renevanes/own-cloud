import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { foldSections } from "./fold.js";
import { WEERGAVEN } from "./notitierijen.js";

/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/taken/gedrag.ts. */
const STANDAARD = { weergave: "laatst", sorteer: "gewijzigd", begin: "ja" };

/** Hoe Notities werkt: de weergave, de volgorde en wat je van een notitie ziet, door iedereen zelf te kiezen. */
function createNotitiegedrag({ api, esc, me, section }, delen) {
  const root = section("notitiegedrag", "Hoe Notities werkt"), fold = { open: "Weergave" };
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Hoe Notities werkt</h2><p class="muted">Zo zie je je notities, op al je apparaten.</p></header><p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>
      <h3>Weergave</h3><div class="form">
        ${kies("weergave", "Notities openen met", [["laatst", "Wat ik het laatst koos"], ...Object.entries(WEERGAVEN).map(([id, w]) => [id, w.naam])], "Wisselen kan altijd met de knop Weergave boven je notities. Elk apparaat onthoudt zijn eigen weergave.")}
        ${kies("begin", "Het begin van de tekst tonen", JA_NEE, "Kies Nee als er iemand mee kan kijken: dan zie je alleen de titels.")}</div>
      <h3>Volgorde</h3><div class="form">
        ${kies("sorteer", "Notities zetten", [["gewijzigd", "Laatst gewijzigd bovenaan"], ["gemaakt", "Nieuwste bovenaan"], ["titel", "Op titel"]], "Wat je bovenaan zet, blijft bovenaan.")}</div>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon, is } = maakKeuzes({ api, me, root, id: "notitiegedrag", standaard: STANDAARD, teken, na: (w) => delen.notities.keuze(w) });
  return { toon, is, alles, /** Met welke weergave Notities opent; null = wat je het laatst koos. */ weergave: () => (is("weergave", "laatst") ? null : alles().weergave) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createNotitiegedrag, instellingen: (d, naam) => { if (naam === "notitiegedrag") d.toon(); } };
