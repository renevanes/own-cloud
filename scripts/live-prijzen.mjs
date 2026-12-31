/**
 * Leest één keer de prijslijst van UpCloud (GET /price) en laat de namen en prijzen van de servers zien. Meer kan dit bestand niet: het laadt niets anders
 * in, kent één adres, volgt geen doorverwijzing en probeert het niet opnieuw. Van een fout staat er alleen het nummer, want een antwoord kan iets over het
 * account zeggen en het logboek is openbaar. Alleen voor "Live-test bij een aanbieder", met "Alleen prijzen lezen". test/live-prijzen.test.ts bewaakt dit.
 */
const LIJST = "https://api.upcloud.com/1.3/price";
/** Alleen de openbare plekken: een lijst kan ook een plek noemen die van het account zelf is. */
const PLEKKEN = ["nl-ams1", "de-fra1", "fi-hel1", "se-sto1"];

const token = process.env.UPCLOUD_TOKEN?.trim();
if (!token) { console.log("Er is geen sleutel van UpCloud. Er is niets gevraagd."); process.exit(2); }

const lees = async () => {
  const r = await fetch(LIJST, { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!r?.ok) return `De prijslijst is niet te lezen (${r ? r.status : "geen antwoord"}).`;
  const zones = (await r.json().catch(() => null))?.prices?.zone;
  return Array.isArray(zones) ? zones : "De prijslijst heeft een andere vorm dan verwacht.";
};
const zones = await lees();
if (typeof zones === "string") { console.log(zones); process.exit(1); }

/** Naam van het pakket → elke prijs die ervoor staat. */
const pakketten = new Map();
for (const z of zones) {
  if (!PLEKKEN.includes(z?.name)) continue;
  for (const [naam, v] of Object.entries(z)) {
    if (!/^[\w-]{1,80}$/.test(naam) || !/plan|starter|premium/i.test(naam) || typeof v?.price !== "number") continue;
    pakketten.set(naam, (pakketten.get(naam) ?? new Set()).add(v.price));
  }
}
for (const [naam, prijzen] of [...pakketten].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })))
  console.log(`${naam}: ${[...prijzen].sort((a, b) => a - b).map((p) => `${p} cent per uur, hooguit ${(p * 6.72).toFixed(2)} per maand`).join("; ")}`);
if (!pakketten.size) { console.log("Er staan geen pakketten in de prijslijst."); process.exit(1); }
