/**
 * Terugzetten echt oefenen: op een tijdelijke, lege server de cloud terughalen uit elke opslag apart, de app erop
 * starten en kijken of mail, agenda en foto's er zijn. De workflow "Mijn cloud" (src/console/mijncloud.ts) maakt die
 * server en haalt hem weer weg.
 *
 * Deze server doet nooit mee met de echte cloud. Hij krijgt de hoofdsleutel niet, leest alleen uit de opslag, wordt geen
 * leider, zet geen DNS en luistert nergens. Wachtende mail, meldingen en de Gmail-koppeling gaan uit voordat de app start.
 *
 *   node dist/cluster/oefening.js          alles (OEFENING_URL + OEFENING_TOKEN)
 *   node dist/cluster/oefening.js start    alleen de app proberen op DATA_DIR (start het eerste zelf)
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { request } from "undici";
import { removeReplicationTriggers } from "./changelog.js";
import { restoreFromStore } from "./backup.js";
import { deriveKey, openJson, sealJson } from "./crypto.js";
import { verifyRestoredBlobs } from "./recovery.js";
import { fetchUrl, makeStore, type StoreConfig } from "./stores.js";

export interface OefenOpdracht {
  /** Alleen de twee sleutels om de back-up te lezen (hex), niet de hoofdsleutel. */
  dbKey: string; blobsKey: string;
  stores: StoreConfig[];
  /** Tijdelijk adres (PUT) voor de versleutelde uitslag. */
  uitslagUrl: string;
  appEnv: Record<string, string>;
}
export interface OefenUitslag {
  stores: { name: string; ok: boolean; seconds: number; upTo: number | null; seq: number; files: number; missing: number; damaged: number; app: boolean; error?: string }[];
}
export const oefenSleutel = (token: string) => deriveKey(Buffer.from(token, "hex"), "oefening");

/** Niets mag naar buiten: wachtende mail, meldingen naar telefoons en de Gmail-koppeling eruit. */
export function maakStil(file: string) {
  const db = new Database(file);
  try {
    db.pragma("foreign_keys = ON");
    removeReplicationTriggers(db); // die weigeren schrijven zonder leider; deze kopie hoort nergens meer bij
    db.transaction(() => {
      db.exec("DELETE FROM mail_outbox; DELETE FROM push_subscriptions; DELETE FROM settings WHERE key LIKE 'gmail%' OR key IN ('mail_relay', 'alert_email', 'dienst_report')");
    })();
  } finally { db.close(); }
}

async function probeer(cfg: StoreConfig, o: OefenOpdracht, work: string): Promise<OefenUitslag["stores"][number]> {
  const t0 = Date.now();
  const uit: OefenUitslag["stores"][number] = { name: cfg.name, ok: false, seconds: 0, upTo: null, seq: 0, files: 0, missing: 0, damaged: 0, app: false };
  const dir = fs.mkdtempSync(path.join(work, "oefening-"));
  try {
    const store = makeStore(cfg), file = path.join(dir, "eigen-cloud.sqlite");
    const r = await restoreFromStore(store, Buffer.from(o.dbKey, "hex"), file);
    if (!r) throw new Error("geen bruikbare back-up gevonden");
    uit.upTo = r.lastTs; uit.seq = r.seq;
    const db = new Database(file, { readonly: true });
    try {
      const b = await verifyRestoredBlobs(db, store, Buffer.from(o.blobsKey, "hex"), dir);
      uit.files = b.checked; uit.missing = b.missing; uit.damaged = b.damaged;
    } finally { db.close(); }
    maakStil(file);
    const env = { ...process.env, ...o.appEnv, DATA_DIR: dir, SESSION_SECRET: crypto.randomBytes(32).toString("hex"), OEFENING_URL: "", OEFENING_TOKEN: "" };
    const code = await new Promise<number | null>((res, rej) => {
      const p = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "start"], { env, stdio: ["ignore", "ignore", "inherit"], timeout: 120_000 });
      p.on("error", rej); p.on("exit", res);
    });
    uit.app = code === 0;
    if (!uit.app) throw new Error("de app start niet met deze gegevens");
    if (uit.missing || uit.damaged) throw new Error("er ontbreken bestanden of ze zijn beschadigd");
    uit.ok = true;
  } catch (e) { uit.error = (e as Error).message.slice(0, 300); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); uit.seconds = Math.round((Date.now() - t0) / 1000); }
  return uit;
}

export async function oefen(o: OefenOpdracht, work = os.tmpdir()): Promise<OefenUitslag> {
  fs.mkdirSync(work, { recursive: true });
  const uit: OefenUitslag = { stores: [] };
  for (const s of o.stores) uit.stores.push(await probeer(s, o, work));
  return uit;
}

/** De echte app op de teruggehaalde gegevens, zonder poort: inloggen als eigenaar en mail, agenda en foto's opvragen. */
async function start() {
  const { buildApp } = await import("../server.js");
  const { createToken } = await import("../auth.js");
  const { db } = await import("../db.js");
  const app = await buildApp();
  const headers = { authorization: `Bearer ${createToken(undefined, "Oefening")}` };
  const haal = async (url: string) => {
    const r = await app.inject({ url, headers });
    if (r.statusCode !== 200) throw new Error(`${url.split("?")[0]} geeft ${r.statusCode}`);
    return r;
  };
  await haal("/healthz");
  await haal("/api/me");
  await haal("/api/mail/messages?folder=inbox");
  await haal("/api/calendars");
  await haal(`/api/events?from=${Date.now() - 180 * 864e5}&to=${Date.now() + 180 * 864e5}`);
  await haal("/api/photos");
  // Eén echte mail en één echte foto openen (van de eigenaar).
  const mail = db.prepare("SELECT id FROM messages WHERE user_id = 1 ORDER BY id DESC LIMIT 1").get() as { id: number } | undefined;
  if (mail) await haal(`/api/mail/messages/${mail.id}`);
  const foto = db.prepare("SELECT id FROM photos WHERE user_id = 1 AND deleted_at IS NULL ORDER BY id DESC LIMIT 1").get() as { id: number } | undefined;
  if (foto) await haal(`/api/photos/${foto.id}/original`);
  await app.close();
}

async function main() {
  if (process.argv[2] === "start") { await start(); process.exit(0); }
  const token = process.env.OEFENING_TOKEN!, key = oefenSleutel(token);
  let buf: Buffer | null = null;
  for (let i = 0; i < 200 && !(buf = await fetchUrl(process.env.OEFENING_URL!).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 3000));
  if (!buf) throw new Error("Opdracht niet gevonden");
  const o = openJson<OefenOpdracht>(key, buf, "oefening");
  const uit = sealJson(key, await oefen(o, process.env.DATA_DIR || os.tmpdir()), "oefening-uitslag");
  if (o.uitslagUrl.startsWith("file://")) { fs.writeFileSync(o.uitslagUrl.slice(7), uit); return; }
  const r = await request(o.uitslagUrl, { method: "PUT", body: uit, headers: { "content-length": String(uit.length) } });
  await r.body.dump();
  if (r.statusCode >= 300) throw new Error(`Uitslag bewaren mislukt: ${r.statusCode}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error((e as Error).message); process.exit(1); });
