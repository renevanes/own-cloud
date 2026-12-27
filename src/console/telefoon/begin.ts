/** Het begin van de bundel: wat de app aanroept. */
import { antwoord, bewaar, bezig, klaar, wakker } from "./brug.js";
import { meldBezig } from "../overstap.js";
import { opWakker } from "../starten.js";
import { routes, vraag, type Vraag } from "../telefoon.js";

meldBezig(bezig);
opWakker(wakker);
Object.assign(globalThis, {
  __kernAntwoord: antwoord,
  __kernRoutes: routes,
  __kernVraag: (nr: number, v: Vraag) => void vraag(v, (b) => bewaar(nr, b)).then((r) => klaar(nr, r)),
});
