/**
 * Je cloud terughalen uit de kopie thuis (thuiskopie.ts), op een NAS of computer, zonder enige cloud:
 *
 *   docker run --rm -it -p 3000:3000 -v <kopie>:/kopie:ro -v <lege map>:/data <image> node dist/zekerheid/terughalen.js
 *
 * Vraagt de herstelsleutel, zet de database en alle bestanden terug, controleert ze, en laat de cloud daarna op poort 3000 zien.
 * Het is een kopie om in te kijken: hij stuurt niets naar buiten. Nog eens starten met dezelfde map opent wat er al staat.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { restoreFromStore } from "../cluster/backup.js";
import { keysFor } from "../cluster/config.js";
import { openJson } from "../cluster/crypto.js";
import { maakStil } from "../cluster/herstelproef.js";
import { sluitNetwerk } from "../cluster/netdicht.js";
import { misZin, verifyRestoredBlobs } from "../cluster/recovery.js";
import { FsStore } from "../cluster/stores.js";
import { hoofdUit, KLUIS, openKluis } from "../console/herstelsleutel.js";

/** Zoals iemand hem overtypt van papier: spaties, hoofdletters, een O voor een 0. */
export const netjes = (x: string) => x.replace(/\s|-/g, "").toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1");

/** Op een nieuw blad staat een andere sleutel dan die van de back-ups. Die volgt eruit, of staat in de kluis die ermee opengaat. */
async function hoofdsleutel(store: FsStore, sleutel: string) {
  const kluis = openKluis(await store.getBuffer(KLUIS), sleutel)?.config.masterKey;
  if (kluis) return kluis;
  const stand = await store.getBuffer("manifest.enc"), past = (k: string) => { try { openJson(keysFor({ masterKey: k }).manifest!, stand!, "manifest"); return true; } catch { return false; } };
  return past(hoofdUit(sleutel)) ? hoofdUit(sleutel) : sleutel;
}

export async function terughalen(kopie: string, naar: string, sleutel: string) {
  if (!fs.existsSync(path.join(kopie, "db", "snapshots"))) throw new Error(`In ${kopie} staat geen kopie van een Eigen Cloud. Kies de map waar LEESMIJ.txt in staat.`);
  const doel = path.join(naar, "eigen-cloud.sqlite");
  if (fs.existsSync(doel)) throw new Error(`In ${naar} staat al een cloud. Kies een lege map.`);
  const getypt = netjes(sleutel);
  if (!/^[0-9a-f]{64}$/.test(getypt)) throw new Error("Dit is geen herstelsleutel. Hij bestaat uit 8 groepen van 8 tekens.");
  const store = new FsStore({ name: "thuis", type: "fs", purpose: "backup", dir: kopie }), keys = keysFor({ masterKey: await hoofdsleutel(store, getypt) });
  fs.mkdirSync(naar, { recursive: true });
  // Eerst onder een andere naam: een half teruggehaalde cloud mag er nooit uitzien als een hele.
  const bezig = doel + ".bezig";
  try {
    const r = await restoreFromStore(store, keys.db!, bezig).catch((e: Error) => { throw new Error(`De back-up is niet te openen. Klopt de herstelsleutel? (${e.message})`); });
    if (!r) throw new Error("Er staat nog geen volledige back-up in deze map.");
    const db = new Database(bezig);
    let bestanden;
    try { bestanden = await verifyRestoredBlobs(db, store, keys.blobs!, naar); db.pragma("wal_checkpoint(TRUNCATE)"); } finally { db.close(); }
    maakStil(bezig);
    fs.renameSync(bezig, doel);
    return { tot: r.lastTs, bestanden };
  } finally { for (const s of ["", "-wal", "-shm"]) fs.rmSync(bezig + s, { force: true }); }
}

async function main() {
  const [kopie = "/kopie", naar = process.env.DATA_DIR ?? "/data"] = process.argv.slice(2);
  if (!fs.existsSync(path.join(naar, "eigen-cloud.sqlite"))) {
    let sleutel = process.env.HERSTELSLEUTEL ?? "";
    if (!sleutel) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); sleutel = await rl.question("Herstelsleutel: "); rl.close(); }
    console.log("Bezig met terughalen en controleren. Dit kan lang duren.");
    const { tot, bestanden: b } = await terughalen(kopie, naar, sleutel);
    console.log(`Teruggehaald tot en met ${tot ? new Date(tot).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" }) : "onbekend"}. ${b.checked} van ${b.total} bestanden gecontroleerd.`);
    if (b.missing || b.damaged) console.log(`Let op: ${misZin(b)}. De rest is wel te openen.`);
  }
  if (process.env.ALLEEN_TERUGHALEN) return;
  // Thuis is er geen certificaat; met NODE_ENV=production zou inloggen over http niet lukken.
  Object.assign(process.env, { DATA_DIR: naar, NODE_ENV: "thuis", SESSION_SECRET: crypto.randomBytes(32).toString("hex"), ICAL_TOKEN: crypto.randomBytes(16).toString("hex") });
  sluitNetwerk(); // hij stuurt niets naar buiten, ook niet via de koppelingen die in de kopie staan
  const { buildApp } = await import("../server.js"), poort = Number(process.env.HTTP_PORT ?? 3000);
  await (await buildApp()).listen({ port: poort, host: "0.0.0.0" });
  console.log(`Klaar. Open http://het-adres-van-dit-apparaat:${poort} en log in zoals je gewend bent. Stoppen: Ctrl+C.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error((e as Error).message); process.exit(1); });
