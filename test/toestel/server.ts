/** De echte cloud (zoals test/browser/server.ts) voor de proef op een Android-toestel: zie telefoon.ts. DATA_DIR blijft staan, zodat hij kan herstarten. */
import fs from "node:fs";
import path from "node:path";
process.env.NODE_ENV = "test"; process.env.EIGEN_STIJLEN = "uit"; // alleen de stijlen die bij de cloud zitten, niets uit de echte winkel
process.env.MAIL_FROM = "rene@toestel.test"; process.env.MAIL_DOMAINS = "toestel.test"; process.env.HOSTNAME_FQDN = "cloud.toestel.test";
const { buildApp } = await import("../../src/server.js");
const { setPassword, passwordHashOf } = await import("../../src/auth.js");
const { storeRawMessage } = await import("../../src/mail/store.js");
const { nieuweMail } = await import("../../src/meldingen/mail.js");
if (!passwordHashOf(1)) setPassword(process.env.TOESTEL_WACHTWOORD!);
const app = await buildApp();
/** Er komt mail binnen, met hetzelfde seintje als bij de echte ontvangst (src/mail/inbound.ts). */
app.post<{ Body: { subject: string; date?: number } }>("/__test/mail", async (req) => {
  const { subject, date = Date.now() } = req.body;
  const id = await storeRawMessage(Buffer.from(`From: Piet Proef <piet@elders.test>\r\nTo: rene@toestel.test\r\nSubject: ${subject}\r\nMessage-ID: <${Date.now()}-${Math.random()}@elders.test>\r\nDate: ${new Date(date).toUTCString()}\r\n\r\nHallo\r\n`));
  if (id) nieuweMail([{ userId: 1, id }]);
  return { id };
});
/** Een back-up buiten de server, zoals een cloud met opslag die heeft: voor de kopie op de telefoon. Tot de cloud opnieuw start. */
app.post("/__test/opslag", async () => {
  const [{ db }, { keysFor }, { installReplication, removeReplicationTriggers }, { makeSnapshot }, { EncryptStream }, { FsStore }, { setClusterService }] = await Promise.all([import("../../src/db.js"), import("../../src/cluster/config.js"),
    import("../../src/cluster/changelog.js"), import("../../src/cluster/backup.js"), import("../../src/cluster/crypto.js"), import("../../src/cluster/stores.js"), import("../../src/cluster/routes.js")]);
  const masterKey = "5e".repeat(32), keys = keysFor({ masterKey }), data = process.env.DATA_DIR!, dir = path.join(data, "proefopslag"), store = new FsStore({ name: "proef", type: "fs", purpose: "backup", dir } as never);
  for (const rel of db.prepare("SELECT raw_path FROM messages WHERE raw_path IS NOT NULL").pluck().all() as string[]) await store.put(`blobs/${rel}`, fs.createReadStream(path.join(data, rel)).pipe(new EncryptStream(keys.blobs!)));
  installReplication(db); const s = await makeSnapshot(db, keys.db!); removeReplicationTriggers(db);
  await store.put(s.key, s.open()); void s.cleanup();
  setClusterService({ db, keys, dataDir: data, self: { id: "proef" }, stores: [store], storeProgress: new Map(), raft: { isLeader: () => true, status: () => ({ leaderId: "proef" }), peers: new Map() }, nodes: () => [], cfg: { stores: [store.config], dns: [] } } as never);
  return { masterKey };
});
/** Webtaken (src/webtaken): de nagebootste website staat op localhost, en een taak is meteen aan de beurt. */
(await import("../../src/webtaken/stappen.js")).open.test = true; (await import("../../src/inkoop/websites.js")).proef.localhost = true;
app.post<{ Body: { id: string } }>("/__test/website-beurt", async (req) => { const { db } = await import("../../src/db.js"); db.prepare("UPDATE inkoop_websites SET geprobeerd = NULL, gelukt = NULL WHERE id = ?").run(req.body.id); return { ok: true }; });
app.post<{ Body: { id: string } }>("/__test/webtaak-beurt", async (req) => { const { db } = await import("../../src/db.js"); db.prepare("UPDATE webtaken SET gewijzigd = 0, geprobeerd = NULL, gelukt = NULL WHERE id = ?").run(req.body.id); return { ok: true }; });
await app.listen({ port: Number(process.env.TOESTEL_POORT), host: "127.0.0.1" });
process.on("SIGTERM", () => process.exit(0));
