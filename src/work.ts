import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { db } from "./db.js";
import { config } from "./config.js";
import { OWNER_ID, storageLimit, storageUsage } from "./users.js";
import { ruimteVoor, schijfmeter, ServerVol, wachtZin, type Voor } from "./schijfruimte.js";

/** Schijf vol of de limiet van het account bereikt: stoppen en later verder, anders ontbreekt er stil iets. */
export const storageFull = (e: unknown) => (e as { statusCode?: number }).statusCode === 507 || /^(ENOSPC|EDQUOT|SQLITE_FULL|SQLITE_IOERR)/.test((e as { code?: string }).code ?? "");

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

/**
 * Wat een account gebruikt. Alles optellen duurt bij honderdduizenden berichten merkbaar lang, en bij een import gebeurt dit bij elk bericht.
 * Duurt het lang, dan geldt de uitkomst even langer en telt mee wat er sindsdien bij kwam. Dat is nooit te weinig; lijkt het account zo vol,
 * dan tellen we opnieuw.
 */
const geteld = new Map<number, { tot: number; bytes: number }>();
function gebruikt(userId: number, opnieuw = false) {
  const eerder = geteld.get(userId), nu = Date.now();
  if (eerder && !opnieuw && nu < eerder.tot) return eerder.bytes;
  const start = performance.now(), bytes = storageUsage().get(userId)?.total ?? 0, duur = performance.now() - start;
  if (duur < 5) geteld.delete(userId); else geteld.set(userId, { tot: nu + Math.min(10_000, duur * 50), bytes });
  return bytes;
}

/** Wat er nog bij kan: op de schijf, en binnen de ruimte van dit account. */
export function vrijeRuimte(userId: number): number {
  const disk = fs.statfsSync(config.dataDir), limiet = storageLimit(userId), ruimte = disk.bavail * disk.bsize;
  return limiet ? Math.max(0, Math.min(ruimte, limiet - (storageUsage().get(userId)?.total ?? 0))) : ruimte;
}

/** Er past iets niet. Wat er al wacht op ruimte zegt dat het vanzelf verdergaat; ligt het aan dit ene bestand, dan staat dat er. */
function pastNiet(userId: number, voor: Voor, over: number): Error {
  if (voor === "oud") return new ServerVol(wachtZin(userId === OWNER_ID));
  return Object.assign(new Error(voor === "nieuw" && over <= 0 ? "Je cloud is bijna vol. Wat er nog vrij is, blijft over voor nieuwe mail. Maak eerst ruimte." : "Niet genoeg vrije opslagruimte voor dit bestand"), { statusCode: 507 });
}

/** `voor` bepaalt hoeveel er vrij blijft (schijfruimte.ts). `bestaat`: het stond er al, dus het telt niet nog eens voor de limiet van het account. */
export function reserveSpace(userId: number, bytes: number, { duur = 30 * 60_000, bestaat = false, voor = "nieuw" }: { duur?: number; bestaat?: boolean; voor?: Voor } = {}) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw Object.assign(new Error("Ongeldige bestandsgrootte"), { statusCode: 400 });
  const id = crypto.randomUUID();
  const resize = db.transaction((amount: number) => {
    if (!Number.isSafeInteger(amount) || amount < 0) throw Object.assign(new Error("Ongeldige bestandsgrootte"), { statusCode: 400 });
    db.prepare("DELETE FROM _resource_reservations WHERE expires < ?").run(Date.now());
    const total = (db.prepare("SELECT COALESCE(SUM(bytes),0) AS n FROM _resource_reservations WHERE id<>?").get(id) as { n: number }).n;
    const mine = (db.prepare("SELECT COALESCE(SUM(bytes),0) AS n FROM _resource_reservations WHERE user_id=? AND id<>?").get(userId, id) as { n: number }).n;
    const quota = storageLimit(userId), schijf = schijfmeter.ruimte(config.dataDir), over = schijf ? ruimteVoor(schijf, voor) - total : Infinity;
    if (amount > over) throw pastNiet(userId, voor, over);
    if (!bestaat && quota > 0 && gebruikt(userId) + mine + amount > quota && gebruikt(userId, true) + mine + amount > quota) {
      throw Object.assign(new Error("De opslagruimte van dit account is vol. Maak ruimte vrij, of vraag de eigenaar van de cloud om meer."), { statusCode: 507 });
    }
    db.prepare("INSERT INTO _resource_reservations VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET bytes=excluded.bytes,expires=excluded.expires").run(id, userId, amount, Date.now() + duur);
  });
  resize(bytes);
  return Object.assign(() => {
    const klaar = db.prepare("DELETE FROM _resource_reservations WHERE id=? RETURNING bytes").get(id) as { bytes: number } | undefined, stand = geteld.get(userId);
    if (klaar && stand) stand.bytes += klaar.bytes;
  }, { resize });
}

/**
 * Ontvangen bestand naar schijf, met de ruimte vooraf gereserveerd en de grootte begrensd. Roep daarna altijd release() aan.
 * Meer dan twee tegelijk wachten op elkaar; met een eigen `rij` houden bezoekers de uploads van de gebruikers zelf niet op.
 */
export async function spoolUpload(source: Readable, file: string, userId: number, { maximum: hooguit = Infinity, rij = "uploads", teGroot = "Bestand is te groot", voor }: { maximum?: number; rij?: string; teGroot?: string; voor?: Voor } = {}) {
  const maximum = Math.min(hooguit, Number(process.env.EIGEN_MAX_UPLOAD_BYTES ?? 8 * 1024 ** 3));
  const release = reserveSpace(userId, 0, { voor }), hash = crypto.createHash("sha256");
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
