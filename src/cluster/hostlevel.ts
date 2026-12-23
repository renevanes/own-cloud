import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
export { HOST_LEVEL } from "./cloudinit.js";

/** Hoe dicht deze server zelf zit (cloudinit.ts zet het in updater.json). null: niet door ons ingericht. */
export function hostLevel(): number | null {
  try { return Number(JSON.parse(fs.readFileSync(path.join(config.dataDir, "updater.json"), "utf8")).v) || 1; } catch { return null; }
}
