import { maakGedrag } from "../gedrag.js";

/** Hoe Contacten werkt: de volgorde, de letters en wat je van iemand ziet. Het scherm staat in web/features/contactgedrag.js. */
export const contactgedrag = maakGedrag("contactgedrag", {
  sorteer: ["voornaam", "achternaam", "nieuwste"], kopjes: ["letter", "groep", "bedrijf", "geen"], letterbalk: ["ja", "nee"], naam: ["voor", "achter"], bladeren: ["blad", "alles"],
  vorm: ["lijst", "tegels"], rondje: ["foto", "initialen", "letter", "niets"], regel: ["beide", "mail", "nummer", "bedrijf", "plaats", "verjaardag", "niets"],
  knop: ["verwijderen", "bellen", "mailen", "niets"], ruimte: ["ruim", "compact"],
});
