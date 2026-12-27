/** Het begin van de bundel: wat de app aanroept. */
import { antwoord, klaar } from "./brug.js";
import { vraag } from "../telefoon.js";

Object.assign(globalThis, {
  __kernAntwoord: antwoord,
  __kernVraag: (nr: number, v: Parameters<typeof vraag>[0]) => void vraag(v).then((r) => klaar(nr, r)),
});
