/**
 * Je eigen foto achter de app, voor een stijl met een foto (web/features/achterfoto.js). Iemand heeft er hooguit één: van zijn toestel, of uit zijn foto's. We maken er
 * drie maten van: voor een breed scherm, voor een telefoon, en een kleine voor het keuzescherm. Waar en waarmee de foto gemaakt is gaat er niet in mee.
 *
 * Bij een foto horen een kleur voor de letters die erop staan (wit of inkt) en een kleur voor de knoppen. Die halen we uit de foto zelf. Is hij achter een regel te licht of te
 * donker, dan legt de webapp daar schaduw onder, net als bij de foto's van Eigen Cloud.
 *
 * Alleen wie hem koos ziet hem. Hij staat in de database, zodat hij met het account mee op elke server en in elke back-up staat.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import sharp, { type Sharp } from "sharp";
import { persoon, requireAuth, uid } from "./auth.js";
import { geldt } from "./beleid/index.js";
import { alsBytes, alsTekst } from "./bytes.js";
import { db } from "./db.js";
import { accessiblePhoto } from "./delen/toegang.js";
import { beeld, fotoRij, metFoto } from "./photos/beeld.js";
import { eigenThema, zetThema } from "./thema.js";
import { boundedWork } from "./work.js";

const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
/** Smaller of lager dan dit wordt hij achter een heel scherm wazig. */
const MINSTENS = 600;
/** Elke maat met hoeveel bytes hij hooguit wordt: hij reist mee naar elke server, en een telefoon haalt hem op bij het openen. */
const MATEN = { pc: 550_000, tel: 320_000, klein: 40_000 } as const;
type Maat = keyof typeof MATEN;
type Letters = "wit" | "inkt";
/** Wat de webapp over de foto weet. Op een telefoon zie je een ander stuk, dus daar kunnen andere letters bij passen. `pc` en `tel` zijn de foto heel klein: die staat er meteen, tot de echte binnen is. */
export interface Eigenfoto { versie: number; letters: Letters; lettersTel: Letters; kleur: string; pc: string; tel: string }

/** Zo goed als het past: eerst mooi, en is hij dan te zwaar, dan steeds een stap minder. */
async function webp(img: Sharp, hooguit: number): Promise<Buffer> {
  for (let quality = 82; ; quality -= 12) { const uit = await img.clone().webp({ quality, effort: 5 }).toBuffer(); if (uit.length <= hooguit || quality <= 34) return uit; }
}

const LINEAIR = Float64Array.from({ length: 256 }, (_, n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
const helder = ([r, g, b]: Iterable<number>) => 0.2126 * LINEAIR[Math.round(r)] + 0.7152 * LINEAIR[Math.round(g)] + 0.0722 * LINEAIR[Math.round(b)];
/** Donkere of witte letters: dezelfde grens die de foto's van Eigen Cloud verdeelt (test/eigenfoto.test.ts). `pixels` zijn drie bytes per punt. */
export function lettersOp(pixels: Buffer): Letters {
  let som = 0; for (let i = 0; i + 2 < pixels.length; i += 3) som += helder(pixels.subarray(i, i + 3));
  return som / (pixels.length / 3) > 0.33 ? "inkt" : "wit";
}
/** De kleur die in de foto het meest opvalt: de tint die het vaakst voorkomt, waarbij een volle kleur zwaarder telt dan een grijze. Bij een zwart-witfoto een rustig blauwgrijs. */
export function kleurVan(pixels: Buffer): string {
  const bakjes = Array.from({ length: 24 }, () => [0, 0, 0, 0]); let punten = 0;
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]], hoog = Math.max(r, g, b), vol = hoog - Math.min(r, g, b); punten++; if (vol < 18) continue;
    const tint = (hoog === r ? ((g - b) / vol + 6) % 6 : hoog === g ? (b - r) / vol + 2 : (r - g) / vol + 4) * 4, zwaar = (vol / 255) ** 1.5, bak = bakjes[Math.floor(tint) % 24];
    bak[0] += r * zwaar; bak[1] += g * zwaar; bak[2] += b * zwaar; bak[3] += zwaar;
  }
  // Buren tellen mee: een lucht loopt van de ene tint in de andere.
  const som = bakjes.map((_, i) => [0, 1, 2, 3].map((k) => bakjes[(i + 23) % 24][k] * 0.6 + bakjes[i][k] + bakjes[(i + 1) % 24][k] * 0.6)), top = som.reduce((a, b) => (b[3] > a[3] ? b : a));
  if (top[3] / punten < 0.004) return "#4f6272";
  let kleur = [0, 1, 2].map((k) => top[k] / top[3]);
  // Een kleur waar een witte letter op past, en niet zo donker dat hij zwart lijkt; precies goed rekent de stijl hem uit (web/shared/stijl.js).
  for (let i = 0; i < 40; i++) { const l = helder(kleur); if (l >= 0.09 && l <= 0.18) break; kleur = kleur.map((n) => Math.min(255, n * (l < 0.09 ? 1.08 : 0.94))); }
  // Een zachte tint wordt voller, anders is een knop niet als knop te herkennen.
  const hoog = Math.max(...kleur), laag = Math.min(...kleur), rek = Math.min(2, Math.max(1, 90 / Math.max(1, hoog - laag))), midden = (hoog + laag) / 2;
  return `#${kleur.map((n) => Math.round(Math.min(255, Math.max(0, midden + (n - midden) * rek))).toString(16).padStart(2, "0")).join("")}`;
}

