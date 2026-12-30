/**
 * Je cloud terughalen uit de kopie thuis (thuiskopie.ts), op een NAS of computer, zonder enige cloud:
 *
 *   docker run --rm -it -p 3000:3000 -v <kopie>:/kopie:ro -v <lege map>:/data <image> node dist/zekerheid/terughalen.js
 *
 * Vraagt de herstelsleutel en of het van vóór een bepaalde dag moet zijn, zet de database en alle bestanden terug, controleert ze, en laat de cloud daarna
 * op poort 3000 zien. Het is een kopie om in te kijken: hij stuurt niets naar buiten. Nog eens starten met dezelfde map opent wat er al staat.
 * Zonder vragen: HERSTELSLEUTEL en eventueel VOOR="20-12-2026 14:30".
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { wallToUtc } from "../calendar/recurrence.js";
import { listChain, restoreFromStore } from "../cluster/backup.js";
import { keysFor } from "../cluster/config.js";
import { openJson } from "../cluster/crypto.js";
import { maakStil } from "../cluster/herstelproef.js";
import { sluitNetwerk } from "../cluster/netdicht.js";
import { misZin, verifyRestoredBlobs } from "../cluster/recovery.js";
import { hoofdUit, KLUIS, openKluis } from "../console/herstelsleutel.js";
import { KopieMap } from "./kopiemap.js";

/** Zoals iemand hem overtypt van papier: spaties, hoofdletters, een O voor een 0. */
export const netjes = (x: string) => x.replace(/\s|-/g, "").toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1");

const TZ = "Europe/Amsterdam", dagTekst = (t: number) => new Date(t).toLocaleDateString("nl-NL", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" });
/** "20-12-2026", "2026-12-20" of met een tijd erachter; zonder tijd het begin van die dag. Leeg = het nieuwste. */
export function voorWanneer(x: string): number | undefined {
  if (!x.trim()) return undefined;
  const m = /^(?:(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})|(\d{4})-(\d{1,2})-(\d{1,2}))(?:[ T]+(\d{1,2})[:.](\d{2}))?$/.exec(x.trim());
  const [j, mnd, d, u, min] = m ? [m[3] ?? m[4], m[2] ?? m[5], m[1] ?? m[6], m[7] ?? 0, m[8] ?? 0].map(Number) : [], wand = m ? Date.UTC(j, mnd - 1, d, u, min) : NaN, w = new Date(wand);
  if (!m || w.getUTCDate() !== d || w.getUTCMonth() !== mnd - 1 || u > 23 || min > 59) throw new Error("Dit is geen dag. Typ hem zoals 20-12-2026, of met een tijd erachter: 20-12-2026 14:30.");
  return wallToUtc(wand, TZ);
}

/** Op een nieuw blad staat een andere sleutel dan die van de back-ups. Die volgt eruit, of staat in de kluis die ermee opengaat. */
async function hoofdsleutel(map: KopieMap, sleutel: string) {
  for (const f of map.versies(KLUIS)) { const kluis = openKluis(fs.readFileSync(f), sleutel)?.config.masterKey; if (kluis) return kluis; }
  const manifest = await map.getBuffer("manifest.enc"), opent = (k: string) => { try { openJson(keysFor({ masterKey: k }).manifest!, manifest!, "manifest"); return true; } catch { return false; } };
  const uit = hoofdUit(sleutel);
  return opent(uit) || (!opent(sleutel) && await map.past(keysFor({ masterKey: uit }).db!)) ? uit : sleutel;
}

/** De volledige back-ups die er staan, de oudste eerst. */
async function volledige(map: KopieMap) { const { snapshots, apart } = await listChain(map); return [...snapshots, ...apart].sort((a, b) => a.ts - b.ts); }

