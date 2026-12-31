/** Een echte cloud op zijn eigen https-adres, met een back-up buiten de server: twee ervan doen mee in kastje.ts. De voordeur is Node zelf, in plaats van Caddy. */
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";

const { HUIS, WIE, IP, WACHTWOORD } = process.env as Record<string, string>, W = path.join(HUIS, WIE), MASTER = crypto.randomBytes(32).toString("hex");
fs.mkdirSync(W, { recursive: true });
Object.assign(process.env, { NODE_ENV: "test", EIGEN_STIJLEN: "uit", DATA_DIR: path.join(W, "data"), MAIL_DOMAINS: "proef.test", MAIL_FROM: `rene@${WIE}.proef.test`, HOSTNAME_FQDN: `${WIE}.proef.test`, SMTP_PORT: "0", SESSION_SECRET: crypto.randomBytes(32).toString("hex") });
const { buildApp } = await import("../../src/server.js"), { setPassword } = await import("../../src/auth.js"), { db } = await import("../../src/db.js"), { setClusterService } = await import("../../src/cluster/routes.js");
const { keysFor } = await import("../../src/cluster/config.js"), { FsStore } = await import("../../src/cluster/stores.js"), { makeSnapshot } = await import("../../src/cluster/backup.js"), { encryptBuffer } = await import("../../src/cluster/crypto.js");
const { installReplication, setLease, setTerm } = await import("../../src/cluster/changelog.js");

const keys = keysFor({ masterKey: MASTER }), store = new FsStore({ name: "s", type: "fs", purpose: "backup", dir: path.join(W, "opslag") } as never);
installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 864e6);
const app = await buildApp(); setPassword(WACHTWOORD);
setClusterService({ db, keys, dataDir: process.env.DATA_DIR, self: { id: "n-1" }, stores: [store], storeProgress: new Map(), event() {}, raft: { telefoonsEr: () => new Set(), isLeader: () => true, status: () => ({ leaderId: "n-1" }), peers: new Map() }, nodes: () => [], policy: () => ({ drillEveryDays: 7, retentionDays: 30 }), recoveryInfo: () => ({}), blobQueueLength: () => 0, getSetting: () => undefined, cfg: { stores: [store.config], dns: [], providers: {} } } as never);
for (let i = 0; i < 40; i++) await store.put(`blobs/files/bestand-${i}`, await encryptBuffer(keys.blobs!, crypto.randomBytes(100_000)));
const snap = await makeSnapshot(db, keys.db!, W); await store.put(snap.key, fs.readFileSync(snap.file)); await store.put("manifest.enc", Buffer.from("manifest"));

/** Tien minuten wachten duurt te lang: elke code die de cloud hierna uitgeeft is meteen te oud. De cloud zelf merkt daar niets van. */
app.post<{ Body: { aan: boolean } }>("/__test/verlopen", async (q) => { db.exec("DROP TRIGGER IF EXISTS proef_verlopen"); if (q.body.aan) db.exec("CREATE TRIGGER proef_verlopen AFTER INSERT ON kastje_codes BEGIN UPDATE kastje_codes SET tot = 1 WHERE hash = NEW.hash; END"); return { ok: true }; });
app.get("/__test/codes", async () => db.prepare("SELECT vinger, tot, geheim IS NOT NULL AS gebruikt FROM kastje_codes").all());
await app.ready();
const deur = https.createServer({ key: fs.readFileSync(path.join(HUIS, `${WIE}.key`)), cert: fs.readFileSync(path.join(HUIS, `${WIE}.crt`)) }, (q, s) => { console.log(q.method, q.url?.split("?")[0], q.socket.remoteAddress); app.server.emit("request", q, s); });
deur.on("upgrade", (...a) => { app.server.emit("upgrade", ...a); });
deur.on("tlsClientError", (e, s) => console.log("tls:", s.remoteAddress, e.message));
deur.listen(443, IP);
process.on("SIGTERM", () => process.exit(0));
