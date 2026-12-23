/**
 * Vertalingen bijhouden (taal/LEESMIJ.md).
 *   npm run taal          laat zien welke teksten nog geen vertaling hebben
 *   npm run taal -- bij   zet ze met een lege vertaling klaar in taal/<taal>/…, en haalt weg wat nergens meer voorkomt
 */
import { bijwerken, ontbreekt } from "../src/taal/nakijken.js";

if (process.argv[2] === "bij") for (const r of bijwerken()) console.log(r);
const mist = ontbreekt();
for (const m of mist) console.log(`${m.taal}  ${m.bestand}: ${m.sleutel}`);
console.log(mist.length ? `\n${mist.length} teksten zonder vertaling. Vul ze in bij taal/<taal>/<bestand>.json.` : "Alles is vertaald.");
process.exitCode = mist.length ? 1 : 0;