/** De drie maten en de kleuren, uit een bestand met een foto. */
async function maak(bron: string): Promise<{ maten: Record<Maat, Buffer>; over: Omit<Eigenfoto, "versie"> }> {
  const { data, info } = await metFoto(bron, async (lees) => {
    const m = await lees().metadata(), breed = m.autoOrient?.width ?? m.width ?? 0, hoog = m.autoOrient?.height ?? m.height ?? 0;
    if (Math.min(breed, hoog) < MINSTENS) throw fout(`Deze foto is te klein: ${breed} bij ${hoog} punten. Kies er een van minstens ${MINSTENS} punten breed en hoog.`);
    // Eén keer uitpakken en verkleinen, en van daaruit verder: een foto van een telefoon heeft al gauw 50 miljoen punten.
    return lees().flatten({ background: "#fff" }).toColourspace("srgb").resize({ width: 2400, height: 2400, fit: "outside", withoutEnlargement: true }).resize({ width: 4800, height: 4800, fit: "inside", withoutEnlargement: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  });
  const foto = () => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }), punten = (img: Sharp) => img.resize(48, 48, { fit: "fill" }).raw().toBuffer();
  // Voor de telefoon een staand stuk, waar het meeste te zien is. Zo hoog als de foto het toelaat, en altijd in dezelfde verhouding.
  const hoog = Math.min(2340, info.height, Math.floor((info.width * 2340) / 1080)), tel = await foto().resize({ width: Math.round((hoog * 1080) / 2340), height: hoog, fit: "cover", position: sharp.strategy.attention }).png({ compressionLevel: 1 }).toBuffer();
  const breed = () => foto().resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true }), mini = async (img: Sharp, w: number, h: number) => (await img.resize(w, h, { fit: "cover" }).webp({ quality: 45 }).toBuffer()).toString("base64");
  const [kleurig, staand] = [await punten(foto()), await punten(sharp(tel))];
  return {
    maten: { pc: await webp(breed(), MATEN.pc), tel: await webp(sharp(tel), MATEN.tel), klein: await webp(foto().resize(400, 350, { fit: "cover", position: sharp.strategy.attention }), MATEN.klein) },
    over: { letters: lettersOp(kleurig), lettersTel: lettersOp(staand), kleur: kleurVan(kleurig), pc: await mini(foto(), 32, 20), tel: await mini(sharp(tel), 14, 30) },
  };
}

