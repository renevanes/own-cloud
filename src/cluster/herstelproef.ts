/**
 * Herstelproef: haalt je cloud terug uit één back-up, op een tijdelijke lege server (zie MIJN-CLOUD.md).
 * Draait als `node dist/cluster/herstelproef.js` in het gewone image, los van je echte cloud: hij leest alleen uit de
 * back-up, doet niet mee aan het cluster en verstuurt niets. Zodra de teruggehaalde cloud start, gaat het netwerk dicht
 * (netdicht.ts). De uitkomst gaat daarna versleuteld terug via een tijdelijke link.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { request } from "../verkeer.js";
import { restoreFromStore } from "./backup.js";
import { removeReplicationTriggers } from "./changelog.js";
import { deriveKey, openJson, sealJson } from "./crypto.js";
import { verifyRestoredBlobs } from "./recovery.js";
import { sluitNetwerk } from "./netdicht.js";
import { telInhoud, type Inhoud } from "./testuitslag.js";
import { fetchUrl, makeStore, type StoreConfig } from "./stores.js";

export interface ProefOpdracht { store: StoreConfig; dbKey: string; blobKey: string; uitkomstUrl: string }
export interface ProefUitkomst {
  ok: boolean;
  stap: "database" | "bestanden" | "starten" | "klaar";
  fout?: string;
  /** Tijd van de laatste wijziging die in de back-up zat. */
  lastTs?: number | null;
  bestanden?: { total: number; missing: number; damaged: number; bytes?: number; /** Welke, hooguit twintig. */ mis?: string[] };
  /** Tot en met deze wijziging is alles terug; gelijk aan de stand van je echte cloud als er niets ontbreekt. */
  seq?: number;
  /** Zoveel is er per onderdeel terug, geteld zoals het scherm Opslag dat doet. */
  delen?: { id: string; aantal: number }[];
  /** Hoeveel mails, afspraken, foto's en bestanden er terug zijn. */
  inhoud?: Inhoud;
  /** Hoe lang het terugzetten en het nakijken van de bestanden duurden, in ms. */
  duur?: { database?: number; bestanden?: number };
}

/** Zoveel bestanden tegelijk: deze server doet verder niets, en één voor één duurt het bij tienduizenden mails uren. */
const TEGELIJK = 24;

const sleutel = (token: string) => deriveKey(Buffer.from(token, "hex"), "herstelproef");
export const verpakOpdracht = (token: string, o: ProefOpdracht) => sealJson(sleutel(token), o, "opdracht");
export const openOpdracht = (token: string, b: Buffer) => openJson<ProefOpdracht>(sleutel(token), b, "opdracht");
export const verpakUitkomst = (token: string, u: ProefUitkomst) => sealJson(sleutel(token), u, "uitkomst");
export const openUitkomst = (token: string, b: Buffer) => openJson<ProefUitkomst>(sleutel(token), b, "uitkomst");

/** De kopie mag niets naar buiten doen: geen mail uit de wachtrij, geen Gmail, geen meldingen. */
export function maakStil(file: string) {
  const db = new Database(file);
  try {
    removeReplicationTriggers(db); // schrijven mag anders alleen als leider van een cluster
    db.exec("DELETE FROM mail_delivery; DELETE FROM mail_outbox; DELETE FROM push_subscriptions; DELETE FROM import_jobs; DELETE FROM media_jobs;");
    db.exec("DELETE FROM settings WHERE key LIKE 'gmail%' OR key LIKE 'mailkopie%' OR key IN ('mail_relay', 'mail_out', 'alert_email', 'dienst_report', 'admin_config', 'plaats_los')");
  } finally { db.close(); }
}

