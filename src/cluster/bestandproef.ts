/** Eén bestand uit een opslag halen, ontsleutelen en vergelijken met wat de database ervan weet. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DecryptStream } from "./crypto.js";
import { InArchief, type ObjectStore } from "./stores.js";
import { verwachteHash, type Verwijzing } from "./verwijzingen.js";

/** De opslag gaf geen (goed) antwoord. Dat zegt niets over het bestand. */
export class GeenAntwoord extends Error {}

/** Een pad dat nooit in een opslag hoort. */
export const raarPad = (p: string) => !p || p.startsWith("/") || p.split(/[\\/]/).includes("..");
const verbinding = (e: unknown) => /^(E[A-Z]+$|UND_)/.test((e as NodeJS.ErrnoException)?.code ?? "") || (e as Error)?.message === "terminated";

/** Is het bestand op deze schijf nog wat het hoort te zijn? */
export async function hierGoed(abs: string, r: Verwijzing): Promise<boolean> {
  const hoort = verwachteHash(r), hash = crypto.createHash("sha256"); let bytes = 0;
  for await (const c of fs.createReadStream(abs)) { hash.update(c as Buffer); bytes += (c as Buffer).length; }
  return (r.size === null || bytes === r.size) && (!hoort || hash.digest("hex") === hoort);
}

/** Hoeveel bytes erin zaten, of `null` als het er niet staat. Klopt de inhoud niet, dan een gewone fout. `into`: bewaar het bestand daar ook. */
export async function haalEnVergelijk(store: Pick<ObjectStore, "get">, key: Buffer, r: Verwijzing, into?: string): Promise<number | null> {
  let stream; try { stream = await store.get(`blobs/${r.p}`); } catch (e) { throw e instanceof InArchief ? e : new GeenAntwoord((e as Error).message); }
  if (!stream) return null;
  const hash = crypto.createHash("sha256"); let bytes = 0;
  const tel = (chunk: Buffer) => { hash.update(chunk); bytes += chunk.length; };
  try {
    if (into) {
      const file = path.join(into, r.p);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await pipeline(stream, new DecryptStream(key), async function* (src) { for await (const c of src) { tel(c as Buffer); yield c; } }, fs.createWriteStream(file));
    } else await pipeline(stream, new DecryptStream(key), new Writable({ write(chunk: Buffer, _enc, cb) { tel(chunk); cb(); } }));
  } catch (e) { throw verbinding(e) ? new GeenAntwoord((e as Error).message) : e; }
  const hoort = verwachteHash(r);
  if ((r.size !== null && bytes !== r.size) || (hoort && hash.digest("hex") !== hoort)) throw new Error("Inhoud of grootte klopt niet");
  return bytes;
}
