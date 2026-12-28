// Keurt deze versie van Eigen Cloud een nieuwe uitgave goed? Draait binnen het image van een versie die al uit is, met de code die servers ook
// gebruiken (scripts/echt-nagaan.sh).   node --input-type=module - <naam> <versie> <annotaties.json als tekst> < scripts/echt-nagaan.mjs
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [naam, versie, tekst] = process.argv.slice(2), code = path.resolve("dist/cluster/uitgave.js");
if (!fs.existsSync(code)) { console.log("kent het kenmerk nog niet en installeert deze versie zoals altijd"); process.exit(0); }
const u = await import(pathToFileURL(code).href), wie = u.UITGEVERS.find((x) => `${naam}/` === x.voor);
if (!wie) { console.log(`kijkt niet naar uitgaven van ${naam}`); process.exit(0); }
// De twee bewijzen los van elkaar: valt er één ongemerkt weg, dan is er geen reserve meer.
const a = (JSON.parse(tekst || "{}").$manifest) ?? {}, los = async (weg) => { try { return !!(await u.keurKenmerk({ ...a, [weg]: "" }, wie)); } catch { return false; } };
if (tekst) {
  if (!(await los("nl.eigencloud.echt.github"))) console.log("::warning::herkent onze eigen handtekening onder deze versie niet");
  if (!(await los("nl.eigencloud.echt.handtekening"))) console.log("::warning::herkent de verklaring van GitHub bij deze versie niet");
}
for (const p of [wie.server, wie.webserver]) {
  const r = await u.resolveImage(`${naam}/${p}:v${versie}`);
  if (r.version !== versie || r.echt?.versie !== versie) throw new Error(`${p} ${versie} is niet nagekeken`);
}
console.log(`keurt versie ${versie} goed`);
process.exit(0);
