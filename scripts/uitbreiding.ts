/** Controleert een uitbreiding vóór je haar deelt: npm run uitbreiding -- mijn-uitbreiding.html (zie BOUWEN.md). */
import fs from "node:fs";
import { inTaal, leesManifest, vingerafdruk, waarschuwingen } from "../src/uitbreidingen/manifest.js";

const bestanden = process.argv.slice(2);
if (!bestanden.length) { console.error("Usage: npm run uitbreiding -- <file.html> [more files]"); process.exit(2); }
let mis = false;
for (const b of bestanden) {
  try {
    const html = fs.readFileSync(b, "utf8"), m = leesManifest(html);
    console.log(`${b}: ok\n  ${inTaal(m.name, "en")} ${m.version} (${m.id}) by ${m.author}\n  rights: ${m.rights.join(", ") || "none"}\n  hosts: ${m.hosts.join(", ") || "none"}\n  sha256: ${vingerafdruk(html)}`);
    for (const w of waarschuwingen(html)) console.log(`  warning: ${w}`);
  } catch (e) { mis = true; console.error(`${b}: ${(e as Error).message}`); }
}
process.exit(mis ? 1 : 0);
