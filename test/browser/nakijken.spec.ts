import crypto from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { fakeS3 } from "../helpers/fake-s3.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
import { nepBackup, UUR } from "../helpers/nep-backup.js";
// Je back-ups nakijken in Beheer, op telefoonformaat, bij een nagebootste opslag: eerst is alles goed, dan maakt iemand bestanden onbruikbaar en wijst Beheer het moment aan.
process.env.EIGEN_CONSOLE_LOCAL = "1"; kluisplek();
const { buildConsole } = await import("../../src/console/server.js"), { Vault } = await import("../../src/console/vault.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

const s3 = fakeS3(), ZIN = "vier losse woorden hier"; let beheer = "", app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => { app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" }); });
test.afterAll(async () => { await app.close(); await s3.close(); });
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/nakijken-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };

test("je back-ups nakijken: eerst goed, en is er iets mis dan weet je vanaf wanneer", async ({ page }) => {
  await page.addInitScript(volgLaden); await page.goto(beheer);
  const post = (pad: string, body: object) => page.evaluate(([w, b]) => fetch(w as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.text()), [pad, body] as const);
  await post("/api/setup/create", { domain: "kijk.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: ZIN }); await post("/api/lock", {});
  const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); const w = await nepBackup(s3, 60, { masterKey: v.config!.masterKey }); Object.assign(w.st, { name: "scaleway-nl-ams-backup" });
  v.config!.stores = [w.st, { ...w.st, name: "upcloud-europe-2-backup", country: "DE", alleenToevoegen: undefined }]; v.config!.console.done = true; v.save(); await post("/api/unlock", { passphrase: ZIN });

  // Beheer begint er op het overzicht zelf aan, en laat je met rust als alles goed is.
  await page.goto(`${beheer}/#`); await page.reload(); const h = page.locator("h1");
  await expect.poll(() => page.evaluate(() => fetch("/api/nakijken").then((r) => r.json()).then((r) => r.uitslag?.mis))).toBe(false); await expect(page.locator("#side")).toContainText("Nakijken"); await expect(page.locator("#side [role=alert]")).toHaveCount(0);
  await page.goto(`${beheer}/#nakijken`); await expect(h).toHaveText("Je back-ups zijn in orde"); await expect(page.locator(".items")).toContainText("Alle 60 bestanden staan er"); await expect(page.locator(".items")).toContainText("Je cloud kan hier zelf nog wissen"); await past(page, "goed");

  const begin = Date.now() - 5 * UUR; for (const [i, n] of w.namen.slice(0, 40).entries()) await w.zet(n, crypto.randomBytes(80), begin + i); for (const n of w.namen.slice(50)) await w.zet(n, null, begin + 60_000);
  await page.getByRole("button", { name: "Opnieuw nakijken" }).click(); await expect(h).toHaveText("Er klopt iets niet aan je back-ups"); await expect(page.locator(".items")).toContainText("kapot, sinds"); await expect(page.locator(".items")).toContainText("Er zijn zeker 10 bestanden gewist"); await expect(page.locator(".note")).toContainText("ga dan uit van een inbraak"); await past(page, "mis");
  await page.getByRole("button", { name: "Dit heb ik zelf gewist" }).click(); await expect(page.locator(".items")).not.toContainText("gewist"); await expect(page.locator(".items")).toContainText("kapot, sinds");
  await page.locator("#back").click(); await expect(page.locator("#side [role=alert]")).toContainText("Er klopt iets niet aan je back-ups"); await past(page, "overzicht");

  // Met dat moment al ingevuld verder, ergens anders.
  await page.route("**/api/verder", (r) => r.fulfill({ json: { toestand: "draait", gezien: Date.now(), opslag: [], aanbieders: [{ id: "hetzner", naam: "Hetzner", land: "DE", sleutel: true, was: false, velden: [], hulp: "", account: "" }] } }));
  await page.route("**/api/verder/plekken", (r) => r.fulfill({ json: { id: "hetzner", naam: "Hetzner", plekken: [{ id: "fsn1", plaats: "Falkenstein", land: "DE", maten: [{ size: "cx22", cpus: 2, ram: 4, monthly: 5.99 }] }] } }));
  await page.locator("#side [role=alert] a").click(); await page.getByRole("button", { name: "Verder van voor dat moment" }).click();
  await expect(page.locator(".lead")).toContainText("Zet je servers eerst uit"); await page.getByRole("button", { name: "Plekken en prijzen bekijken" }).click();
  const veld = await page.locator("[name=wanneer]").inputValue(), ms = await page.evaluate((x) => new Date(x).getTime(), veld); expect(ms).toBeLessThanOrEqual(begin); expect(ms).toBeGreaterThan(begin - 61_000); await past(page, "moment");

  // Geen verbinding: dat zegt niets over je back-ups.
  s3.st.ingetrokken.add("k"); await page.goto(`${beheer}/#nakijken`); await page.getByRole("button", { name: "Opnieuw nakijken" }).click(); await expect(h).toHaveText("Nakijken lukt nu niet"); await expect(page.locator("[role=alert]")).toContainText("Geen enkele opslag geeft nu antwoord"); await past(page, "fout");
});
