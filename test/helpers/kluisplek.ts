import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let map = "";
/**
 * Een lege map met de kluis van de beheerconsole. De console leest de plek van de kluis maar één keer, en in de browser draaien
 * meer bestanden na elkaar in één proces: daarom één map per proces, leeg aan het begin van elke proef.
 */
export function kluisplek() {
  if (map) fs.rmSync(map, { recursive: true, force: true });
  map ||= fs.mkdtempSync(path.join(os.tmpdir(), "console-"));
  fs.mkdirSync(map, { recursive: true });
  process.env.EIGEN_VAULT = path.join(map, "kluis.json");
  return map;
}
