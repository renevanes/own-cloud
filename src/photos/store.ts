import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import exifr from "exifr";
import { db } from "../db.js";
import { paths, config } from "../config.js";
import { blobWritten, relData } from "../blobs.js";
import { boundedWork, fsyncFile, reserveSpace } from "../work.js";
import { getUser, removeUnreferencedFiles } from "../users.js";
import { mini } from "./beeld.js";

/** Wat een scherm van een foto nodig heeft, voor elke lijst met foto's. */
export const LIST_COLS = "id, filename, mime, width, height, taken_at, lat, lon, camera, description, is_video, is_favorite, (thumb_path IS NOT NULL) AS has_thumb, (SELECT b.gewijzigd FROM foto_bewerkingen b WHERE b.photo_id = photos.id) AS bewerkt";

const run = promisify(execFile);

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".tif", ".tiff", ".avif", ".dng", ".bmp", ".jfif", ".jpe", ".cr2", ".cr3", ".nef", ".arw", ".orf", ".rw2", ".raf"]);
const VIDEO_EXT = new Set([".mp4", ".mov", ".m4v", ".3gp", ".avi", ".mkv", ".webm", ".mts", ".m2ts", ".mpg", ".mpeg", ".wmv", ".3g2", ".mp"]);
const MIME: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp",
  ".heic": "image/heic", ".heif": "image/heif", ".tif": "image/tiff", ".tiff": "image/tiff", ".avif": "image/avif",
  ".dng": "image/x-adobe-dng", ".bmp": "image/bmp", ".mp4": "video/mp4", ".mov": "video/quicktime", ".m4v": "video/mp4",
  ".3gp": "video/3gpp", ".avi": "video/x-msvideo", ".mkv": "video/x-matroska", ".webm": "video/webm", ".mts": "video/mp2t",
  ".jfif": "image/jpeg", ".jpe": "image/jpeg", ".cr2": "image/x-canon-cr2", ".cr3": "image/x-canon-cr3", ".nef": "image/x-nikon-nef", ".arw": "image/x-sony-arw",
  ".orf": "image/x-olympus-orf", ".rw2": "image/x-panasonic-rw2", ".raf": "image/x-fuji-raf",
  ".m2ts": "video/mp2t", ".mpg": "video/mpeg", ".mpeg": "video/mpeg", ".wmv": "video/x-ms-wmv", ".3g2": "video/3gpp2", ".mp": "video/mp4",
};

export function isMediaFile(name: string) {
  const ext = path.extname(name).toLowerCase();
  return IMAGE_EXT.has(ext) || VIDEO_EXT.has(ext);
}

export const isVideoFile = (name: string) => VIDEO_EXT.has(path.extname(name).toLowerCase());
/** De opnamedatum die in de foto zelf staat, als die er is. */
export async function exifDatum(file: string): Promise<number | undefined> {
  const e = isVideoFile(file) ? undefined : await exifr.parse(file, ["DateTimeOriginal", "CreateDate"]).catch(() => undefined), d = e?.DateTimeOriginal ?? e?.CreateDate;
  return d instanceof Date && !isNaN(d.getTime()) ? d.getTime() : undefined;
}

async function sha256File(file: string): Promise<string> {
  const h = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}

let ffmpegAvailable: boolean | undefined;
async function hasFfmpeg() {
  if (ffmpegAvailable === undefined) ffmpegAvailable = await run("ffmpeg", ["-version"]).then(() => true, () => false);
  return ffmpegAvailable;
}

async function makeThumb(src: string, dest: string, isVideo: boolean): Promise<{ ok: boolean; width?: number; height?: number }> {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const frame = dest + ".frame.jpg";
  try {
    if (!isVideo) return { ok: true, ...(await mini(src, dest)) };
    if (!(await hasFfmpeg())) return { ok: false };
    // Na één seconde is er meestal meer te zien dan op het eerste beeld; een kortere video heeft daar niets.
    for (const begin of [["-ss", "1"], []]) if (!fs.existsSync(frame))
      await run("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", ...begin, "-i", src, "-threads", "1", "-frames:v", "1", frame], { timeout: 120_000 }).catch(() => {});
    return { ok: true, ...(await mini(frame, dest)) };
  } catch {
    return { ok: false };
  } finally { fs.rmSync(frame, { force: true }); }
}

export interface PhotoMeta {
  filename?: string;
  takenAt?: number;      // overschrijft EXIF (bijv. uit Google Takeout-JSON)
  lat?: number; lon?: number;
  description?: string;
  favorite?: boolean;
  albums?: string[];
}

