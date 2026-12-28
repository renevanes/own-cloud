import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";
import { schermen } from "../helpers/hoogte.js";
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("Beveiliging op de telefoon: één kort scherm met wat beter kan, wat er gebeurde, je toestellen en hoe je inlogt", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); const vragen: string[] = []; page.on("dialog", (d) => { vragen.push(d.message()); void d.accept(); });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.evaluate(() => { location.hash = "instellingen/veiligheid"; });
  const s = page.locator('.settings-sec[data-sec="veilig"]'), blok = (naam: string) => s.locator("details.fold", { has: page.locator(":scope > summary", { hasText: naam }) }).first();
  await expect(s).toContainText("Zet de tweede inlogstap aan");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await schermen(page)).toBeLessThan(1.1);
  await s.locator("summary", { hasText: "Wat er gebeurde" }).click(); await expect(s).toContainText("Ingelogd");
  // Alles van de drie schermen van eerst staat hier, en elk blok gaat open op zijn oude adres.
  for (const naam of ["Wat beter kan", "Wat goed staat", "Wat er gebeurde", "Toestellen", "Tweede inlogstap", "Passkeys", "Inloggen met je telefoon", "iPhone of iPad", "Andere apps"]) await expect(blok(naam)).toHaveCount(1);
  await page.evaluate(() => { location.hash = "instellingen/toestellen"; }); await expect(blok("Toestellen")).toHaveAttribute("open"); await expect(s).toContainText("Dit apparaat"); await expect(s.locator("details.fold[open]")).toHaveCount(1);
  await s.getByRole("button", { name: "Overal uitloggen, behalve hier" }).click();
  await expect(s.locator('[data-sec="toestellen"] [role=status]')).toHaveText("Alle andere toestellen zijn afgesloten.");
  expect(vragen.join()).toMatch(/passkeys en goedgekeurde telefoons vervallen[\s\S]*met je wachtwoord/);
  // Het punt bovenaan brengt je meteen bij de tweede inlogstap. Een fout staat bij het formulier waar je bezig bent.
  await blok("Wat beter kan").locator("summary").click(); await expect(blok("Toestellen")).not.toHaveAttribute("open");
  // Ook als de cloud traag antwoordt: wat je dan al typte, blijft staan.
  await page.context().route("**/api/security", async (r) => { await new Promise((k) => setTimeout(k, 700)); await r.continue().catch(() => {}); });
  const klaar = page.waitForResponse("**/api/security"); await s.locator(".act a").first().click(); await expect(page.locator("#mfaForm")).toBeVisible(); await page.locator("#mfaForm [name=password]").fill("fout"); await klaar; await page.waitForTimeout(150); await expect(page.locator("#mfaForm [name=password]")).toHaveValue("fout");
  await page.locator("#mfaForm [name=password]").fill("fout"); await page.locator("#mfaForm button").click(); await expect(page.locator("#mfaForm + [role=status]")).toContainText("wachtwoord");
  expect(errors).toEqual([]);
});

test("Veiligheidscheck zegt welk apparaat er nieuw inlogde, en Dat was ik haalt het weg", async ({ page, playwright }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const ander = await playwright.request.newContext({ baseURL: ADRES, userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0" });
  expect((await ander.post("/api/login", { data: { password: "browser-test-password" } })).ok()).toBe(true); await ander.dispose();
  await page.evaluate(() => { location.hash = "instellingen/veiligheid"; });
  const p = page.locator('[data-blok="veiligheid"] .checks > li', { hasText: "een nieuw" });
  await expect(p).toContainText("Firefox op Linux · adres");
  if (process.env.FOTO) await page.screenshot({ path: process.env.FOTO });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await p.getByRole("button", { name: "Dat was ik" }).click();
  await expect(p).toHaveCount(0); await expect(page.locator('[data-blok="veiligheid"] [role=status]')).toContainText("Genoteerd");
});

test("een app-wachtwoord maken en intrekken: Toestellen en Andere apps op hetzelfde scherm lopen mee", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await page.evaluate(() => { location.hash = "instellingen/veilig"; });
  const s = page.locator('.settings-sec[data-sec="veilig"]'), apps = page.locator("#andereApps"); await apps.locator("summary").first().click();
  await page.locator("#credentialForm [name=label]").fill("Thunderbird"); await page.locator("#credentialForm [name=password]").fill("browser-test-password"); await page.locator("#credentialForm button").click();
  await expect(page.locator("#credentialSecret")).toContainText("één keer getoond"); await expect(apps.locator(".fold-state")).toHaveText("1");
  // Bij Toestellen staat dat er een programma bij je gegevens komt, met de weg naar de lijst.
  await page.evaluate(() => { location.hash = "instellingen/toestellen"; }); await expect(s).toContainText("Er haalt ook een programma je gegevens op"); await s.getByRole("button", { name: "Bekijken of intrekken" }).click();
  await expect(apps).toHaveAttribute("open"); await apps.locator("[data-credential]").click(); await expect(apps.locator("[data-credential]")).toHaveCount(0); await expect(s).not.toContainText("Er haalt ook een programma");
});
