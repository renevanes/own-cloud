/**
 * Valt de hoofdserver uit terwijl er veel binnenkomt, dan mag er geen mail overblijven waarvan het bestand nergens meer staat. Zo raakten op
 * 26-12-2026 54 bestanden kwijt: de lijst met mail was al bij de reserve, het bestand nog niet, en in de opslag stond het ook nog niet.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";
import { fakePostvak } from "./helpers/fake-postvak.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { BLOB_COLUMNS } from "../src/cluster/changelog.js";
import { staatHier } from "../src/ingepakt.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bestandsverlies-")), PW = "slakkenhuis-geheim", AANTAL = 150;
const metBijlage = (i: number) => `Message-ID: <veel${i}@elders.test>\r\nFrom: Piet <piet@voorbeeld.nl>\r\nTo: rene@kpnmail.nl\r\nSubject: Bericht ${i}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=g\r\n\r\n--g\r\nContent-Type: text/plain\r\n\r\nBericht ${i}\r\n--g\r\nContent-Type: application/pdf; name="b${i}.pdf"\r\nContent-Disposition: attachment; filename="b${i}.pdf"\r\n\r\nbijlage ${i}\r\n--g--\r\n`;

/** Elk bestand waar de database van deze server naar verwijst. */
const genoemd = (map: string) => readDb(map, (db) => Object.entries(BLOB_COLUMNS).flatMap(([tabel, kolommen]) => kolommen.flatMap((k) => db.prepare(`SELECT DISTINCT ${k} FROM ${tabel} WHERE ${k} IS NOT NULL`).pluck().all() as string[]))) ?? [];
const mails = (map: string) => readDb(map, (db) => db.prepare("SELECT COUNT(*) FROM messages").pluck().get() as number) ?? 0;

test("de hoofdserver valt voorgoed weg terwijl er veel nieuwe mail binnenkomt: elke mail is er nog, met zijn bestanden", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  const s3 = fakeS3(), poort = await s3.listening, postvak = await fakePostvak("rene@kpnmail.nl", { password: "geheim wachtwoord" });
  for (const b of ["werk", "back-up"]) await fetch(`http://127.0.0.1:${poort}/${b}`, { method: "PUT" });
  process.env.EIGEN_SCHIJF_PROEF = "1"; process.env.MAILKOPIE_TEST_IMAP = postvak.address;
  const opslag = (name: string, purpose: "replica" | "backup", bucket: string) => ({ name, type: "s3" as const, purpose, endpoint: `http://127.0.0.1:${poort}`, bucket, region: "x", accessKey: "a", secretKey: "b" });
  const h = await startFirstNode(path.join(tmp, "cluster"), { autoReplaceAfterMin: 1440 }, [opslag("werk", "replica", "werk"), opslag("back-up", "backup", "back-up")]);
  t.after(async () => { killAll(h); await s3.close(); await postvak.close(); if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); });

  type Rij = { id: string; kind: string; api_url: string };
  const eerste = path.join(h.first.dir, "data"), rijen = () => readDb(eerste, (db) => db.prepare("SELECT id, kind, api_url FROM nodes WHERE status = 'ready'").all() as Rij[]) ?? [];
  await waitFor("3 servers klaar", () => rijen().length === 3, 120_000, 500);
  await zetWachtwoord(h, PW);
  const url = `http://127.0.0.1:${h.first.http}`, token = await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r.json.token as string; });
  const leider = await waitFor("leider", async () => (await api(url, "/api/cluster/local", { token })).json?.leaderId as string);
  const nu = rijen().find((r) => r.id === leider)!, reserve = rijen().find((r) => r.kind === "data" && r.id !== leider)!, map = nodeDirs(h)[reserve.id];

  const bron = (await api(nu.api_url, "/api/mail-kopie", { method: "POST", token, body: { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim wachtwoord" } })).json;
  assert.ok(bron?.added, JSON.stringify(bron));
  await api(nu.api_url, `/api/mail-kopie/${bron.added}`, { method: "PATCH", token, body: { on: true, days: 0 } });
  await waitFor("het postvak is overgenomen", async () => { await api(nu.api_url, `/api/mail-kopie/${bron.added}/nu?wait=1`, { method: "POST", token, body: {} }); return mails(map) >= 4; }, 60_000, 500);

  // Zoals die dag: de schijf van de reserve is bijna vol, dus hij haalt geen bestanden op. En de opslag is traag.
  // Oude mail wacht dan (krapste.ts), nieuwe mail nooit. Daarom komt hier een stapel nieuwe binnen.
  fs.writeFileSync(path.join(map, "schijf-proef.json"), JSON.stringify({ totaal: 50e9, vrij: 0.4e9 }));
  s3.st.bestandMs = 700;
  for (let i = 0; i < AANTAL; i++) postvak.imap.appendMessage("INBOX", [], new Date(), metBijlage(i));
  await api(nu.api_url, `/api/mail-kopie/${bron.added}/nu`, { method: "POST", token, body: {} });
  await waitFor("een deel is bij de reserve", () => mails(map) >= 20, 60_000, 50);

  // De hoofdserver gaat stuk en komt nooit meer terug.
  process.kill(-pidOf(h, leider)!, "SIGKILL");
  fs.renameSync(nodeDirs(h)[leider], `${nodeDirs(h)[leider]}-stuk`);
  const bij = mails(map);
  assert.ok(bij < AANTAL, "de proef moet middenin het binnenhalen vallen");
  fs.rmSync(path.join(map, "schijf-proef.json")); s3.st.bestandMs = 0;

  await waitFor("de reserve leidt", async () => (await api(reserve.api_url, "/api/cluster/local", { token })).json?.role === "leader", 60_000);
  await waitFor("alles is binnen", async () => {
    await api(reserve.api_url, "/api/achtergrond/mailkopie", { method: "POST", token, body: { doe: "nu" } }); // na een uitval wacht zwaar werk eerst vijf minuten
    return mails(map) >= AANTAL + 4;
  }, 90_000, 1000);
  // Wat de reserve nog moet ophalen telt niet als kwijt, zolang het in een opslag staat.
  const inOpslag = (await Promise.all(["werk", "back-up"].map(async (b) => [...(await (await fetch(`http://127.0.0.1:${poort}/${b}?list-type=2&prefix=blobs/`)).text()).matchAll(/<Key>blobs\/([^<]+)/g)].map((x) => x[1])))).flat();
  const kwijt = [...new Set(genoemd(map))].filter((rel) => !staatHier(path.join(map, rel)) && !inOpslag.includes(rel));
  console.log(`${bij} mails waren bij de reserve toen de hoofdserver wegviel`);
  assert.deepEqual(kwijt, [], "deze bestanden staan nergens meer");
  assert.equal(readDb(map, (db) => db.prepare("SELECT COUNT(DISTINCT message_id) FROM attachments").pluck().get()), AANTAL, "elke mail heeft zijn bijlage nog");
});
