/**
 * De klantreis met een draaiende cloud op deze computer (nagebootste aanbieder en betalingen): naar een groter en weer een kleiner pakket,
 * opgeschort en weer aan, en na het opzeggen alles meenemen. Wat er per maand gebeurt staat in klantreis.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { suspendOrder } from "../src/broker/ops.js";
import { klantConsole, killAll, mollie, ZIN } from "./helpers/klantreis.js";
import { twoDiensten } from "./helpers/two-diensten.js";

const KLANT = "klant@elders.test", WACHTWOORD = "mijn-cloud-wachtwoord";

test("een draaiende cloud verandert mee met het abonnement", { timeout: 600_000 }, async (t) => {
  Object.assign(process.env, { CLUSTER_FAST: "1" });
  const w = await twoDiensten(), { A } = w, m = mollie(w), c = await klantConsole();
  t.after(async () => { killAll(c.map); await c.stop(); await w.close(); });
  type Server = { kind: string; status: string };
  const servers = async () => {
    const s = await c.ok("GET", "/api/status"), n = ((s.live?.nodes ?? []) as Server[]).filter((x) => ["provisioning", "syncing", "ready"].includes(x.status));
    return { appUrl: s.appUrl as string, klaar: n.every((x) => x.status === "ready"), data: n.filter((x) => x.kind === "data").length, witness: n.filter((x) => x.kind === "witness").length };
  };
  const totServers = (data: number) => w.until(`${data} servers met gegevens`, async () => { const s = await servers(); return s.klaar && s.data === data && s.witness === 1 && s; }, 200_000);
  const bij = async (pad: string, body?: object) => {
    const { appUrl } = await servers(), kop = { "content-type": "application/json" };
    const { token } = (await (await fetch(`${appUrl}/api/login`, { method: "POST", headers: kop, body: JSON.stringify({ password: WACHTWOORD }) })).json()) as { token: string };
    return fetch(appUrl + pad, { headers: { ...kop, authorization: `Bearer ${token}` }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  };
  const afspraken = async () => ((await (await bij(`/api/events?from=${Date.UTC(2027, 0, 1)}&to=${Date.UTC(2027, 1, 1)}`)).json()) as { title: string }[]).map((e) => e.title);
  let id = "";

  await t.test("bestellen, betalen en starten", async () => {
    // Dezelfde volgorde als op het scherm (web-console/klant.js): inloggen, adres, pakket, betalen, en dan pas de herstelsleutel.
    await c.ok("POST", "/api/setup/klant", { url: A.PUBLIC, passphrase: ZIN });
    await c.ok("POST", "/api/dienst/login", { email: KLANT });
    await c.ok("POST", "/api/dienst/verify", { code: await w.code(A, KLANT) });
    await c.ok("POST", "/api/setup/cloud", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: WACHTWOORD, bij: "aanbieder" });
    id = (await c.ok("POST", "/api/dienst/order", { bundle: "compleet", mode: "own", acceptTerms: true })).orderId;
    await m.rondAf(id);
    const { groups } = await c.ok("GET", "/api/key");
    await c.ok("POST", "/api/key/confirm", { g3: groups[2], g7: groups[6] });
    await w.until("alles staat klaar", async () => (await c.ok("GET", "/api/dienst/status")).status === "ready");
    await c.ok("POST", "/api/dienst/apply");
    await c.ok("POST", "/api/launch");
    await totServers(2);
    const r = await bij("/api/events", { title: "Tandarts", start: Date.UTC(2027, 0, 5, 9), end: Date.UTC(2027, 0, 5, 10) });
    assert.equal(r.status, 200, await r.text());
  });

  await t.test("een groter pakket: er komt een server bij; een kleiner pakket: hij gaat weer weg", async () => {
    await c.ok("POST", "/api/dienst/bundle", { bundle: "ruim" });
    await totServers(3);
    await c.ok("POST", "/api/dienst/bundle", { bundle: "compleet" });
    await w.until("de server te veel is weg", async () => { await c.ok("GET", "/api/dienst/billing"); const s = await servers(); return s.klaar && s.data === 2 && s.witness === 1; }, 200_000).catch(async (e) => {
      // Ging op 1-1-2027 een keer mis, en toen was niet te zien waarop het wachtte.
      const { live } = await c.ok("GET", "/api/status"); throw new Error(`${(e as Error).message} ${JSON.stringify({ open: (await c.kluis()).console.dienst!.serversAanpassen, servers: live?.nodes, taken: live?.jobs })}`);
    });
    // Ook bij de aanbieder: een server die blijft draaien kost geld zonder dat iemand het ziet.
    await w.until("ook bij de aanbieder draaien er nog drie", async () => Object.keys(JSON.parse(fs.readFileSync(path.join(c.map, `servers-${id}`, "servers.json"), "utf8"))).length === 3, 60_000);
    assert.equal((await c.kluis()).console.dienst!.serversAanpassen, undefined, "klaar: niet bij elke keer kijken opnieuw");
    assert.deepEqual(await afspraken(), ["Tandarts"]);
  });

  await t.test("opgeschort en betaald: de draaiende cloud krijgt zijn nieuwe toegang", async () => {
    const oud = (await c.kluis()).console.mailRelay;
    const [sub] = m.lopend(); sub.nextPaymentDate = new Date().toISOString().slice(0, 10);
    await m.incasso("failed");
    await suspendOrder(A.broker.ctx, id);
    await c.ok("POST", "/api/dienst/settle"); await m.rondAf(id);
    const b = await w.until("weer aan", async () => { const x = await c.ok("GET", "/api/dienst/billing"); return x.status === "ready" && x; });
    await w.until("de cloud heeft hem", async () => { await c.ok("GET", "/api/dienst/billing"); return (await c.kluis()).console.dienst!.toegang === b.toegang; }, 60_000);
    assert.ok(oud);
    assert.notEqual((await c.kluis()).console.mailRelay, oud, "met een nieuwe sleutel, ook voor het versturen van mail");
    assert.deepEqual(await afspraken(), ["Tandarts"]);
  });

  await t.test("opgezegd: de cloud draait nog en je neemt alles mee", async () => {
    await c.ok("POST", "/api/dienst/cancel");
    const b = await c.ok("GET", "/api/dienst/billing");
    assert.deepEqual([b.status, b.canResume], ["cancelled", true]);
    const zip = await bij("/api/export/download");
    assert.equal(zip.status, 200);
    const inhoud = Buffer.from(await zip.arrayBuffer());
    assert.equal(inhoud.subarray(0, 2).toString(), "PK");
    assert.ok(inhoud.length > 300, "er zit iets in");
  });
});