/** `voor`: zoals het vlak voor dit moment was. `ookLater`: ook met back-ups die hier pas later binnenkwamen. Geeft bij `letOp` wat iemand moet weten. */
export async function terughalen(kopie: string, naar: string, sleutel: string, { voor, ookLater }: { voor?: number; ookLater?: boolean } = {}) {
  if (!fs.existsSync(path.join(kopie, "db", "snapshots"))) throw new Error(`In ${kopie} staat geen kopie van een Eigen Cloud. Kies de map waar LEESMIJ.txt in staat.`);
  const doel = path.join(naar, "eigen-cloud.sqlite");
  if (fs.existsSync(doel)) throw new Error(`In ${naar} staat al een cloud. Kies een lege map.`);
  const getypt = netjes(sleutel);
  if (!/^[0-9a-f]{64}$/.test(getypt)) throw new Error("Dit is geen herstelsleutel. Hij bestaat uit 8 groepen van 8 tekens.");
  const store = new KopieMap(kopie), alle = await volledige(store);
  if (!alle.length) throw new Error("Er staat nog geen volledige back-up in deze map.");
  const keys = keysFor({ masterKey: await hoofdsleutel(store, getypt) }), until = voor === undefined ? undefined : voor - 1;
  if (!await store.past(keys.db!)) throw new Error("De back-up is niet te openen. Klopt de herstelsleutel?");
  if (until !== undefined && alle[0].ts > until) throw new Error(`Van zo lang geleden staat hier geen volledige back-up. De oudste is van ${dagTekst(alle[0].ts)}.`);
  fs.mkdirSync(naar, { recursive: true });
  // Eerst onder een andere naam: een half teruggehaalde cloud mag er nooit uitzien als een hele.
  const bezig = doel + ".bezig", letOp: string[] = [];
  try {
    // Eén onleesbaar deel houdt alles tegen wat erop aansluit. Dan nog eens met alleen wat wel te openen is.
    let r: Awaited<ReturnType<typeof restoreFromStore>> = null, fout: Error | undefined;
    const pogingen = [false, true].flatMap((later) => (later && until === undefined ? [] : [{ tot: until, ookLater: later || ookLater }, { tot: until, ookLater: later || ookLater, heel: true }]));
    for (const p of pogingen) {
      r = await restoreFromStore(store.lees(keys, p), keys.db!, bezig, { until }).catch((e: Error) => { fout ??= e; return null; }); if (!r) continue;
      if (p.heel) letOp.push("Let op: een deel van de back-up is niet te openen. Dit is het nieuwste dat wel klopt.");
      const van = alle.find((s) => s.key === r!.snapshot)!.ts, later = p.ookLater || until === undefined ? undefined : [...alle].reverse().find((s) => s.ts <= until && s.ts > van && !store.versies(s.key).length);
      if (p.ookLater && !ookLater) letOp.push("Let op: deze back-up is van voor die dag, maar kwam pas later op dit apparaat aan. Kijk goed of alles klopt.");
      if (later) letOp.push(`Let op: er staat ook een back-up van ${dagTekst(later.ts)}. Die kwam hier pas na die dag aan en is daarom overgeslagen. Wil je hem toch proberen, zet dan -e OOK_LATER=1 in de opdracht en kies een andere lege map.`);
      break;
    }
    if (!r) throw new Error(fout ? `De back-up is niet te openen. (${fout.message})` : "Er staat geen volledige back-up die te openen is in deze map.");
    const db = new Database(bezig);
    let bestanden;
    try { bestanden = await verifyRestoredBlobs(db, store, keys.blobs!, naar); db.pragma("wal_checkpoint(TRUNCATE)"); } finally { db.close(); }
    maakStil(bezig);
    fs.renameSync(bezig, doel);
    return { tot: r.lastTs, bestanden, letOp };
  } finally { for (const s of ["", "-wal", "-shm"]) fs.rmSync(bezig + s, { force: true }); }
}

/** De vraag van welk moment, tot er een antwoord is waar we iets mee kunnen. */
async function vraagMoment(rl: readline.Interface, kopie: string) {
  const alle = await volledige(new KopieMap(kopie)); if (!alle.length) return undefined;
  console.log(`In deze map staan volledige back-ups van ${dagTekst(alle[0].ts)} tot en met ${dagTekst(alle.at(-1)!.ts)}.\nIs er iets misgegaan, zoals een inbraak? Typ dan de dag waarop dat begon, zoals 20-12-2026. Je krijgt je cloud terug zoals hij vlak daarvoor was.`);
  for (;;) try { return voorWanneer(await rl.question("Dag (of Enter voor het nieuwste): ")); } catch (e) { console.log((e as Error).message); }
}

async function main() {
  const [kopie = "/kopie", naar = process.env.DATA_DIR ?? "/data"] = process.argv.slice(2);
  if (!fs.existsSync(path.join(naar, "eigen-cloud.sqlite"))) {
    let sleutel = process.env.HERSTELSLEUTEL ?? "", voor = voorWanneer(process.env.VOOR ?? "");
    if (!sleutel) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); sleutel = await rl.question("Herstelsleutel: "); voor ??= await vraagMoment(rl, kopie); rl.close(); }
    console.log("Bezig met terughalen en controleren. Dit kan lang duren.");
    const { tot, bestanden: b, letOp } = await terughalen(kopie, naar, sleutel, { voor, ookLater: !!process.env.OOK_LATER });
    console.log(`Teruggehaald tot en met ${tot ? new Date(tot).toLocaleString("nl-NL", { timeZone: TZ }) : "onbekend"}. ${b.checked} van ${b.total} bestanden gecontroleerd.`);
    for (const x of letOp) console.log(x);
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
