/**
 * De sleutel waarmee iets in de database op slot gaat (een koppeling, de code voor tweestapsinloggen). Elk onderdeel heeft er een, en ze volgen allemaal uit
 * het geheim van de cloud. Kreeg je cloud nieuwe sleutels (cluster/herkomst.ts), dan blijft open te maken wat er met een vorig geheim op slot ging. Wat er
 * daarna op slot gaat, doet dat met het nieuwe.
 */
import crypto from "node:crypto";
import { ookMet } from "./cluster/crypto.js";
import { config } from "./config.js";

const uit = (onderdeel: string, geheim: string) => crypto.createHash("sha256").update(`${onderdeel}:${geheim}`).digest();
const al = new Map<string, Buffer>();
let van = "";
export function slotsleutel(onderdeel: string): Buffer {
  if (van !== config.sessionSecret) { al.clear(); van = config.sessionSecret; }
  let k = al.get(onderdeel);
  if (!k) { k = uit(onderdeel, config.sessionSecret); ookMet(k, config.vorigeGeheimen.map((g) => uit(onderdeel, g))); al.set(onderdeel, k); }
  return k;
}
