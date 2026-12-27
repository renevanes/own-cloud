import { maakGedrag } from "../gedrag.js";

/** Hoe Agenda werkt: wat er in een nieuwe afspraak staat en wat je ziet. Het scherm staat in web/features/agendagedrag.js. */
export const agendagedrag = maakGedrag("agendagedrag", {
  duur: ["60", "15", "30", "45", "90", "120"], herinnering: ["geen", "0", "10", "30", "60", "1440"],
  weergave: ["laatst", "maand", "week", "lijst", "dag", "drie", "werkweek", "jaar"], begin: ["7", "0", "5", "6", "8", "9", "10"], weeknummers: ["ja", "nee"], maand: ["stippen", "namen"], taken: ["ja", "nee"],
});
