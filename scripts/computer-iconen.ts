/**
 * De iconen van het programma op je computer (computer/icoon), uit web/icon.svg. Alleen nodig als het logo verandert; de uitkomst staat
 * in git.  node --import tsx scripts/computer-iconen.ts
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const top = path.resolve(import.meta.dirname, ".."), uit = path.join(top, "computer/icoon"), logo = fs.readFileSync(path.join(top, "web/icon.svg"), "utf8");
fs.mkdirSync(uit, { recursive: true });
/** Rechtsonder een stip die zegt hoe het gaat. Vorm en kleur verschillen, want niet iedereen ziet elke kleur. */
const STIP: Record<string, string> = {
  goed: "",
  bezig: '<circle cx="36" cy="36" r="11" fill="#fff"/><path d="M42 33a7 7 0 0 0-12.5-1M30 39a7 7 0 0 0 12.5 1" fill="none" stroke="#1d5fd1" stroke-width="3" stroke-linecap="round"/><path d="M29 27.5V33h5.500zM43 44.500V39h-5.500z" fill="#1d5fd1"/>',
  pauze: '<circle cx="36" cy="36" r="11" fill="#fff"/><path d="M32.500 31.500v9M39.500 31.500v9" stroke="#5a6763" stroke-width="3.600" stroke-linecap="round"/>',
  let_op: '<circle cx="36" cy="36" r="11" fill="#fff"/><circle cx="36" cy="36" r="9" fill="#e08a00"/><path d="M36 31v5.500M36 40.700v.1" stroke="#fff" stroke-width="3" stroke-linecap="round"/>',
  weg: '<circle cx="36" cy="36" r="11" fill="#fff"/><circle cx="36" cy="36" r="9" fill="#7b8884"/><path d="m32.700 32.700 6.600 6.600m0-6.600-6.600 6.600" stroke="#fff" stroke-width="2.800" stroke-linecap="round"/>',
};
const png = (svg: string, maat: number) => sharp(Buffer.from(svg), { density: Math.max(72, 1.5 * maat * 72 / 48) }).resize(maat, maat).png({ compressionLevel: 9 }).toBuffer();

/** Een .ico is een lijstje met plaatjes; elk plaatje mag gewoon een PNG zijn. */
async function ico(svg: string, maten: number[]) {
  const l = await Promise.all(maten.map((m) => png(svg, m))), kop = Buffer.alloc(6 + 16 * l.length); let plek = kop.length;
  kop.writeUInt16LE(1, 2); kop.writeUInt16LE(l.length, 4);
  l.forEach((b, i) => { const o = 6 + 16 * i; kop[o] = kop[o + 1] = maten[i] % 256; kop.writeUInt16LE(1, o + 4); kop.writeUInt16LE(32, o + 6); kop.writeUInt32LE(b.length, o + 8); kop.writeUInt32LE(plek, o + 12); plek += b.length; });
  return Buffer.concat([kop, ...l]);
}
/** Een .icns van een Mac ook: vier letters voor de maat, de lengte, en een PNG. Een Mac wil een rand om het icoon. */
async function icns(svg: string) {
  const ruim = svg.replace('viewBox="0 0 48 48"', 'viewBox="-5 -5 58 58"');
  const l = await Promise.all(([["ic11", 32], ["ic12", 64], ["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024]] as const).map(async ([soort, maat]) => { const b = await png(ruim, maat), k = Buffer.alloc(8); k.write(soort); k.writeUInt32BE(b.length + 8, 4); return Buffer.concat([k, b]); }));
  const alles = Buffer.concat(l), kop = Buffer.alloc(8); kop.write("icns"); kop.writeUInt32BE(alles.length + 8, 4); return Buffer.concat([kop, alles]);
}
for (const [naam, stip] of Object.entries(STIP)) {
  const svg = logo.replace("</svg>", `${stip}</svg>`);
  fs.writeFileSync(path.join(uit, `${naam}.png`), await png(svg, 64));
  fs.writeFileSync(path.join(uit, `${naam}.ico`), await ico(svg, [16, 20, 24, 32]));
}
fs.writeFileSync(path.join(uit, "programma.ico"), await ico(logo, [16, 24, 32, 48, 64, 256]));
fs.writeFileSync(path.join(uit, "programma.icns"), await icns(logo));
fs.writeFileSync(path.join(uit, "programma.png"), await png(logo, 256));
