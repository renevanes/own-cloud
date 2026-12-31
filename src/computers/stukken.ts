/**
 * Een groot bestand in stukken ontvangen. Valt de verbinding weg of gaat de laptop dicht, dan gaat het programma verder waar het was.
 * De stand staat in het geheugen: start de server opnieuw of neemt een andere het over, dan begint dat ene bestand van voren af aan.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fail } from "../bestanden/basis.js";
import { uploadDir } from "../bestanden/store.js";
import { boundedWork, reserveSpace } from "../work.js";

const MAX_TEGELIJK = 8, LEEFT = 24 * 3600e3, MAXIMUM = Number(process.env.EIGEN_MAX_UPLOAD_BYTES ?? 8 * 1024 ** 3);
interface Stuk { computer: string; dir: string; bestand: string; grootte: number; tot: number; hash: crypto.Hash; bezig: boolean; op: number; laatVrij: ReturnType<typeof reserveSpace> }
const stukken = new Map<string, Stuk>();

export function gooiWeg(id: string) {
  const s = stukken.get(id); if (!s) return;
  stukken.delete(id); s.laatVrij(); fs.rmSync(s.dir, { recursive: true, force: true });
}
const ruimOp = (nu = Date.now()) => { for (const [id, s] of stukken) if (!s.bezig && nu - s.op > LEEFT) gooiWeg(id); };

export function begin(computer: string, eigenaar: number, grootte: number): string {
  ruimOp();
  if (grootte > MAXIMUM) throw fail(413, "Bestand is te groot");
  const mijn = [...stukken].filter(([, s]) => s.computer === computer && !s.bezig).sort((a, b) => a[1].op - b[1].op);
  while (mijn.length >= MAX_TEGELIJK) gooiWeg(mijn.shift()![0]); // het programma kwam er niet meer op terug
  const laatVrij = reserveSpace(eigenaar, grootte, { duur: LEEFT }), dir = uploadDir(), id = crypto.randomUUID();
  stukken.set(id, { computer, dir, bestand: path.join(dir, "0"), grootte, tot: 0, hash: crypto.createHash("sha256"), bezig: false, op: Date.now(), laatVrij });
  return id;
}
export function vind(id: string, computer: string): Stuk {
  const s = stukken.get(id);
  if (!s || s.computer !== computer) throw fail(404, "Dit bestand moet opnieuw worden gestuurd");
  return s;
}
/** Zet er een stuk achteraan. Breekt het af, dan telt wat er al aankwam. */
export async function vulAan(id: string, computer: string, vanaf: number, bron: Readable): Promise<number> {
  const s = vind(id, computer);
  if (s.bezig || vanaf !== s.tot) throw Object.assign(fail(409, "Dit stuk past niet achter wat er al is"), { tot: s.tot });
  s.bezig = true;
  let laatste: Promise<unknown> = Promise.resolve();
  try {
    const tel = new Transform({ transform(deel, _soort, klaar) {
      if (s.tot + deel.length > s.grootte) return klaar(fail(413, "Bestand is te groot"));
      // Zelf schrijven: alleen wat echt op schijf staat telt mee, ook als de verbinding halverwege wegvalt.
      laatste = fs.promises.appendFile(s.bestand, deel).then(() => { s.tot += deel.length; s.hash.update(deel); klaar(); }, klaar);
    } });
    tel.resume();
    await boundedWork("computers", 4, () => pipeline(bron, tel));
  } finally { await laatste; s.bezig = false; s.op = Date.now(); }
  return s.tot;
}
/** Alles is er: het bestand, klaar om in de cloud te zetten. Roep daarna gooiWeg aan. */
export function rondAf(id: string, computer: string): { bestand: string; grootte: number; sha256: string } {
  const s = vind(id, computer);
  if (s.bezig || s.tot !== s.grootte) throw Object.assign(fail(409, "Dit bestand is nog niet helemaal aangekomen"), { tot: s.tot });
  if (!fs.existsSync(s.bestand)) fs.writeFileSync(s.bestand, "");
  return { bestand: s.bestand, grootte: s.grootte, sha256: s.hash.copy().digest("hex") };
}
export function vergeetVoorTests() { for (const id of [...stukken.keys()]) gooiWeg(id); }
