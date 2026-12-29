import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord, type Harness } from "../helpers/cluster.js";
// Een draaiende cloud in Beheer zetten: in de cloud een code maken, in Beheer overtypen, en daarna meteen een herstelblad. Met een echte cloud met opslag en de
// echte beheerconsole. Daarna een tweede toestel: dat hoort dat er al een blad is.
const base = fs.mkdtempSync(path.join(os.tmpdir(), "naarapp-browser-")), KLUIS = path.join(kluisplek(), "kluis.json"), PW = "mijn-cloud-wachtwoord-1";
process.env.EIGEN_CONSOLE_LOCAL = "1";
const { buildConsole } = await import("../../src/console/server.js"), { bijgewerkt } = await import("../../src/console/herstelkopie.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

let beheer = "", cloud = "", h: Harness, app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => {
  app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" });
  h = await startFirstNode(base, { minDataNodes: 1, witnesses: 0, autoHeal: false }); cloud = `http://127.0.0.1:${h.first.http}`;
  await waitFor("de cloud draait", async () => (await api(cloud, "/healthz")).status === 200); await zetWachtwoord(h, PW);
});
test.afterAll(async () => { await app.close(); killAll(h); fs.rmSync(base, { recursive: true, force: true }); });

const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/naarapp-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };
/** In de cloud: je wachtwoord, en dan staat de code er. */
async function code(page: Page) {
  await page.goto(`${cloud}/#instellingen/naarapp`);
  const wachtwoord = page.locator("form input[name=password]:visible");
  await expect(page.locator("#loginForm:visible, #app:visible").first()).toBeVisible(); // eerst weten of je al bent ingelogd
  if (await page.locator("#loginForm").isVisible()) { await page.locator("#password").fill(PW); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#loginForm")).toBeHidden(); await page.goto(`${cloud}/#instellingen/naarapp`); }
  await expect(page.getByRole("button", { name: "Maak een code" })).toBeVisible(); await past(page, "cloud");
  await wachtwoord.fill("niet-goed"); await page.getByRole("button", { name: "Maak een code" }).click(); await expect(page.locator(".error:visible")).not.toBeEmpty();
  await wachtwoord.fill(PW); await page.getByRole("button", { name: "Maak een code" }).click();
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/); await past(page, "cloud-code");
  return { adres: await page.getByLabel("Adres", { exact: true }).inputValue(), code: await page.getByLabel("Code", { exact: true }).inputValue() };
}

test("je draaiende cloud komt met een code in Beheer, en een tweede toestel hoort dat er al een blad is", async ({ page }) => {
  test.setTimeout(90_000); await page.addInitScript(volgLaden);
  const een = await code(page);
  await page.goto(beheer); await page.getByRole("button", { name: /Ik heb al een Eigen Cloud/ }).click(); await page.getByRole("button", { name: "Mijn cloud draait nog" }).click();
  await expect(page.locator("h1")).toHaveText("Je cloud in Beheer"); await past(page, "beheer");
  const invullen = async (x: { adres: string; code: string }) => { await page.getByLabel("Adres van je cloud").fill(`http://${x.adres}`); await page.getByLabel("Code", { exact: true }).fill(x.code); for (const n of ["pass", "pass2"]) await page.locator(`[name=${n}]`).fill("vier losse woorden hier"); };
  await invullen({ ...een, code: "AAAAA-AAAAA" }); await page.getByRole("button", { name: "Zet mijn cloud in Beheer" }).click(); await expect(page.locator("#f .msg")).toContainText("klopt niet of is verlopen"); await past(page, "beheer-fout");
  await invullen(een); await page.getByRole("button", { name: "Zet mijn cloud in Beheer" }).click();
  await expect(page.locator(".key > div")).toHaveCount(8); await past(page, "beheer-sleutel");
  const groepen = (await page.locator(".key > div").allInnerTexts()).map((t) => t.slice(0, 8));
  expect(groepen.join("")).toMatch(/^[0-9a-f]{64}$/);
  // Het blad bevestigen: vanaf dan staat de kluis op slot in elke opslag.
  const doe = (pad: string, body?: object) => page.evaluate(([p, b]) => fetch(p as string, b ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}).then((r) => r.json()), [pad, body] as const);
  const k = await doe("/api/key"); await doe("/api/key/confirm", { group: k.ask, value: groepen[k.ask - 1] }); await bijgewerkt();
  await page.goto(beheer); await page.reload(); await expect(page.locator("body")).toContainText(/Servers|Overzicht/); await past(page, "beheer-overzicht");
  // Een tweede toestel, met een nieuwe code.
  const twee = await code(page); fs.rmSync(KLUIS, { force: true }); await app.close(); app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" });
  await page.goto(`${beheer}/#ophalen`); await expect(page.locator("h1")).toHaveText("Je cloud in Beheer"); await invullen(twee); await page.getByRole("button", { name: "Zet mijn cloud in Beheer" }).click();
  await expect(page.locator("#blad")).toContainText("Je hebt al een herstelblad"); await past(page, "beheer-tweede");
  await page.getByRole("button", { name: "Ik heb het blad nog" }).click(); await expect(page.locator("h1")).toHaveText("Je cloud terughalen");
});
