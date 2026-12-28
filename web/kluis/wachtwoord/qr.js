/** QR-codes op het eigen apparaat: lezen uit een foto of schermafbeelding, en tekenen om een inlogcode aan een ander toestel te geven. */
import { metNaam } from "./totp.js";

/** De teksten van de QR-codes in een plaatje. Verschillende groottes: een foto van een scherm heeft strepen, en die vallen bij verkleinen weg. */
export async function leesPlaatje(blob) {
  const { doekVan } = await import("../ocr/lezer.js");
  if (globalThis.BarcodeDetector) try { const l = await new BarcodeDetector({ formats: ["qr_code"] }).detect(await doekVan(blob, 2400)); if (l.length) return l.map((x) => x.rawValue); } catch { /* dan met onze eigen lezer */ }
  const { default: jsQR } = await import("../hulp/qrlezer.mjs");
  for (const max of [1200, 700, 2400, 400]) {
    const d = await doekVan(blob, max), { data, width, height } = d.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, d.width, d.height), r = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
    if (r?.data) return [r.data]; await new Promise((klaar) => setTimeout(klaar, 0));
  }
  return [];
}

/** Een tekst als QR-code, zwart op wit met een rand, ook in een donker thema: anders kan een camera hem niet lezen. */
export async function tekenQr(tekst) {
  const { create } = await import("../hulp/qrtekenaar.mjs"), { size, data } = create(tekst, { errorCorrectionLevel: "M" }).modules; let pad = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y * size + x]) { let n = 1; while (x + n < size && data[y * size + x + n]) n++; pad += `M${x + 4} ${y + 4}h${n}v1h-${n}z`; x += n; }
  return `<svg class="ww-qr" viewBox="0 0 ${size + 8} ${size + 8}" shape-rendering="crispEdges" role="img" aria-label="QR-code"><rect width="100%" height="100%" fill="#fff"/><path d="${pad}" fill="#000"/></svg>`;
}

/** Een inlogcode naar een ander toestel: die leest de QR-code en maakt daarna dezelfde codes. */
export async function toonQr(k, i) {
  const { $, esc, dialoog } = k;
  try {
    const qr = await tekenQr(metNaam(i.naam, i.gebruiker, i.totp));
    k.venster(`<h2>${esc(i.naam)}</h2>${qr}<p class="muted">Lees deze code met de authenticator op je andere toestel. Daarna geven ze allebei dezelfde codes. Laat hem aan niemand anders zien.</p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
  } catch { const f = $(".fout", dialoog); if (f) f.textContent = "De QR-code kon niet worden gemaakt"; }
}
