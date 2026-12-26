import { test, expect, type Page } from "@playwright/test";
test.use({ serviceWorkers: "block" });
const STAND = { cluster: true, links: true, thuis: false, opslag: 2, quantum: { app: true, opslag: false }, servers: [{ soort: "hoofd", stad: "Amsterdam", naam: "Scaleway", schijf: "nee" }, { soort: "reserve", stad: "Frankfurt", naam: "UpCloud", schijf: "ja" }] };
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };

test("versleuteling: wie de sleutel heeft, en eerlijk over wat niet op slot zit", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await page.route("**/api/versleuteling", (r) => r.fulfill({ json: STAND }));
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/versleuteling"); const root = page.locator('.settings-sec[data-sec="versleuteling"]'), dlg = page.locator("dialog[open]");
  await expect(root.locator(".vs-kort")).toContainText("Alleen de Kluis"); expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThan(1.3); await shot(page, "slot");
  const open = (kop: string) => root.locator("summary", { hasText: kop }).click(), regel = (naam: string) => root.getByRole("button", { name: naam });
  await open("Je gegevens"); await expect(regel("Kluis Gaat open")).toContainText("Alleen jij"); await expect(regel("Mail, agenda")).toContainText("Je cloud kan erbij"); await shot(page, "slot-gegevens");
  await regel("Mail, agenda").click(); await expect(dlg).toContainText("Ook wie de server zelf in handen heeft"); await shot(page, "slot-venster"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await open("Je servers en back-ups"); await expect(regel("Hoofdserver · Amsterdam, Scaleway")).toContainText("Niet op slot"); await expect(regel("Reserve · Frankfurt, UpCloud")).toContainText("Op slot"); await expect(regel("Je kopie thuis")).toHaveCount(0); await shot(page, "slot-servers");
  // De testserver draait op http: dat staat er dan ook.
  await open("Onderweg"); await expect(regel("Tussen jou en je cloud")).toContainText("Niet op slot"); await expect(regel("Mail naar en van anderen")).toContainText("Niet altijd"); await shot(page, "slot-onderweg");
  await open("Bestand tegen quantumcomputers?"); await expect(regel("Tussen jou en je cloud Gemeten: deze verbinding kan het")).toContainText("Ja"); await expect(regel("Van je cloud naar de back-up")).toContainText("Nog niet"); await shot(page, "slot-quantum");
  await open("Wachtwoorden en sleutels"); await expect(regel("Wachtwoorden van andere postvakken")).toContainText("Niet op slot"); await regel("Je wachtwoord").click(); await dlg.getByRole("link", { name: "Beveiliging" }).click(); await expect(page).toHaveURL(/#instellingen\/beveiliging$/); await expect(dlg).toHaveCount(0);
  expect(errors).toEqual([]);
});
