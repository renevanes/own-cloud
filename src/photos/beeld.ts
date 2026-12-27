/**
 * Een foto om naar te kijken: groot genoeg voor elk scherm, klein genoeg om meteen te verschijnen, en in een formaat dat elke
 * browser kent. Ook wat iemand aan een foto bewerkte (foto_bewerkingen) komt hier tot stand: het origineel verandert nooit.
 *
 * Alles hier is af te leiden uit het origineel en het recept. Het staat daarom alleen op de schijf van deze server, met een
 * maximum: wat lang niet bekeken is, gaat weg en wordt later zo nodig opnieuw gemaakt.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { config } from "../config.js";
import { db } from "../db.js";
import { hulpProgramma } from "../hulp.js";
import { blobWritten, ensureLocal, relData } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { boundedWork, fsyncFile } from "../work.js";
import { paths } from "../config.js";

const run = hulpProgramma("een foto omzetten");
const MAX_PIXELS = 120_000_000, GROOT = 2048, MINI = 480, GB = 1024 ** 3;
const HEIC = /\.(heic|heif)$/i;
/** Deze formaten laat elke browser zelf zien; de rest (HEIC, TIFF, DNG) zetten we om. */
const GEWOON = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

// ───────── Het recept ─────────

/** Vier hoeken in delen van het rechtop gezette origineel: linksboven, rechtsboven, rechtsonder, linksonder, elk x en y. */
type Vierhoek = number[];
/**
 * Volgorde: vlakken zwart maken, rechttrekken (wat tussen de vier hoeken ligt recht van voren), uitsnede (in delen van wat er dan is), spiegelen, draaien met de klok mee, en dan licht en kleur.
 */
export interface Recept { zwart?: Vierhoek[]; recht?: Vierhoek; snij?: [x: number, y: number, breed: number, hoog: number]; spiegel?: boolean; draai?: 0 | 90 | 180 | 270; licht?: number; contrast?: number; kleur?: number }

/** Bol en met de klok mee, zoals goedeVorm in web/features/scanbeeld.js. */
const bol = (v: Vierhoek) => [0, 2, 4, 6].every((i) => { const x = (k: number) => v[(i + k) % 8], y = (k: number) => v[(i + k + 1) % 8]; return (x(2) - x(0)) * (y(4) - y(2)) - (y(2) - y(0)) * (x(4) - x(2)) > 1e-4; });

/** Alleen wat iets doet, op vaste volgorde en afgerond. null = niets bewerkt, dus gewoon het origineel. */
export function netRecept(r: Recept): Recept | null {
  const uit: Recept = {}, rond = (n: number) => Math.round(n * 1e4) / 1e4;
  if (r.zwart?.length) uit.zwart = r.zwart.map((v) => v.map(rond));
  if (r.recht && r.recht.some((n, i) => rond(n) !== [0, 0, 1, 0, 1, 1, 0, 1][i])) {
    if (!bol(r.recht)) throw Object.assign(new Error("Deze vier hoeken vormen geen vlak. Zet elke hoek op zijn eigen plek."), { statusCode: 400 });
    uit.recht = r.recht.map(rond);
  }
  if (r.snij) {
    const [x, y, b, h] = r.snij.map(rond), breed = Math.min(b, rond(1 - x)), hoog = Math.min(h, rond(1 - y));
    if (breed < 0.02 || hoog < 0.02) throw Object.assign(new Error("Kies een groter stuk van de foto"), { statusCode: 400 });
    if (x > 0 || y > 0 || breed < 1 || hoog < 1) uit.snij = [x, y, breed, hoog];
  }
  if (r.spiegel) uit.spiegel = true;
  if (r.draai) uit.draai = r.draai;
  for (const k of ["licht", "contrast", "kleur"] as const) if (r[k]) uit[k] = Math.round(r[k]!);
  return Object.keys(uit).length ? uit : null;
}
export function receptVan(id: unknown): Recept | null {
  const t = db.prepare("SELECT recept FROM foto_bewerkingen WHERE photo_id=?").pluck().get(id) as string | undefined;
  return t ? JSON.parse(t) as Recept : null;
}

/** Dezelfde som als brightness(), contrast() en saturate() in de browser, zodat het voorbeeld klopt met het resultaat. */
function kleuren(img: Sharp, r: Recept): Sharp {
  const b = 1 + (r.licht ?? 0) / 200, c = 1 + (r.contrast ?? 0) / 200, s = 1 + (r.kleur ?? 0) / 100;
  if (s !== 1) img = img.recomb([
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]]);
  return b === 1 && c === 1 ? img : img.linear(b * c, 127.5 * (1 - c));
}

