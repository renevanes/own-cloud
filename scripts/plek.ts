/**
 * Een foutmelding uit de app noemt soms een plek in /app.js in plaats van in een los bestand: dan kon de telefoon de cloud niet vragen waar dat is
 * (src/webbundel.ts). Zet je kopie op dezelfde versie als die cloud en laat dit het uitzoeken.
 *
 *   npx tsx scripts/plek.ts [taal=nl] 1955:2714 107:33 …
 */
import { plekken } from "../src/webbundel.js";
import { webSchil } from "../src/webschil.js";

const waar = process.argv.slice(2).filter((a) => /^\d+:\d+$/.test(a)), taal = process.argv.slice(2).find((a) => /^[a-z]{2}$/.test(a));
if (!waar.length) { console.error("Geef de plekken uit /app.js, bijvoorbeeld 1955:2714"); process.exit(1); }
const { kaart } = await webSchil("web", taal);
plekken(kaart, waar).forEach((p, i) => console.log(`${waar[i]}  ${p ?? "staat niet in deze versie"}`));
process.exit(0);
