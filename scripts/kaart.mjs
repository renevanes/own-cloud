/**
 * Maakt de kaart van Eigen Cloud (web/kaart), zodat er bij het kijken nooit iets naar een kaartdienst van buiten gaat.
 * Nodig in één map: de geojson-bestanden van Natural Earth (publiek domein, github.com/nvkelso/natural-earth-vector, map geojson)
 * die hieronder staan, en steden.json: de rijen van het npm-pakket all-the-cities (GeoNames, CC BY 4.0).
 *   node -e 'fs.writeFileSync("steden.json", JSON.stringify(require("all-the-cities")))'
 *   node scripts/kaart.mjs <map>
 */
import fs from "node:fs";
import path from "node:path";

const bron = process.argv[2], uit = new URL("../web/kaart/", import.meta.url).pathname;
if (!bron) { console.error("Geef de map met de bronbestanden"); process.exit(1); }
const lees = (naam) => JSON.parse(fs.readFileSync(path.join(bron, `${naam}.json`), "utf8")).features;

// ───────── Lijnen en vlakken ─────────
/** Punten die minder dan `marge` graden van de rechte lijn liggen vallen weg (Douglas-Peucker). */
function dunner(p, marge) {
  const houd = new Uint8Array(p.length), stapel = [[0, p.length - 1]]; houd[0] = houd[p.length - 1] = 1;
  while (stapel.length) {
    const [a, b] = stapel.pop(), [x1, y1] = p[a], dx = p[b][0] - x1, dy = p[b][1] - y1, l = dx * dx + dy * dy; let ver = 0, wie = 0;
    for (let i = a + 1; i < b; i++) {
      const t = l ? Math.max(0, Math.min(1, ((p[i][0] - x1) * dx + (p[i][1] - y1) * dy) / l)) : 0, d = Math.hypot(p[i][0] - x1 - t * dx, p[i][1] - y1 - t * dy);
      if (d > ver) { ver = d; wie = i; }
    }
    if (ver > marge) { houd[wie] = 1; stapel.push([a, wie], [wie, b]); }
  }
  return p.filter((_, i) => houd[i]);
}
/** Eén rij getallen per lijn: het beginpunt en daarna steeds het verschil, in 1/schaal graad. */
function pak(p, schaal, minimaal) {
  const r = []; let x = 0, y = 0, n = 0;
  for (const [lon, lat] of p) { const a = Math.round(lon * schaal), b = Math.round(lat * schaal); if (n && a === x && b === y) continue; r.push(a - x, b - y); x = a; y = b; n++; }
  return n >= minimaal ? r : null;
}
function lijnen(namen, { schaal, marge, vlak, mag = () => true }) {
  const alle = [];
  for (const f of namen.flatMap(lees)) {
    if (!f.geometry || !mag(f.properties)) continue;
    const { type, coordinates: c } = f.geometry;
    alle.push(...(type === "MultiPolygon" ? c.flat() : type === "Polygon" || type === "MultiLineString" ? c : [c]));
  }
  return alle.map((p) => pak(dunner(p, marge), schaal, vlak ? 4 : 2)).filter(Boolean);
}
// De grenzen zoals Nederland ze erkent (FCLASS_NL), anders de gewone indeling.
const grens = (p) => !/Water|Unrecognized|Overlay|Claim|Lease/i.test(`${p.FCLASS_NL ?? p.FEATURECLA ?? ""} ${p.TYPE ?? ""}`);
const schrijf = (naam, v) => { const s = JSON.stringify(v); fs.writeFileSync(uit + naam, s); console.log(naam, `${Math.round(s.length / 1024)} kB`); };
fs.mkdirSync(uit, { recursive: true });
const grof = { schaal: 100, marge: 0.03 }, fijn = { schaal: 1000, marge: 0.003 };
schrijf("wereld.json", { schaal: grof.schaal, land: lijnen(["ne_50m_land"], { ...grof, vlak: true }), water: lijnen(["ne_50m_lakes"], { ...grof, vlak: true, mag: (p) => p.scalerank <= 2 }),
  grens: lijnen(["ne_50m_admin_0_boundary_lines_land"], { ...grof, mag: grens }), rivier: [] });
schrijf("detail.json", { schaal: fijn.schaal, land: lijnen(["ne_10m_land", "ne_10m_minor_islands"], { ...fijn, vlak: true }), water: lijnen(["ne_10m_lakes", "ne_10m_lakes_europe"], { ...fijn, vlak: true }),
  grens: lijnen(["ne_10m_admin_0_boundary_lines_land"], { ...fijn, mag: grens }), rivier: lijnen(["ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"], { ...fijn, marge: 0.005, mag: (p) => !/Lake|Intermittent/.test(p.featurecla) }) });

// ───────── Plaatsen ─────────
const EUROPA = new Set("NL BE LU DE FR GB IE DK NO SE FI IS EE LV LT PL CZ SK HU AT CH LI IT ES PT AD MC SM VA MT GR CY BG RO SI HR BA RS ME MK AL XK MD UA BY TR FO GI GG JE IM AW CW SX BQ SR".split(" "));
const kaal = (s) => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const bekend = new Map(); // elke naam van een grote plaats -> de plaatsen die zo heten, met hun Nederlandse naam
for (const { properties: p, geometry: g } of lees("ne_10m_populated_places")) {
  const nl = String(p.NAME_NL ?? "").replace(/\s*\(.*\)$/, "").trim(); if (!nl) continue;
  for (const naam of new Set(Object.entries(p).filter(([k]) => /^NAME(ASCII|_..)?$/.test(k)).map(([, v]) => kaal(v)).filter(Boolean))) bekend.set(naam, [...(bekend.get(naam) ?? []), { nl, lon: g.coordinates[0], lat: g.coordinates[1] }]);
}
const steden = JSON.parse(fs.readFileSync(path.join(bron, "steden.json"), "utf8")).filter((s) => s.featureCode !== "PPLX" && !/^PPL[QHW]$|^PPLCH$/.test(s.featureCode) && (EUROPA.has(s.country) || s.population >= 5000));
steden.sort((a, b) => b.population - a.population || a.cityId - b.cityId);
const regels = steden.map((s) => {
  const [lon, lat] = s.loc.coordinates, nl = bekend.get(kaal(s.name))?.find((p) => Math.abs(p.lat - lat) < 0.4 && Math.abs(p.lon - lon) < 0.6)?.nl ?? "";
  return [s.name, nl === s.name ? "" : nl, s.country, lat.toFixed(3), lon.toFixed(3), Math.round(s.population / 100)].join("|");
});
fs.writeFileSync(uit + "plaatsen.txt", regels.join("\n") + "\n"); console.log("plaatsen.txt", regels.length);
