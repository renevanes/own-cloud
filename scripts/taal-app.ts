/**
 * De schermen die in de Android-app zitten, in elke andere taal: <uitvoer>/www-<taal>/… De app pakt daaruit wat er is en neemt
 * de rest (opmaak, lettertypen) uit www. Gradle draait dit bij het bouwen (android/app/build.gradle).
 * Ook <uitvoer>/taal-<taal>.json, met wat de Java-code van de app zegt (android/core Vertaler), en in <res> de namen die Android
 * zelf toont (values-<taal>).
 *   node --import tsx scripts/taal-app.ts <uitvoer> <res>
 */
import fs from "node:fs";
import path from "node:path";
import { BASIS, TALEN, vertaalBestand, vertaling } from "../src/taal/index.js";
import { appWoorden, tekstenXml } from "../src/taal/java.js";

const top = path.resolve(import.meta.dirname, ".."), uit = path.resolve(process.argv[2] ?? ""), res = path.resolve(process.argv[3] ?? `${uit}-res`);
if (!process.argv[2]) throw new Error("Geef de map voor de uitvoer op");
// Zelfde plaatsen als copyWebAssets in build.gradle: [map in de repository, map in www].
const MAPPEN = [["web-console", ""], ["web/shared", "shared"], ["web/kluis", "kluis"], ["android/app/src/main/www", ""]], VALUES = "android/app/src/main/res/values";

for (const taal of TALEN.filter((t) => t !== BASIS)) {
  const doel = path.join(uit, `www-${taal}`);
  fs.rmSync(doel, { recursive: true, force: true });
  for (const [van, naar] of MAPPEN) for (const f of fs.readdirSync(path.join(top, van), { recursive: true }) as string[]) {
    if (!/\.(js|html)$/.test(f)) continue;
    const bron = fs.readFileSync(path.join(top, van, f), "utf8"), tekst = vertaalBestand(taal, `${van}/${f.replaceAll(path.sep, "/")}`, bron);
    if (tekst === bron) continue;
    fs.mkdirSync(path.dirname(path.join(doel, naar, f)), { recursive: true }); fs.writeFileSync(path.join(doel, naar, f), tekst);
  }
  fs.writeFileSync(path.join(uit, `taal-${taal}.json`), JSON.stringify(appWoorden(taal, top)));
  for (const f of fs.readdirSync(path.join(top, VALUES))) {
    const namen = Object.entries(tekstenXml(fs.readFileSync(path.join(top, VALUES, f), "utf8")));
    if (!namen.length) continue;
    const zoek = vertaling(taal, `${VALUES}/${f}`), map = path.join(res, `values-${taal}`);
    fs.mkdirSync(map, { recursive: true });
    fs.writeFileSync(path.join(map, f), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${namen.map(([n, t]) => `    <string name="${n}">${(zoek(t, true) ?? t).replaceAll("'", "\\'")}</string>\n`).join("")}</resources>\n`);
  }
}