export async function herstelproef(o: ProefOpdracht, dataDir: string): Promise<ProefUitkomst> {
  let stap: ProefUitkomst["stap"] = "database";
  const uit: Omit<ProefUitkomst, "ok" | "stap"> = { duur: {} };
  let begin = Date.now();
  try {
    const store = makeStore(o.store), file = path.join(dataDir, "eigen-cloud.sqlite");
    fs.mkdirSync(dataDir, { recursive: true });
    const r = await restoreFromStore(store, Buffer.from(o.dbKey, "hex"), file);
    if (!r) throw new Error("er staat nog geen volledige back-up");
    Object.assign(uit, { lastTs: r.lastTs, seq: r.seq }); uit.duur!.database = Date.now() - begin;

    stap = "bestanden"; begin = Date.now();
    const db = new Database(file, { readonly: true });
    try {
      const b = await verifyRestoredBlobs(db, store, Buffer.from(o.blobKey, "hex"), dataDir, TEGELIJK);
      uit.bestanden = { total: b.total, missing: b.missing, damaged: b.damaged, bytes: b.bytes, mis: b.failures };
      uit.inhoud = telInhoud(db);
    } finally { db.close(); }
    uit.duur!.bestanden = Date.now() - begin;
    if (uit.bestanden.missing || uit.bestanden.damaged) throw new Error(`${uit.bestanden.missing} bestanden ontbreken en ${uit.bestanden.damaged} zijn beschadigd`);

    stap = "starten";
    maakStil(file);
    // In de back-up staan ook je koppelingen met andere diensten. Een oefening mag daar nooit iets veranderen. Alleen de uitkomst mag nog weg.
    sluitNetwerk([new URL(o.uitkomstUrl).hostname]);
    Object.assign(process.env, { DATA_DIR: dataDir, SESSION_SECRET: crypto.randomBytes(32).toString("hex"), ICAL_TOKEN: crypto.randomBytes(16).toString("hex") });
    const { buildApp } = await import("../server.js");
    const app = await buildApp();
    try {
      // Als eigenaar elk onderdeel opvragen, en de oudste en nieuwste mail en de nieuwste foto echt openen.
      const { createToken } = await import("../auth.js");
      const teruggehaald = (await import("../db.js")).db, nieuwste = (sql: string) => (teruggehaald.prepare(sql).get() as { id: number } | undefined)?.id;
      const { OWNER_ID: eigenaar } = await import("../users.js");
      const headers = { authorization: `Bearer ${createToken(undefined, "Hersteltest")}` };
      const mails = ["DESC", "ASC"].map((volgorde) => nieuwste(`SELECT id FROM messages WHERE user_id = ${eigenaar} ORDER BY id ${volgorde} LIMIT 1`)).filter((id) => id !== undefined);
      // De nieuwste foto die terug is: in een back-up in het archief staan de grote bestanden er wel, maar zijn ze nu niet te lezen.
      const foto = (teruggehaald.prepare("SELECT id, path FROM photos WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC").all(eigenaar) as { id: number; path: string }[]).find((f) => fs.existsSync(path.join(dataDir, f.path)))?.id;
      const halfJaar = 180 * 864e5;
      for (const pad of ["/healthz", "/", "/api/me", "/api/mail/messages?folder=inbox", "/api/calendars", `/api/events?from=${Date.now() - halfJaar}&to=${Date.now() + halfJaar}`, "/api/photos", "/api/contacts", "/api/bestanden", "/api/taken", "/api/notities", "/api/kluis",
        ...mails.map((id) => `/api/mail/messages/${id}`), ...(foto ? [`/api/photos/${foto}/original`] : [])]) {
        const a = await app.inject({ url: pad, headers });
        if (a.statusCode !== 200) throw new Error(`${pad.split("?")[0]} geeft ${a.statusCode}`);
      }
      const opslag = await app.inject({ url: "/api/opslag?vers=1", headers });
      uit.delen = ((opslag.json() as { schijf?: { delen: { id: string; aantal: number }[] } }).schijf?.delen ?? []).map(({ id, aantal }) => ({ id, aantal }));
    } finally { await app.close(); }
    return { ok: true, stap: "klaar", ...uit };
  } catch (e) {
    return { ok: false, stap, fout: (e as Error).message.slice(0, 300), ...uit };
  }
}

/** Opstartscript van de tijdelijke server: net als bij een gewone server alleen tijdelijke links en een eenmalige sleutel. */
export function proefUserData(o: { image: string; opdrachtUrl: string; token: string; verslagUrl: string }) {
  return `#!/bin/bash
# Eigen Cloud: herstelproef op een tijdelijke server
set -euo pipefail
shutdown -P +90 # mislukt het weghalen, dan staat hij na anderhalf uur in elk geval uit
umask 077
exec >/var/log/proef.log 2>&1
# Komt er geen uitkomst, dan zegt dit verslag waar het misging.
klaar() { tail -c 20000 /var/log/proef.log > /tmp/verslag; curl -fsS --retry 5 -T /tmp/verslag '${o.verslagUrl}' || true; shutdown -P now; }
trap klaar EXIT
export DEBIAN_FRONTEND=noninteractive
apt-get update -y && apt-get install -y ca-certificates curl ufw
ufw default deny incoming; ufw --force enable
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh; systemctl restart docker
mkdir -p /opt/proef
cat > /opt/proef/proef.env <<'EOF'
PROEF_URL=${o.opdrachtUrl}
PROEF_TOKEN=${o.token}
EOF
docker pull ${o.image}
docker run --env-file /opt/proef/proef.env ${o.image} node dist/cluster/herstelproef.js
`;
}

async function main() {
  const token = process.env.PROEF_TOKEN!, eind = Date.now() + 15 * 60_000;
  let buf: Buffer | null = null;
  while (!(buf = await fetchUrl(process.env.PROEF_URL!).catch(() => null))) {
    if (Date.now() > eind) throw new Error("Geen opdracht gevonden");
    await new Promise((r) => setTimeout(r, 3000));
  }
  const o = openOpdracht(token, buf);
  const body = verpakUitkomst(token, await herstelproef(o, path.join(process.env.DATA_DIR ?? "./data", "herstelproef")));
  for (let i = 1; ; i++) {
    const r = await request(o.uitkomstUrl, { method: "PUT", body, headers: { "content-length": String(body.length) } }).catch(() => null);
    await r?.body.dump();
    if (r && r.statusCode < 300) return;
    if (i >= 10) throw new Error("De uitkomst kon niet worden verstuurd");
    await new Promise((res) => setTimeout(res, 5000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => process.exit(0), (e) => { console.error((e as Error).message); process.exit(1); });
}
