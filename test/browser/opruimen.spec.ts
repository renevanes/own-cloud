import { test, expect, type Page } from "@playwright/test";
import { pasToe } from "../../src/cluster/aanbiedereigen.js";
import { PROFIELEN } from "../../src/cluster/bewaarschema.js";
import { keysFor } from "../../src/cluster/config.js";
import { sealJson } from "../../src/cluster/crypto.js";
import { pad } from "../../src/cluster/keten.js";
import { makeStore } from "../../src/cluster/stores.js";
import { fakeS3 } from "../helpers/fake-s3.js";
import { fakeScaleway, SCW } from "../helpers/fake-scaleway.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
// Oude back-ups opruimen in Beheer, op telefoonformaat, bij een nagebootste aanbieder: eerst zie je wat er weg gaat en wat er blijft.
process.env.EIGEN_CONSOLE_LOCAL = "1"; kluisplek(); process.env.EIGEN_TEST_WACHT = "100";
const { buildConsole } = await import("../../src/console/server.js"), { Vault } = await import("../../src/console/vault.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

const s3 = fakeS3(), scw = fakeScaleway(), ZIN = "vier losse woorden hier", DAG = 864e5; let beheer = "", app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => {
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`; const endpoint = `http://127.0.0.1:${await s3.listening}`;
  pasToe(JSON.stringify({ zelf: [], aanpassing: { scaleway: { opslagBij: [{ id: "nl-ams", label: "Amsterdam", country: "NL", endpoint }] } } }));
  app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" });
});
test.afterAll(async () => { pasToe(null); await app.close(); await s3.close(); await scw.close(); });
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/opruimen-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };

test("back-ups opruimen: eerst zien, dan met je sterke sleutel weghalen", async ({ page }) => {
  await page.addInitScript(volgLaden); await page.goto(beheer);
  const post = (pad: string, body: object) => page.evaluate(([p, b]) => fetch(p as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.text()), [pad, body] as const);
  await post("/api/setup/create", { domain: "ruim.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: ZIN });
  await page.goto(`${beheer}/#opslag`); await page.reload(); await expect(page.getByRole("link", { name: "Opslag laten maken" })).toBeVisible(); await expect(page.getByRole("link", { name: "Back-ups opruimen" })).toHaveCount(0);
  await post("/api/sterk/opslag", { id: "scaleway", plek: "nl-ams", doel: "backup", velden: SCW, bewaren: false });
  await expect.poll(() => page.evaluate(() => fetch("/api/sterk").then((r) => r.json()).then((r) => !!r.bezig?.klaar))).toBe(true); await post("/api/sterk/gezien", {}); // andere proeven draaien in hetzelfde proces
  const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); const c = v.config!, winkel = makeStore(c.stores[0]), sleutel = keysFor(c).manifest!, NU = Date.now();
  for (let d = 0; d < 200; d++) { await winkel.put(`db/segments/${pad(d * 100 + 1)}-${pad(d * 100 + 100)}-1-1.seg`, Buffer.alloc(900)); await winkel.put(`db/snapshots/${pad((d + 1) * 100)}-1-${NU - (199 - d) * DAG}.snap`, Buffer.alloc(20_000)); }
  for (const vs of s3.buckets.get(c.stores[0].bucket!)!.objects.values()) for (const x of vs) x.lockedUntil = 0;
  const stand = (opruimen?: object) => winkel.put("manifest.enc", sealJson(sleutel, { cluster: c.cluster, state: "asleep", term: 1, lastSeq: 20_000, updated: NU, leader: "n", nodes: [], topology: [], opruimen }, "manifest"));

  await stand(); await page.reload(); await page.getByRole("link", { name: "Back-ups opruimen" }).click();
  await expect(page.locator("h1")).toHaveText("Back-ups opruimen"); await expect(page.locator(".items")).toContainText("Hier is nu niets om weg te halen. 200 back-ups blijven."); await expect(page.locator("section.center")).toContainText("Je cloud bewaart nu alle back-ups"); await past(page, "niets");
  await stand({ vanaf: 0, schemas: { [c.stores[0].name]: PROFIELEN.find((p) => p.id === "maanden")!.schema }, los: [] }); await page.getByRole("button", { name: "Opnieuw kijken" }).click();
  await expect(page.locator(".items")).toContainText(/\d+ back-ups kunnen weg, samen \d+ MB\. \d+ back-ups blijven\. De oudste is van/); await past(page, "kan");
  page.on("dialog", (d) => void d.accept());
  const vul = async (geheim: string) => { await page.locator("[name=accessKey]").fill(SCW.accessKey); await page.locator("[name=secretKey]").fill(geheim); await page.getByRole("button", { name: "Voorgoed weghalen" }).click(); };
  await vul(SCW.secretKey.replace("1", "2")); await expect(page.locator("h1")).toHaveText("Niet alles is opgeruimd"); await expect(page.locator("[role=alert]")).toContainText("accepteert deze sleutel niet"); await past(page, "fout");
  await page.getByRole("button", { name: "Opnieuw kijken" }).click(); await vul(SCW.secretKey);
  await expect(page.locator("h1")).toHaveText("Je back-ups zijn opgeruimd", { timeout: 20_000 }); await expect(page.locator(".items")).toContainText(/\d+ back-ups zijn weg/); await past(page, "klaar");
  await page.locator("#back").click(); await page.getByRole("link", { name: "Back-ups opruimen" }).click(); await expect(page.locator(".items")).toContainText("Hier is nu niets om weg te halen");
});