// ───────── Lezen en omzetten ─────────

/** Voor ffmpeg: alleen echte foto's en films, en niets van het internet. Een afspeellijst die zich als film voordoet verwijst naar andere bestanden. */
export const ALLEEN_BEELD = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,avi,mpegts,mpeg,mpegvideo,asf,ogg,flv,h264,hevc,m4v,mjpeg,gif,image2,tiff_pipe,jpeg_pipe,png_pipe,webp_pipe,bmp_pipe"];

/**
 * Geeft een foto rechtop aan `werk`. HEIC (iPhone en veel Samsungs) kan sharp niet lezen; dat gaat via heif-convert, dat de foto
 * ook meteen rechtop zet. Wat dan nog niet lukt (een raw-foto), proberen we met ffmpeg.
 * `naam` zegt wat voor foto het is als dat niet aan `bron` te zien is (Bestanden bewaart zonder extensie).
 */
export async function metFoto<T>(bron: string, werk: (maak: () => Sharp) => Promise<T>, naam = bron): Promise<T> {
  const open = (f: string) => sharp(f, { failOn: "none", limitInputPixels: MAX_PIXELS });
  if (!HEIC.test(naam)) try { return await werk(() => open(bron).rotate()); } catch (e) { if (GEWOON.has(`image/${path.extname(naam).slice(1).toLowerCase().replace("jpg", "jpeg")}`)) throw e; }
  const map = await fs.promises.mkdtemp(path.join(os.tmpdir(), "foto-")), los = path.join(map, "foto.jpg");
  try {
    if (HEIC.test(naam)) {
      await run(process.env.EIGEN_HEIF_CONVERT ?? "heif-convert", ["-q", "95", bron, los], { timeout: 60_000 });
      // Staan er meer foto's in het bestand, dan heten ze foto-1.jpg, foto-2.jpg.
      const eerste = fs.existsSync(los) ? los : path.join(map, "foto-1.jpg");
      return await werk(() => open(eerste));
    }
    await run("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", ...ALLEEN_BEELD, "-i", bron, "-threads", "1", "-frames:v", "1", los], { timeout: 60_000 });
    return await werk(() => open(los).rotate());
  } finally { await fs.promises.rm(map, { recursive: true, force: true }); }
}

const RECHT_MAX = 3200;
/** Vlakken zwart en dan rechttrekken, met dezelfde som als het bewerkscherm. Wat onder een zwart vlak zat, zit niet meer in de uitkomst. */
async function basis(maak: () => Sharp, { zwart, recht }: Recept): Promise<() => Sharp> {
  let img = maak(); if (recht) img = img.resize({ width: RECHT_MAX, height: RECHT_MAX, fit: "inside", withoutEnlargement: true });
  let { data, info } = await img.flatten({ background: "#fff" }).toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const open = (d: Buffer, width: number, height: number) => sharp(d, { raw: { width, height, channels: 4 }, limitInputPixels: MAX_PIXELS });
  if (zwart) {
    const vlakken = zwart.map((v) => `<polygon points="${v.map((n, i) => n * (i % 2 ? info.height : info.width)).join(" ")}"/>`).join("");
    data = await open(data, info.width, info.height).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">${vlakken}</svg>`) }]).raw().toBuffer();
  }
  let { width, height } = info;
  if (recht) {
    const { rechtzetten, velMaat } = await import(new URL("../../web/features/scanbeeld.js", import.meta.url).href);
    const hoeken = [0, 2, 4, 6].map((i) => [recht[i] * width, recht[i + 1] * height]), uit = rechtzetten({ data, width, height }, hoeken, velMaat(hoeken, { width, height }, RECHT_MAX));
    data = Buffer.from(uit.data.buffer); ({ width, height } = uit);
  }
  return () => open(data, width, height).removeAlpha();
}

