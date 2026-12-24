import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { db } from "./db.js";
import { config } from "./config.js";
import { storageLimit, storageUsage } from "./users.js";

const pools = new Map<string, { active: number; waiting: (() => void)[] }>();
export async function boundedWork<T>(name: string, limit: number, fn: () => Promise<T>, maxWaiting = 32): Promise<T> {
  let pool = pools.get(name);
  if (!pool) pools.set(name, (pool = { active: 0, waiting: [] }));
  if (pool.active >= limit) {
    if (pool.waiting.length >= maxWaiting) throw Object.assign(new Error("Er is veel werk tegelijk. Probeer het later opnieuw."), { statusCode: 429 });
    await new Promise<void>((resolve) => pool!.waiting.push(resolve));
  } else pool.active++;
  try { return await fn(); } finally {
    const next = pool.waiting.shift();
    if (next) next(); else pool.active--;
  }
}

export function reserveSpace(userId: number, bytes: number, lifetimeMs = 30 * 60_000, existingData = false) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw Object.assign(new Error("Ongeldige bestandsgrootte"), { statusCode: 400 });
  const id = crypto.randomUUID();
  const resize = db.transaction((amount: number) => {
    if (!Number.isSafeInteger(amount) || amount < 0) throw Object.assign(new Error("Ongeldige bestandsgrootte"), { statusCode: 400 });
    db.prepare("DELETE FROM _resource_reservations WHERE expires < ?").run(Date.now());
    const total = (db.prepare("SELECT COALESCE(SUM(bytes),0) AS n FROM _resource_reservations WHERE id<>?").get(id) as { n: number }).n;
    const mine = (db.prepare("SELECT COALESCE(SUM(bytes),0) AS n FROM _resource_reservations WHERE user_id=? AND id<>?").get(userId, id) as { n: number }).n;
    const disk = fs.statfsSync(config.dataDir);
    const free = disk.bavail * disk.bsize;
    const quota = storageLimit(userId);
    if (amount + total + 64 * 1024 * 1024 > free) throw Object.assign(new Error("Niet genoeg vrije opslagruimte voor dit bestand"), { statusCode: 507 });
    if (!existingData && quota > 0 && (storageUsage().get(userId)?.total ?? 0) + mine + amount > quota) {
      throw Object.assign(new Error("De opslagruimte van dit account is vol. Maak ruimte vrij, of vraag de eigenaar van de cloud om meer."), { statusCode: 507 });
    }
    db.prepare("INSERT INTO _resource_reservations VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET bytes=excluded.bytes,expires=excluded.expires").run(id, userId, amount, Date.now() + lifetimeMs);
  });
  resize(bytes);
  return Object.assign(() => db.prepare("DELETE FROM _resource_reservations WHERE id=?").run(id), { resize });
}

/**
 * Ontvangen bestand naar schijf, met de ruimte vooraf gereserveerd en de grootte begrensd. Roep daarna altijd release() aan.
 * Meer dan twee tegelijk wachten op elkaar; met een eigen `rij` houden bezoekers de uploads van de gebruikers zelf niet op.
 */
export async function spoolUpload(source: Readable, file: string, userId: number, { maximum: hooguit = Infinity, rij = "uploads", teGroot = "Bestand is te groot" } = {}) {
  const maximum = Math.min(hooguit, Number(process.env.EIGEN_MAX_UPLOAD_BYTES ?? 8 * 1024 ** 3));
  const release = reserveSpace(userId, 0), hash = crypto.createHash("sha256");
  let size = 0, reserved = 0;
  const budget = new Transform({ transform(chunk, _encoding, callback) {
    try {
      size += chunk.length;
      if (size > maximum) throw Object.assign(new Error(teGroot), { statusCode: 413 });
      if (size > reserved) {
        reserved = Math.min(maximum, size + 1024 ** 2);
        try { release.resize(reserved); } catch { reserved = size; release.resize(reserved); }
      }
      hash.update(chunk);
      callback(null, chunk);
    } catch (e) { callback(e as Error); }
  } });
  try {
    await boundedWork(rij, 2, () => pipeline(source, budget, fs.createWriteStream(file)));
    if ((source as { truncated?: boolean }).truncated) throw Object.assign(new Error("Bestand is te groot"), { statusCode: 413 });
  } catch (e) { release(); throw e; }
  return { size, sha256: hash.digest("hex"), release };
}

export function fsyncFile(file: string) {
  const fd = fs.openSync(file, "r");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  let directory = path.dirname(file);
  const inside = !path.relative(config.dataDir, directory).startsWith("..");
  for (;;) {
    const dir = fs.openSync(directory, "r");
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
    if (!inside || directory === config.dataDir || directory === path.dirname(directory)) break;
    directory = path.dirname(directory);
  }
}
