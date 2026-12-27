/**
 * De schermen van het programma op je computer, in elke taal: computer/venster met de letters, kleuren en iconen van de webapp ernaast,
 * in computer/programma/uit/<taal>/. Go neemt ze op in het programma. Draai dit voor `go build`.
 *   node --import tsx scripts/computer-scherm.ts
 */
import fs from "node:fs";
import path from "node:path";
import { TALEN, vertaalBestand } from "../src/taal/index.js";

const top = path.resolve(import.meta.dirname, ".."), uit = path.join(top, "computer/programma/uit");
for (const oud of fs.readdirSync(uit, { withFileTypes: true })) if (oud.isDirectory()) fs.rmSync(path.join(uit, oud.name), { recursive: true });
for (const taal of TALEN) {
  const zet = (naam: string, inhoud: string | Buffer) => { const p = path.join(uit, taal, naam); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, inhoud); };
  for (const f of fs.readdirSync(path.join(top, "computer/venster"))) {
    const bron = fs.readFileSync(path.join(top, "computer/venster", f), "utf8");
    zet(f, /\.(js|html)$/.test(f) ? vertaalBestand(taal, `computer/venster/${f}`, bron) : bron);
  }
  if (taal === TALEN[0]) for (const [van, naar] of [["web/shared/iconen.js", "iconen.js"], ["web/shared/tokens.css", "tokens.css"], ["web/icon.svg", "icon.svg"], ["web/fonts/geist-latin-wght-normal.woff2", "fonts/geist-latin-wght-normal.woff2"], ["computer/LICENTIES.txt", "licenties.txt"]]) zet(naar, fs.readFileSync(path.join(top, van)));
}