export type Maat = "mini" | "groot" | "vol";
/** In welk formaat een bewerkte foto het best bewaard blijft: een schermafbeelding blijft PNG, de rest wordt JPEG. */
type Vorm = "jpg" | "png" | "webp";
export async function maakBeeld(bron: string, recept: Recept | null, maat: Maat, doel: string, naam = bron, vorm: Vorm = "jpg") {
  const kant = maat === "mini" ? MINI : maat === "groot" ? GROOT : 0;
  await metFoto(bron, async (lees) => {
    const maak = recept?.zwart || recept?.recht ? await basis(lees, recept) : lees; let img = maak();
    if (recept?.snij) {
      const m = await maak().metadata(), breed = m.autoOrient?.width ?? m.width!, hoog = m.autoOrient?.height ?? m.height!, [x, y, b, h] = recept.snij;
      const left = Math.min(breed - 1, Math.round(x * breed)), top = Math.min(hoog - 1, Math.round(y * hoog));
      img = img.extract({ left, top, width: Math.max(1, Math.min(breed - left, Math.round(b * breed))), height: Math.max(1, Math.min(hoog - top, Math.round(h * hoog))) });
    }
    if (kant) img = img.resize({ width: kant, height: kant, fit: "inside", withoutEnlargement: true });
    if (recept && (recept.draai || recept.spiegel || recept.licht || recept.contrast || recept.kleur)) {
      const { data, info } = await img.flatten({ background: "#fff" }).toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
      img = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels }, limitInputPixels: MAX_PIXELS });
      if (recept.spiegel) img = img.flop();
      if (recept.draai) img = img.rotate(recept.draai);
      if (info.channels === 3) img = kleuren(img, recept);
    }
    await (maat !== "vol" ? img.webp({ quality: maat === "mini" ? 78 : 84 }) : vorm === "png" ? img.png() : vorm === "webp" ? img.webp({ quality: 92 }) : img.flatten({ background: "#fff" }).jpeg({ quality: 92, mozjpeg: false })).toFile(doel);
  }, naam);
}

// ───────── Bewaren ─────────

const MAP = path.join(config.dataDir, "voorbeeld");
let geveegd = 0;
/** Hooguit 1 GB, en nooit meer dan een vijfde van wat er vrij is: je eigen bestanden gaan voor. */
export async function veeg(max?: number) {
  const lijst: { f: string; n: number; t: number }[] = [];
  for (const naam of await fs.promises.readdir(MAP).catch(() => [] as string[])) {
    const f = path.join(MAP, naam), st = await fs.promises.stat(f).catch(() => null);
    if (st) lijst.push({ f, n: st.size, t: st.mtimeMs });
  }
  let som = lijst.reduce((s, x) => s + x.n, 0);
  const s = fs.statfsSync(config.dataDir), grens = max ?? Math.min(GB, (s.bavail * s.bsize + som) / 5);
  for (const x of lijst.sort((a, b) => a.t - b.t)) { if (som <= grens) break; await fs.promises.rm(x.f, { force: true }); som -= x.n; }
}
const bezig = new Map<string, Promise<string>>();
/** Uit de verzameling, of nu gemaakt. Vragen er meer tegelijk om hetzelfde, dan wordt het één keer gemaakt. */
export async function bewaard(naam: string, maak: (doel: string) => Promise<void>, tegelijk = 2): Promise<string> {
  const doel = path.join(MAP, naam);
  if (fs.existsSync(doel)) { const nu = new Date(); await fs.promises.utimes(doel, nu, nu).catch(() => {}); return doel; }
  const loopt = bezig.get(naam); if (loopt) return loopt;
  const werk = (async () => {
    fs.mkdirSync(MAP, { recursive: true });
    const tmp = path.join(MAP, `.${crypto.randomUUID()}${path.extname(naam)}`);
    try { await boundedWork(tegelijk === 1 ? "beeld-groot" : "beeld", tegelijk, () => maak(tmp), 200); await fs.promises.rename(tmp, doel); }
    finally { await fs.promises.rm(tmp, { force: true }); }
    if (Date.now() - geveegd > 5 * 60_000) { geveegd = Date.now(); void veeg().catch(() => {}); }
    return doel;
  })().finally(() => bezig.delete(naam));
  bezig.set(naam, werk);
  return werk;
}

export interface FotoRij { id: number; sha256: string; path: string; thumb_path: string | null; mime: string; size: number; filename: string; is_video: number }
export const fotoRij = (id: unknown) => db.prepare("SELECT id, sha256, path, thumb_path, mime, size, filename, is_video FROM photos WHERE id=?").get(id) as FotoRij | undefined;

