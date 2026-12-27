import { maakGedrag } from "../gedrag.js";

/** Hoe Taken werkt: de weergave, waar je mee begint en hoeveel je van een taak ziet. Het scherm staat in web/features/takengedrag.js. */
export const takengedrag = maakGedrag("takengedrag", { weergave: ["laatst", "datum", "lijst", "week", "bord"], begin: ["alles", "vandaag"], regels: ["ruim", "compact"], notitie: ["nee", "ja"] });
/** Hoe Notities werkt: de weergave, de volgorde en of je het begin van de tekst ziet. Het scherm staat in web/features/notitiegedrag.js. */
export const notitiegedrag = maakGedrag("notitiegedrag", { weergave: ["laatst", "lijst", "compact", "tegels"], sorteer: ["gewijzigd", "gemaakt", "titel"], begin: ["ja", "nee"] });
