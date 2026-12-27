import { kies, maakKeuzes } from "/shared/gedrag.js";
import { WEERGAVEN } from "./fotoweergave.js";
import { foldSections } from "./fold.js";

/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/photos/gedrag.ts. */
const STANDAARD = { weergave: "laatst", kopjes: "passend", rand: "rond", opfoto: "tekens" };

/** Hoe Foto's werkt: hoe groot je ze ziet, met welke kopjes en wat erop staat, door iedereen zelf te kiezen. */
function createFotogedrag({ api, esc, me, section, fotolijst }) {
  const root = section("fotogedrag", "Hoe Foto's werkt"), fold = { open: "Weergave" };
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Hoe Foto's werkt</h2><p class="muted">Zo zie je je foto's, op al je apparaten.</p></header><p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>
      <h3>Weergave</h3><div class="form">
        ${kies("weergave", "Foto's openen met", [["laatst", "Wat ik het laatst koos"], ...Object.entries(WEERGAVEN).map(([id, w]) => [id, w.naam])], "Wisselen kan altijd met de knop Weergave boven je foto's, of met twee vingers op de foto's. Elk apparaat onthoudt zijn eigen weergave.")}
        ${kies("kopjes", "Kopjes tussen je foto's", [["passend", "Wat bij de weergave past"], ["dag", "Per dag"], ["maand", "Per maand"], ["jaar", "Per jaar"], ["geen", "Geen"]])}</div>
      <h3>Op de foto</h3><div class="form">
        ${kies("opfoto", "Wat er op een foto staat", [["tekens", "Of het een video of favoriet is"], ["datum", "Ook de datum"], ["naam", "Ook de beschrijving of naam"], ["niets", "Niets"]])}
        ${kies("rand", "Randen", [["rond", "Ronde hoeken"], ["strak", "Recht, dicht tegen elkaar"]])}</div>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon, is } = maakKeuzes({ api, me, root, id: "fotogedrag", standaard: STANDAARD, teken, na: (w) => fotolijst.keuze(w) });
  return { toon, is, alles, /** Met welke weergave Foto's opent; null = wat je het laatst koos. */ weergave: () => (is("weergave", "laatst") ? null : alles().weergave) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotogedrag, instellingen: (d, naam) => { if (naam === "fotogedrag") d.toon(); } };
