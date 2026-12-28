/**
 * Een bestand door een bewerking heen sturen (versleutelen, tellen). Met `a.pipe(b)` komt een fout in `a` nergens aan en stopt daardoor het hele
 * programma: een bestand dat net weg is legt dan de cloud stil. Hier komt zo'n fout bij `b` uit, dus bij wie het leest, en als die ophoudt
 * gaat `a` ook dicht.
 */
import { pipeline, Readable, type Duplex } from "node:stream";

export function door<T extends Duplex>(bron: Readable, naar: T): T {
  naar.on("error", () => {}); // wie leest krijgt de fout zelf ook; leest er niemand meer, dan is hij niet erg
  pipeline(bron, naar, () => {});
  return naar;
}

/**
 * Een bestand wegbrengen naar iets wat meteen kan weigeren, nog voordat er iemand uit het bestand leest. Dan blijft het open staan, en is het
 * tijdelijke bestand intussen weg, dan stopt die fout het hele programma. Hier sluit de bron altijd en komt alleen de weigering naar buiten.
 */
export async function metBron<T>(bron: unknown, doe: () => Promise<T>): Promise<T> {
  if (!(bron instanceof Readable)) return doe();
  bron.on("error", () => {}); // wie leest krijgt de fout zelf
  try { return await doe(); } finally { bron.destroy(); }
}
