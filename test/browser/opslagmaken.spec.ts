import { test, expect, type Page } from "@playwright/test";
import { pasToe } from "../../src/cluster/aanbiedereigen.js";
import { fakeS3 } from "../helpers/fake-s3.js";
import { fakeScaleway, SCW } from "../helpers/fake-scaleway.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
// Beheer maakt zelf opslag met een sterke sleutel, op telefoonformaat, bij een nagebootste aanbieder. De tweede keer staat de sleutel al in de kluis.
process.env.EIGEN_CONSOLE_LOCAL = "1"; kluisplek(); process.env.EIGEN_TEST_WACHT = "300";
const { buildConsole } = await import("../../src/console/server.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

const s3 = fakeS3(), scw = fakeScaleway(); let beheer = "", app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => {
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`; const endpoint = `http://127.0.0.1:${await s3.listening}`;
  pasToe(JSON.stringify({ zelf: [], aanpassing: { scaleway: { opslagBij: [{ id: "nl-ams", label: "Amsterdam", country: "NL", endpoint }, { id: "fr-par", label: "Parijs", country: "FR", endpoint }] } } }));
  app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" });
});
test.afterAll(async () => { pasToe(null); await app.close(); await s3.close(); await scw.close(); });
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/opslagmaken-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };

test("opslag laten maken: eerst met een sterke sleutel, daarna met die uit de kluis", async ({ page }) => {
  await page.addInitScript(volgLaden); await page.goto(beheer);
  await page.evaluate(() => fetch("/api/setup/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ domain: "opslag.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" }) }).then((r) => r.text()));
  await page.goto(`${beheer}/#opslag`); await page.reload(); await page.getByRole("link", { name: "Opslag laten maken" }).click();
  await expect(page.locator("h1")).toHaveText("Opslag laten maken"); await expect(page.getByLabel("Aanbieder")).toHaveValue("scaleway"); await expect(page.locator("[name=accessKey]")).toBeVisible();
  await page.getByText("Zo maak je de sterke sleutel").click(); await expect(page.locator("ol.guide")).toBeVisible(); await expect(page.locator("ol.guide")).toContainText("hoe lang hij mag werken"); await past(page, "begin");
  const vul = async (geheim: string) => { await page.locator("[name=accessKey]").fill(SCW.accessKey); await page.locator("[name=secretKey]").fill(geheim); await page.getByRole("button", { name: "Opslag maken" }).click(); };
  await page.getByLabel("Locatie").selectOption("nl-ams"); await vul(SCW.secretKey.replace("1", "2"));
  await expect(page.locator("h1")).toHaveText("De opslag maken lukte niet"); await expect(page.locator("[role=alert]")).toContainText("accepteert deze sleutel niet"); await past(page, "fout");
  await page.getByRole("button", { name: "Opnieuw proberen" }).click(); await vul(SCW.secretKey);
  await expect(page.locator("h1")).toHaveText("De opslag is klaar"); await past(page, "klaar"); await page.getByRole("button", { name: "Klaar" }).click();
  await expect(page.locator(".items")).toContainText("scaleway-nl-ams-backup"); expect((await page.locator(".items b").first().boundingBox())!.height, "de naam past naast de knoppen").toBeLessThan(60); await past(page, "lijst");
  await page.getByRole("link", { name: "Opslag laten maken" }).click(); await expect(page.locator("#f")).toContainText("Beheer gebruikt je sleutel van"); await past(page, "tweede");
  await page.getByLabel("Locatie").selectOption("fr-par"); await page.getByLabel("Werkkopie").check(); await page.getByRole("button", { name: "Opslag maken" }).click(); await expect(page.locator("h1")).toHaveText("De opslag is klaar");
  await page.getByRole("button", { name: "Klaar" }).click(); await expect(page.locator(".items li")).toHaveCount(2);
});