const over = (userId: number): Eigenfoto | null => { const r = db.prepare("SELECT versie, over FROM eigen_achterfoto WHERE user_id = ?").get(userId) as { versie: number; over: string } | undefined; return r ? { ...JSON.parse(r.over), versie: r.versie } : null; };
/** Zet de foto neer en kies hem meteen. Het nummer gaat altijd omhoog, zodat elk toestel de nieuwe ophaalt. */
async function zet(userId: number, bron: string): Promise<Eigenfoto> {
  const { maten, over: o } = await boundedWork("beeld-groot", 1, () => maak(bron), 20), versie = Math.max(Date.now(), (over(userId)?.versie ?? 0) + 1);
  db.prepare("INSERT OR REPLACE INTO eigen_achterfoto (user_id, versie, over, klein, tel, pc) VALUES (?,?,?,?,?,?)").run(userId, versie, JSON.stringify(o), alsTekst(maten.klein), alsTekst(maten.tel), alsTekst(maten.pc));
  return { ...o, versie };
}

/** Doet mee in de rij van src/gedragen.ts, zodat het met /api/me meekomt. */
export const eigenfoto = {
  mijn(userId: number): Record<string, object> { const f = over(userId); return f ? { achterfoto: f } : {}; },
  routes(app: FastifyInstance) {
    app.addHook("preHandler", requireAuth);
    const mag = (wie: number) => { if (geldt("thema", wie).stand === "verplicht") throw fout("Het thema is voor je vastgezet. Vraag het aan wie je cloud beheert.", 403); };
    /** Een foto van dit toestel. */
    app.put<{ Body: Buffer }>("/api/achterfoto", async (req) => {
      const wie = persoon(req); mag(wie); if (!Buffer.isBuffer(req.body) || !req.body.length) throw fout("Kies een foto.");
      const map = await fs.promises.mkdtemp(path.join(os.tmpdir(), "achterfoto-"));
      try {
        // Een foto van een iPhone of Samsung herkennen we aan het begin van het bestand: die gaat langs een ander programma.
        const heic = req.body.subarray(4, 8).toString("latin1") === "ftyp" && /^(hei|hev|mif1|msf1)/.test(req.body.subarray(8, 12).toString("latin1")), bron = path.join(map, heic ? "foto.heic" : "foto"); await fs.promises.writeFile(bron, req.body);
        return { achterfoto: await zet(wie, bron) };
      } catch (e) { throw (e as { statusCode?: number }).statusCode ? e : fout("Deze foto kan je cloud niet lezen. Kies een andere.", 415); }
      finally { await fs.promises.rm(map, { recursive: true, force: true }); }
    });
    /** Een foto uit Foto's, met wat je eraan bewerkte. */
    app.post<{ Params: { id: string } }>("/api/achterfoto/van/:id", async (req, reply) => {
      const wie = persoon(req); mag(wie); const p = accessiblePhoto(req.params.id, uid(req)) ? fotoRij(req.params.id) : undefined; if (!p) return reply.code(404).send({ error: "Niet gevonden" });
      if (p.is_video) throw fout("Een film kan niet achter de app staan. Kies een foto.");
      const b = await beeld(p, "vol"); if (!b) throw fout("Deze foto is nu niet op te halen. Probeer het straks opnieuw.", 424);
      return { achterfoto: await zet(wie, b.file) };
    });
    app.get<{ Params: { maat: Maat }; Querystring: { v?: string } }>("/api/achterfoto/:maat", { schema: { params: { type: "object", properties: { maat: { enum: Object.keys(MATEN) } } } } }, async (req, reply) => {
      const r = db.prepare(`SELECT versie, ${req.params.maat} AS foto FROM eigen_achterfoto WHERE user_id = ?`).get(persoon(req)) as { versie: number; foto: string } | undefined;
      if (!r || req.query.v !== String(r.versie)) return reply.code(404).send({ error: "Niet gevonden" });
      return reply.type("image/webp").send(alsBytes(r.foto));
    });
    app.delete("/api/achterfoto", async (req) => {
      const wie = persoon(req); db.prepare("DELETE FROM eigen_achterfoto WHERE user_id = ?").run(wie);
      if (eigenThema(wie).foto === "eigen") zetThema(wie, { foto: null });
      return { ok: true };
    });
  },
};
