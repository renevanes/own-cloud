import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { foldSections } from "./fold.js";
import { zetDuur } from "./snel.js";

/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/calendar/gedrag.ts. */
const STANDAARD = { duur: "60", herinnering: "geen", weergave: "laatst", begin: "7", weeknummers: "ja", taken: "ja" };

/** Hoe Agenda werkt: wat er in een nieuwe afspraak staat en wat je in de agenda ziet, door iedereen zelf te kiezen. */
function createAgendagedrag({ api, esc, me, section, agenda }) {
  const root = section("agendagedrag", "Hoe Agenda werkt"), fold = { open: "Nieuwe afspraak" };
  const start = () => zetDuur(Number(alles().duur));
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Hoe Agenda werkt</h2><p class="muted">Zo werkt Agenda voor jou, op al je apparaten.</p></header><p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>
      <h3>Nieuwe afspraak</h3><div class="form">
        ${kies("duur", "Hoe lang een afspraak duurt", [["15", "Een kwartier"], ["30", "Een half uur"], ["45", "45 minuten"], ["60", "Een uur"], ["90", "Anderhalf uur"], ["120", "Twee uur"]], "Ook bij snel toevoegen op Vandaag. Je past het per afspraak nog aan.")}
        ${kies("herinnering", "Herinnering", [["geen", "Geen"], ["0", "Bij het begin"], ["10", "10 min vooraf"], ["30", "30 min vooraf"], ["60", "1 uur vooraf"], ["1440", "1 dag vooraf"]], "Staat vast ingevuld bij een afspraak met een tijd.")}</div>
      <h3>Wat je ziet</h3><div class="form">
        ${kies("weergave", "Agenda openen met", [["laatst", "Wat ik het laatst koos"], ["maand", "Maand"], ["week", "Week"], ["lijst", "Lijst"]])}
        ${kies("begin", "De week begint bovenaan bij", [["0", "0 uur"], ["5", "5 uur"], ["6", "6 uur"], ["7", "7 uur"], ["8", "8 uur"], ["9", "9 uur"], ["10", "10 uur"]], "Eerdere uren zie je door omhoog te schuiven.")}
        ${kies("weeknummers", "Weeknummers in de maand", JA_NEE)}
        ${kies("taken", "Taken met een datum tonen", JA_NEE)}</div>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon, is } = maakKeuzes({ api, me, root, id: "agendagedrag", standaard: STANDAARD, teken, na: (w) => {
    start(); if ("begin" in w) document.querySelector("#calWeek").replaceChildren(); // anders blijft hij staan waar je had geschoven
    agenda.gewijzigd();
  } });
  return {
    toon, start, is,
    /** In milliseconden. */
    duur: () => Number(alles().duur) * 6e4, begin: () => Number(alles().begin),
    /** Met welke weergave de agenda opent; niets = wat je het laatst koos. */
    weergave: () => (is("weergave", "laatst") ? null : alles().weergave),
    /** De herinnering voor een nieuwe afspraak, in minuten vooraf. Een hele dag begint om middernacht: daar vullen we niets in. */
    herinnering: (heleDag) => (heleDag || is("herinnering", "geen") ? null : Number(alles().herinnering)),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createAgendagedrag, instellingen: (d, naam) => { if (naam === "agendagedrag") d.toon(); } };
