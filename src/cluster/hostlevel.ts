import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
export { HOST_LEVEL } from "./cloudinit.js";

/** Staan de gegevens op deze server in een map met ons eigen slot (schijfslot in cloudinit.ts)? */
export function eigenSlot(): boolean {
  try { return JSON.parse(fs.readFileSync(path.join(config.dataDir, "updater.json"), "utf8")).slot === true; } catch { return false; }
}

/** Hoe dicht deze server zelf zit (cloudinit.ts zet het in updater.json). null: niet door ons ingericht. */
export function hostLevel(): number | null {
  try { return Number(JSON.parse(fs.readFileSync(path.join(config.dataDir, "updater.json"), "utf8")).v) || 1; } catch { return null; }
}
