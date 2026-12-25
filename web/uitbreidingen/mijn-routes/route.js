// taal: niet vertalen, hier staat alleen rekenwerk.
/** Rekenen met een route. Een punt is [breedte, lengte, hoogte of null, tijd in ms]. Overgenomen uit René Tools. */
const R = 6_371_000, RAD = Math.PI / 180;
export function afstand(a, b) {
  const h = Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Zeef voor metingen van een telefoon. Wie stilstaat, ziet zijn plek 5 tot 20 meter heen en weer springen. Daarom tellen onnauwkeurige
 * metingen niet, middelen we de laatste vijf, en komt er pas een punt bij als dat gemiddelde duidelijk verschoof.
 */
export function maakZeef() {
  const venster = []; let laatst = null;
  return (lat, lon, hoogte, t, straal, snelheid) => {
    if (straal > 30) return null;
    venster.push({ lat, lon, hoogte, straal: Math.max(1, straal), snelheid }); if (venster.length > 5) venster.shift();
    if (venster.length < 3) return null;
    const gem = (k) => { const x = venster.map((p) => p[k]).filter((v) => v !== null && v !== undefined && !Number.isNaN(v)); return x.length ? x.reduce((a, b) => a + b) / x.length : null; };
    const p = [gem("lat"), gem("lon"), gem("hoogte"), t]; if (!laatst) return (laatst = p);
    const dt = t - laatst[3], d = afstand(laatst, p); if (dt <= 0 || d / (dt / 1000) > 50) return null; // onmogelijke sprong
    if (d < Math.max(5, gem("straal") * 0.6) * ((gem("snelheid") ?? 0) < 0.8 ? 2 : 1)) return null;
    return (laatst = p);
  };
}

export function cijfers(punten) {
  const s = { begin: punten[0]?.[3] ?? 0, duur: 0, beweegt: 0, meter: 0, top: 0, stijgt: 0, daalt: 0 }; if (punten.length < 2) return s;
  s.duur = Math.max(0, punten.at(-1)[3] - punten[0][3]);
  const som = [0]; let hoogte = null;
  for (let i = 0; i < punten.length; i++) {
    const p = punten[i];
    if (p[2] !== null) { hoogte ??= p[2]; const d = p[2] - hoogte; if (Math.abs(d) >= 10) { if (d > 0) s.stijgt += d; else s.daalt -= d; hoogte = p[2]; } } // de hoogte van gps is grof
    if (i) { som[i] = som[i - 1] + afstand(punten[i - 1], p); const dt = p[3] - punten[i - 1][3]; if (dt < 120_000) s.beweegt += Math.max(0, dt); }
  }
  s.meter = som.at(-1);
  // De hoogste snelheid over stukken van minstens tien seconden, zodat één uitschieter niet telt.
  for (let i = 1, j = 0; i < punten.length; i++) {
    while (j < i - 1 && punten[i][3] - punten[j + 1][3] >= 10_000) j++;
    const dt = punten[i][3] - punten[j][3], v = (som[i] - som[j]) / (dt / 1000); if (dt >= 10_000 && v <= 50) s.top = Math.max(s.top, v);
  }
  return s;
}

/** De vorm als pad voor een tekening van b bij h, noord boven. */
export function lijn(punten, b = 300, h = 180, rand = 12, hooguit = 300) {
  const stap = Math.max(1, Math.ceil(punten.length / hooguit)), p = punten.filter((_, i) => i % stap === 0 || i === punten.length - 1); if (p.length < 2) return "";
  const lat = p.map((x) => x[0]), lon = p.map((x) => x[1]), [a, c, d, e] = [Math.min(...lat), Math.max(...lat), Math.min(...lon), Math.max(...lon)], kx = Math.cos(((a + c) / 2) * RAD);
  const breed = Math.max(1e-9, (e - d) * kx), hoog = Math.max(1e-9, c - a), schaal = Math.min((b - 2 * rand) / breed, (h - 2 * rand) / hoog), x0 = (b - breed * schaal) / 2, y0 = (h - hoog * schaal) / 2;
  return p.map((x, i) => `${i ? "L" : "M"}${(x0 + (x[1] - d) * kx * schaal).toFixed(1)} ${(h - y0 - (x[0] - a) * schaal).toFixed(1)}`).join("");
}

/** Leest een GPX-bestand. Ontbreekt ergens een tijd, dan is het een geplande route: één seconde per punt, zonder snelheid. */
export function leesGpx(xml) {
  const doc = new DOMParser().parseFromString(xml, "application/xml"), alle = (naam) => [...doc.getElementsByTagNameNS("*", naam)];
  let bron = alle("trkpt"); if (!bron.length) bron = alle("rtept");
  const kind = (el, naam) => [...el.children].find((k) => k.localName === naam)?.textContent.trim() ?? "";
  let punten = bron.slice(0, 100_000).map((el) => { const hoogte = parseFloat(kind(el, "ele")); return [Number(el.getAttribute("lat")), Number(el.getAttribute("lon")), Number.isFinite(hoogte) ? hoogte : null, Date.parse(kind(el, "time"))]; })
    .filter((p) => Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180);
  const gepland = punten.some((p) => Number.isNaN(p[3])); if (gepland) { const nu = Date.now(); punten = punten.map((p, i) => [p[0], p[1], p[2], nu + i * 1000]); }
  const naam = (alle("trk")[0] ?? alle("rte")[0] ?? alle("metadata")[0]); return { naam: naam ? kind(naam, "name") : "", punten, gepland };
}
const ent = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const maakGpx = (naam, punten) => `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Eigen Cloud" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${ent(naam)}</name><trkseg>\n${punten.map((p) => `<trkpt lat="${p[0]}" lon="${p[1]}">${p[2] === null ? "" : `<ele>${p[2]}</ele>`}<time>${new Date(p[3]).toISOString()}</time></trkpt>`).join("\n")}\n</trkseg></trk></gpx>\n`;
