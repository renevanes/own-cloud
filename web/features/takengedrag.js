import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { foldSections } from "./fold.js";

/** De weergaven waaruit je kiest boven je taken. */
export const WEERGAVEN = {
  datum: { naam: "Op datum", uitleg: "Te laat, vandaag, morgen en verder", icoon: "opsomming" }, lijst: { naam: "Per lijst", uitleg: "Elke lijst met zijn eigen taken", icoon: "kopieer" },
  week: { naam: "Week", uitleg: "Een kolom per dag, om te plannen", icoon: "kolommen" }, bord: { naam: "Bord", uitleg: "Te doen, bezig, wacht en klaar", icoon: "bord" },
};
/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/taken/gedrag.ts. */
const STANDAARD = { weergave: "laatst", begin: "alles", regels: "ruim", notitie: "nee" };

/** Hoe Taken werkt: de weergave, waar je mee begint en hoeveel je van een taak ziet, door iedereen zelf te kiezen. */
function createTakengedrag({ api, esc, me, section }, delen) {
  const root = section("takengedrag", "Hoe Taken werkt"), fold = { open: "Weergave" };
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Hoe Taken werkt</h2><p class="muted">Zo zie je je taken, op al je apparaten.</p></header><p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>
      <h3>Weergave</h3><div class="form">
        ${kies("weergave", "Taken openen met", [["laatst", "Wat ik het laatst koos"], ...Object.entries(WEERGAVEN).map(([id, w]) => [id, w.naam])], "Wisselen kan altijd met de knop Weergave boven je taken. Elk apparaat onthoudt per lijst zijn eigen weergave.")}
        ${kies("begin", "Beginnen met", [["alles", "Alle taken"], ["vandaag", "Vandaag en te laat"]])}</div>
      <h3>Wat je van een taak ziet</h3><div class="form">
        ${kies("regels", "Regels", [["ruim", "Ruim"], ["compact", "Compact"]], "Bij Compact staat alles op één regel.")}
        ${kies("notitie", "Het begin van de notitie tonen", JA_NEE)}</div>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon, is } = maakKeuzes({ api, me, root, id: "takengedrag", standaard: STANDAARD, teken, na: (w) => delen.taken.keuze(w) });
  return { toon, is, alles, /** Met welke weergave Taken opent; null = wat je het laatst koos. */ weergave: () => (is("weergave", "laatst") ? null : alles().weergave) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createTakengedrag, instellingen: (d, naam) => { if (naam === "takengedrag") d.toon(); } };
