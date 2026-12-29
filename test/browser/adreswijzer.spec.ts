import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
// Je cloud draait ergens anders verder en je regelt je domein zelf: het overzicht in Beheer zegt wat je wijzigt, en je cloud kan het overnemen. Wat hij uitzoekt staat in test/adreswijzer.test.ts.
process.env.EIGEN_CONSOLE_LOCAL = "1"; kluisplek();
const { buildConsole } = await import("../../src/console/server.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

let beheer = "", app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => { app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" }); });
test.afterAll(() => app.close());
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/adres-${waar}.png`, fullPage: true }); expect(await page.evaluate(meet), waar).toEqual([]); };

test("het nieuwe adres bij je domein zetten, of dat je cloud laten doen", async ({ page }) => {
  await page.addInitScript(volgLaden); await page.goto(beheer);
  await page.evaluate(() => fetch("/api/setup/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ domain: "mijn.jansen.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" }) }).then((r) => r.text()));
  let adres: object | null = { namen: ["cloud.mijn.jansen.test", "mail.mijn.jansen.test"], moet: ["203.0.113.5"], weg: ["198.51.100.7", "2001:db8:1234:5678:9abc:def0:1234:5678"] }, gekozen: any = null;
  await page.route("**/api/state", async (r) => { const a = await r.fetch(); await r.fulfill({ json: { ...(await a.json()), done: true, step: "klaar" } }); });
  await page.route("**/api/status", (r) => r.fulfill({ json: { state: "awake", domain: "mijn.jansen.test", appUrl: "https://cloud.mijn.jansen.test", launch: null, manifest: null, adres,
    live: { leader: "n1", nodes: [{ id: "n1", kind: "data", status: "ready", city: "Helsinki", country: "FI", provider: "hetzner", ipv4: "203.0.113.5" }] } } }));
  await page.route("**/api/dns", (r) => { gekozen = r.request().postDataJSON(); return r.fulfill({ json: { ok: true, ns: ["ns1.desec.io", "ns2.desec.org"], delegated: false, alleen: true } }); });

  await page.goto(`${beheer}/#`); await page.reload(); const noot = page.locator("#adresNoot");
  await expect(noot).toContainText("Zet het nieuwe adres bij je domein"); await expect(noot).toContainText("cloud.mijn.jansen.test en mail.mijn.jansen.test"); await expect(noot.locator("code")).toHaveText(["203.0.113.5", "198.51.100.7", "2001:db8:1234:5678:9abc:def0:1234:5678"]);
  await expect(noot).toContainText("moet weg"); await past(page, "noot");
  adres = null; await expect(noot, "klopt het, dan verdwijnt het bericht vanzelf").toHaveCount(0, { timeout: 15_000 });

  adres = { namen: ["cloud.mijn.jansen.test", "mail.mijn.jansen.test"], moet: ["203.0.113.5"], weg: [] }; await page.reload(); await expect(noot).toBeVisible(); await expect(noot).not.toContainText("moet weg");
  await noot.getByRole("link", { name: "Laat je cloud dit zelf doen" }).click(); await expect(page.locator("h1")).toHaveText("Domein koppelen");
  const alleen = page.getByLabel("Alleen het adres bijhouden"); await expect(alleen, "je cloud begint niet ongevraagd aan je mail").toBeChecked();
  await page.getByLabel("Ik regel DNS zelf").check(); await expect(alleen).toBeHidden(); await page.locator("[name=mode][value=desec]").check(); await past(page, "domein");
  await page.getByLabel("API-token").fill("een-token"); await page.getByRole("button", { name: "Koppelen", exact: true }).click(); await expect.poll(() => gekozen).toMatchObject({ mode: "desec", token: "een-token", alleen: true });
  await expect(page.locator("#nsBox")).toContainText("mijn.jansen.test is een deel van jansen.test. Open de DNS van jansen.test, haal de regels voor mijn weg"); await expect(page.locator("#nsBox code")).toHaveText(["ns1.desec.io", "ns2.desec.org"]); await expect(page.locator("#nsBox"), "je mail mag niet stilvallen").toContainText("Eerst overzetten: staan er bij mijn.jansen.test nog andere regels, zoals voor mail?"); await past(page, "nameservers");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