/** Voegt een foto/video toe vanaf een bestand. Geeft {id, duplicate} terug. */
export async function addPhotoFromFile(src: string, meta: PhotoMeta = {}, opts: { move?: boolean; userId?: number; reserved?: boolean } = {}) {
  const userId = opts.userId ?? 1;
  const filename = meta.filename ?? path.basename(src);
  const ext = path.extname(filename).toLowerCase();
  const isVideo = VIDEO_EXT.has(ext);
  const sha = await sha256File(src);

  const existing = db.prepare("SELECT id,path,thumb_path,is_video FROM photos WHERE sha256 = ? AND user_id = ?").get(sha, userId) as { id: number; path: string; thumb_path: string | null; is_video: number } | undefined;
  if (existing) {
    const original = path.join(config.dataDir, existing.path);
    if (!fs.existsSync(original)) { fs.mkdirSync(path.dirname(original), { recursive: true }); await fs.promises.copyFile(src, original); fsyncFile(original); blobWritten(existing.path); }
    if (existing.thumb_path && !fs.existsSync(path.join(config.dataDir, existing.thumb_path))) {
      const thumb = path.join(config.dataDir, existing.thumb_path);
      const repaired = await boundedWork("thumbnails", 2, () => makeThumb(original, thumb, !!existing.is_video));
      if (repaired.ok) { fsyncFile(thumb); blobWritten(existing.thumb_path); }
    }
    if (getUser(userId)?.status !== "active" || !db.prepare("SELECT 1 FROM photos WHERE id=?").get(existing.id)) {
      removeUnreferencedFiles([existing.path, existing.thumb_path ?? ""]); throw Object.assign(new Error("Dit account is niet meer actief"), { statusCode: 401 });
    }
    addToAlbums(existing.id, meta.albums, userId);
    if (opts.move) fs.rmSync(src, { force: true });
    return { id: existing.id, duplicate: true };
  }
  const release = opts.reserved ? () => {} : reserveSpace(userId, fs.statSync(src).size);
  try {

  let exif: Record<string, unknown> | undefined;
  // Breedte- en lengtegraad rekent exifr uit de GPS-velden uit; die moeten dus zelf ook in de lijst staan.
  if (!isVideo) exif = await exifr.parse(src, { gps: true, pick: ["DateTimeOriginal", "CreateDate", "Make", "Model", "GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef", "OffsetTimeOriginal"] }).catch(() => undefined);

  const exifDate = (exif?.DateTimeOriginal ?? exif?.CreateDate) as Date | undefined;
  const takenAt = meta.takenAt ?? (exifDate instanceof Date && !isNaN(exifDate.getTime()) ? exifDate.getTime() : fs.statSync(src).mtimeMs);
  const d = new Date(takenAt);
  const rel = path.join(String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, "0"), sha + ext);
  const dest = path.join(paths.photoOriginals, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  // Zelfde inhoud bij een andere gebruiker: het bestand (op inhoud geadresseerd) is er al, alleen de gegevens zijn per gebruiker.
  const other = fs.existsSync(dest)
    ? (db.prepare("SELECT thumb_path, width, height FROM photos WHERE path = ? LIMIT 1").get(relData(dest)) as { thumb_path: string | null; width: number | null; height: number | null } | undefined)
    : undefined;
  if (other) { if (opts.move) fs.rmSync(src, { force: true }); }
  else if (opts.move) {
    try { fs.renameSync(src, dest); } catch { fs.copyFileSync(src, dest); fs.rmSync(src, { force: true }); }
  } else fs.copyFileSync(src, dest);

  const thumbPath = path.join(paths.photoThumbs, sha.slice(0, 2), sha + ".webp");
  const thumb = other?.thumb_path && fs.existsSync(thumbPath)
    ? { ok: true, width: other.width ?? undefined, height: other.height ?? undefined }
    : await boundedWork("thumbnails", 2, () => makeThumb(dest, thumbPath, isVideo));

  if (getUser(userId)?.status !== "active") {
    removeUnreferencedFiles([relData(dest), relData(thumbPath)]);
    throw Object.assign(new Error("Dit account is niet meer actief"), { statusCode: 401 });
  }

  fsyncFile(dest);
  if (thumb.ok) fsyncFile(thumbPath);

  const camera = [exif?.Make, exif?.Model].filter(Boolean).join(" ") || null;
  const destRel = relData(dest);
  const thumbRel = thumb.ok ? relData(thumbPath) : null;
  const id = db.transaction(() => {
    const r = db.prepare(`INSERT INTO photos (sha256, filename, mime, size, width, height, taken_at, lat, lon, camera, description, is_video, is_favorite, path, thumb_path, added, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      sha, filename, MIME[ext] ?? "application/octet-stream", fs.statSync(dest).size, thumb.width ?? null, thumb.height ?? null, Math.round(takenAt),
      meta.lat ?? (exif?.latitude as number | undefined) ?? null, meta.lon ?? (exif?.longitude as number | undefined) ?? null,
      camera, meta.description ?? null, isVideo ? 1 : 0, meta.favorite ? 1 : 0, destRel, thumbRel, Date.now(), userId);
    blobWritten(destRel);
    if (thumbRel) blobWritten(thumbRel);
    return Number(r.lastInsertRowid);
  })();
  addToAlbums(id, meta.albums, userId);
  return { id, duplicate: false };
  } finally { release(); }
}

function addToAlbums(photoId: number, albums: string[] | undefined, userId: number) {
  for (const name of albums ?? []) {
    db.prepare("INSERT OR IGNORE INTO albums (name, user_id) VALUES (?, ?)").run(name, userId);
    const a = db.prepare("SELECT id FROM albums WHERE name = ? AND user_id = ?").get(name, userId) as { id: number };
    db.prepare("INSERT OR IGNORE INTO album_photos (album_id, photo_id) VALUES (?, ?)").run(a.id, photoId);
  }
}
