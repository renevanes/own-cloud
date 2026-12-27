/** Het begin van de bundel: wat de app aanroept. */
import { antwoord, bewaar, klaar } from "./brug.js";
import { routes, vraag, type Vraag } from "../telefoon.js";

Object.assign(globalThis, {
  __kernAntwoord: antwoord,
  __kernRoutes: routes,
  __kernVraag: (nr: number, v: Vraag) => void vraag(v, (b) => bewaar(nr, b)).then((r) => klaar(nr, r)),
});