/** Het bestand om te tonen of te downloaden. `schoon` = altijd opnieuw gemaakt, dus zonder plaats en andere gegevens uit het origineel. */
export async function beeld(p: FotoRij, maat: Maat, o: { schoon?: boolean; zonderBewerking?: boolean; recept?: Recept } = {}): Promise<{ file: string; mime: string } | null> {
  if (p.is_video) return null;
  const recept = o.zonderBewerking ? null : o.recept ?? receptVan(p.id);
  if (maat === "mini" && !recept && p.thumb_path) { const f = await ensureLocal(p.thumb_path); if (f) return { file: f, mime: "image/webp" }; }
  const naam = `${p.sha256}${recept ? "-" + crypto.createHash("sha256").update(JSON.stringify(recept)).digest("hex").slice(0, 16) : ""}-${maat}${maat === "vol" ? ".jpg" : ".webp"}`;
  const uit = { file: path.join(MAP, naam), mime: maat === "vol" ? "image/jpeg" : "image/webp" };
  if (!fs.existsSync(uit.file)) {
    const bron = await ensureLocal(p.path, { stil: maat === "mini" }); if (!bron) return null;
    // Een kleine gewone foto of een bewegend plaatje: niets te winnen met omzetten.
    if (maat === "groot" && !recept && !o.schoon && GEWOON.has(p.mime) && (p.mime === "image/gif" || p.size < 500_000)) return { file: bron, mime: p.mime };
    try { await bewaard(naam, (doel) => maakBeeld(bron, recept, maat, doel), maat === "vol" ? 1 : 2); }
    catch (e) {
      if ((e as { statusCode?: number }).statusCode) throw e;
      if (!o.schoon && !recept && GEWOON.has(p.mime)) return { file: bron, mime: p.mime };
      throw Object.assign(new Error("Deze foto kan je cloud niet laten zien. Downloaden kan wel."), { statusCode: 415 });
    }
  } else await bewaard(naam, async () => {});
  return uit;
}

/** Een video zonder de plaats en andere gegevens erin, verder ongewijzigd. */
export async function schoneVideo(p: FotoRij): Promise<string | null> {
  const bron = await ensureLocal(p.path); if (!bron) return null;
  const ext = path.extname(p.path).toLowerCase();
  return bewaard(`${p.sha256}-schoon${ext}`, async (doel) => {
    await run("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", ...ALLEEN_BEELD, "-i", bron, "-map", "0:v:0", "-map", "0:a?", "-map_metadata", "-1", "-c", "copy", ...([".mp4", ".mov", ".m4v", ".3gp"].includes(ext) ? ["-movflags", "+faststart"] : []), doel], { timeout: 10 * 60_000 });
  }, 1).catch(() => { throw Object.assign(new Error("Deze video kan niet gedeeld worden."), { statusCode: 415 }); });
}

// ───────── Kleine foto's die nog missen ─────────

let vanaf = 0, helend = false;
/** HEIC-foto's van voor deze versie hebben geen kleine foto en geen afmetingen. Rustig alsnog maken, hooguit één keer per start. */
export async function herstelMinis(aantal = 10): Promise<number> {
  if (helend || !runtime.isLeader() || runtime.featuresBlocked()) return 0;
  helend = true; let n = 0;
  try {
    const rijen = db.prepare("SELECT id, sha256, path FROM photos WHERE id > ? AND thumb_path IS NULL AND is_video = 0 AND (path LIKE '%.heic' OR path LIKE '%.heif') ORDER BY id LIMIT ?").all(vanaf, aantal) as { id: number; sha256: string; path: string }[];
    for (const r of rijen) {
      vanaf = r.id;
      const bron = await ensureLocal(r.path, { stil: true }); if (!bron) continue;
      const doel = path.join(paths.photoThumbs, r.sha256.slice(0, 2), r.sha256 + ".webp");
      const maat = await boundedWork("thumbnails", 2, () => mini(bron, doel)).catch(() => null);
      if (!maat || !runtime.isLeader()) continue;
      fsyncFile(doel);
      db.transaction(() => { db.prepare("UPDATE photos SET thumb_path=?, width=?, height=? WHERE id=?").run(relData(doel), maat.width, maat.height, r.id); blobWritten(relData(doel)); })();
      n++;
    }
  } finally { helend = false; }
  return n;
}
/** De kleine foto voor het overzicht, en hoe groot de foto rechtop is. */
export async function mini(bron: string, doel: string): Promise<{ width: number; height: number }> {
  fs.mkdirSync(path.dirname(doel), { recursive: true });
  return metFoto(bron, async (maak) => {
    const m = await maak().metadata();
    await maak().resize({ width: MINI, height: MINI, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toFile(doel);
    return { width: m.autoOrient?.width ?? m.width!, height: m.autoOrient?.height ?? m.height! };
  });
}
