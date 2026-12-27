/** Vragen aan Microsoft Graph over een heel bedrijf. Alleen lezen. */
import { DaarWeg, Later, netwerk, Verlopen, wachttijd } from "../gdrive/lezer.js";
import { MICROSOFT } from "../gdrive/onedrive.js";
import { fout, type Koppeling } from "../koppelingen/basis.js";

export const WIE = "Microsoft";
/** We mogen er niet bij, of dit account heeft het niet. */
export class Niet extends Error { statusCode = 409; constructor() { super("Microsoft laat dit niet toe."); } }
export const basis = () => `${MICROSOFT.basis}/v1.0`;

/** Van een geweigerd antwoord een fout die zegt wat we moeten doen. */
export function weiger(status: number, tekst: string, kop: Record<string, string>): never {
  let code = ""; try { code = (JSON.parse(tekst) as { error?: { code?: string } }).error?.code ?? ""; } catch { /* dan alleen het nummer */ }
  if (status === 429 || status >= 500) throw new Later(wachttijd(kop), WIE);
  // De toegang is net verlopen of ingetrokken: de volgende keer halen we een nieuwe.
  if (status === 401) throw new Later(60, WIE);
  if (status === 410 || /^(?:syncState|resync)/i.test(code)) throw new Verlopen();
  if (status === 403 || /^Mailbox/i.test(code)) throw new Niet();
  if (status === 404) throw new DaarWeg();
  throw fout(`Microsoft gaf een fout (${status}).`, 424);
}
/** Een pad onder v1.0, of het hele adres van een volgend blad. Naar een ander adres dan Graph gaat het nooit (hosts). */
export async function vraag<T>(k: Koppeling, pad: string, kop?: Record<string, string>): Promise<T> {
  let r; try { r = await k.haal(pad.startsWith("/") ? basis() + pad : pad, { max: 32 * 1024 ** 2, tijd: 60_000, kop }); } catch (e) { throw netwerk(e, WIE); }
  if (!r.ok) weiger(r.status, r.tekst, r.kop);
  return r.json<T>();
}
export interface Blad<T> { value?: T[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string }
/** Alle bladen achter elkaar, tot `max`. */
export async function alles<T>(k: Koppeling, pad: string, max = 20_000): Promise<T[]> {
  const uit: T[] = []; let blad = await vraag<Blad<T>>(k, pad);
  for (;;) { uit.push(...(blad.value ?? [])); if (!blad["@odata.nextLink"] || uit.length >= max) return uit; blad = await vraag<Blad<T>>(k, blad["@odata.nextLink"]); }
}
/** Is het er, en mogen we erbij? */
export async function bestaat(k: Koppeling, pad: string): Promise<"ja" | "mag niet" | "nee"> {
  try { await vraag(k, pad); return "ja"; } catch (e) { if (e instanceof Niet) return "mag niet"; if (e instanceof DaarWeg) return "nee"; throw e; }
}
/** Een paar tegelijk. Microsoft staat er per postvak vier toe; de agenda van dezelfde persoon kan ook net bezig zijn. */
export async function samen<T>(l: T[], doe: (x: T) => Promise<unknown>, tegelijk = 3): Promise<void> {
  let i = 0; await Promise.all(Array.from({ length: Math.min(tegelijk, l.length) }, async () => { while (i < l.length) await doe(l[i++]); }));
}
