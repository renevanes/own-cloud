/**
 * De schermen die in de Android-app zitten, in elke andere taal: <uitvoer>/www-<taal>/… De app pakt daaruit wat er is en neemt
 * de rest (opmaak, lettertypen) uit www. Gradle draait dit bij het bouwen (android/app/build.gradle).
 *   node --import tsx scripts/taal-app.ts <uitvoer>
 */
import fs from "node:fs";
import path from "node:path";
import { BASIS, TALEN, vertaalBestand } from "../src/taal/index.js";

const top = path.resolve(import.meta.dirname, ".."), uit = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Geef de map voor de uitvoer op");
// Zelfde plaatsen als copyWebAssets in build.gradle: [map in de repository, map in www].
const MAPPEN = [["web-console", ""], ["web/shared", "shared"], ["web/kluis", "kluis"], ["android/app/src/main/www", ""]];

for (const taal of TALEN.filter((t) => t !== BASIS)) {
  const doel = path.join(uit, `www-${taal}`);
  fs.rmSync(doel, { recursive: true, force: true });
  for (const [van, naar] of MAPPEN) for (const f of fs.readdirSync(path.join(top, van), { recursive: true }) as string[]) {
    if (!/\.(js|html)$/.test(f)) continue;
    const bron = fs.readFileSync(path.join(top, van, f), "utf8"), tekst = vertaalBestand(taal, `${van}/${f.replaceAll(path.sep, "/")}`, bron);
    if (tekst === bron) continue;
    fs.mkdirSync(path.dirname(path.join(doel, naar, f)), { recursive: true }); fs.writeFileSync(path.join(doel, naar, f), tekst);
  }
}
