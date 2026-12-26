/**
 * Een bestand door een bewerking heen sturen (versleutelen, tellen). Met `a.pipe(b)` komt een fout in `a` nergens aan en stopt daardoor het hele
 * programma: een bestand dat net weg is legt dan de cloud stil. Hier komt zo'n fout bij `b` uit, dus bij wie het leest, en als die ophoudt
 * gaat `a` ook dicht.
 */
import { pipeline, type Duplex, type Readable } from "node:stream";

export function door<T extends Duplex>(bron: Readable, naar: T): T {
  naar.on("error", () => {}); // wie leest krijgt de fout zelf ook; leest er niemand meer, dan is hij niet erg
  pipeline(bron, naar, () => {});
  return naar;
}
