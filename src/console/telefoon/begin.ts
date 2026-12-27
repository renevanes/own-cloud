/** Het begin van de bundel: wat de app aanroept. */
import { antwoord, klaar } from "./brug.js";
import { routes, vraag, type Vraag } from "../telefoon.js";

Object.assign(globalThis, {
  __kernAntwoord: antwoord,
  __kernRoutes: routes,
  __kernVraag: (nr: number, v: Vraag) => void vraag(v).then((r) => klaar(nr, r)),
});
