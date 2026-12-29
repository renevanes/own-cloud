import { assistentgedrag } from "./assistent/gedrag.js";
import { bestandengedrag } from "./bestanden/gedrag.js";
import { agendagedrag } from "./calendar/gedrag.js";
import { contactgedrag } from "./contacten/gedrag.js";
import { eigenfoto } from "./eigenfoto.js";
import { kluisgedrag } from "./kluis/gedrag.js";
import { mailgedrag } from "./mail/gedrag.js";
import { fotogedrag } from "./photos/gedrag.js";
import { sneltoetsen } from "./sneltoetsen.js";
import { notitiegedrag, takengedrag } from "./taken/gedrag.js";
import { thema } from "./thema.js";

/** Elk onderdeel met een scherm "Hoe … werkt" (src/gedrag.ts). Een nieuw soort hoeft alleen hier bij, en met zijn sleutel in src/users.ts. Ook het thema en je eigen foto erachter gaan zo mee. */
export const GEDRAGEN = [mailgedrag, agendagedrag, contactgedrag, fotogedrag, bestandengedrag, takengedrag, notitiegedrag, kluisgedrag, assistentgedrag, sneltoetsen, thema, eigenfoto];
