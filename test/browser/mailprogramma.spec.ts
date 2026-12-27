import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";

const foto = async (page: Page, naam: string) => { if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/${naam}.png` }); };
const past = (page: Page) => page.locator("#mailprogrammaDlg").evaluate((d) => d.scrollHeight <= d.clientHeight + 1);
/** Alsof de namen van dit domein naar de cloud wijzen (dat zoekt de server zelf uit: test/mailprogramma.test.ts). */
const vindt = (page: Page, stand: object) => page.route("**/api/mailprogramma", async (r) => { const a = await r.fetch(), d = await a.json(); for (const x of [...d.adressen, ...(d.domeinen ?? [])]) Object.assign(x, stand); return r.fulfill({ response: a, json: d }); });
test.use({ serviceWorkers: "block" }); // anders gaan de vragen buiten page.route om
test.beforeEach(async ({ page, request }) => {
  await request.post("/__test/reset");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("Outlook instellen: een eigen wachtwoord, korte stappen, en later weer intrekken", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => d.accept());
  await vindt(page, { outlook: "ja", thunderbird: "ja" });
  await page.goto("/#instellingen/mailkeuzes"); await page.locator("a.meer-row:visible", { hasText: "Mailprogramma's" }).click();
  const sec = page.locator('[data-sec="mailprogramma"].settings-sec'), dlg = page.locator("#mailprogrammaDlg");
  await expect(sec.locator(".start-tegel")).toHaveCount(5); await foto(page, "mp-scherm"); expect(await schermen(page)).toBeLessThan(1.3);

  await sec.locator('[data-programma="outlook"]').click(); await expect(dlg).toContainText("bij Microsoft bewaren"); await foto(page, "mp-outlook"); expect(await past(page)).toBe(true);
  await dlg.locator("[name=password]").fill("verkeerd"); await dlg.getByRole("button", { name: "Verder" }).click(); await expect(dlg.locator(".error")).toContainText("Controleer je wachtwoord");
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.getByRole("button", { name: "Verder" }).click();
  await expect(dlg).toContainText("De rest vindt het programma zelf."); await expect(dlg.locator("details[open]")).toHaveCount(0); await foto(page, "mp-stappen"); expect(await past(page)).toBe(true);
  await expect(dlg.locator("#mp-adres")).toHaveValue("owner@browser.test"); const geheim = await dlg.locator("#mp-wachtwoord").inputValue(); expect(geheim.length).toBeGreaterThan(15);
  await dlg.locator('[data-copy="mp-wachtwoord"]').click(); expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(geheim);
  await dlg.getByRole("button", { name: "Klaar" }).click(); await expect(dlg).toBeHidden();
  await expect.poll(() => page.locator("body").innerHTML()).not.toContain(geheim); // leegmaken gebeurt net na het sluiten

  await sec.getByText("Al ingesteld").click(); await expect(sec.locator("li", { hasText: "Outlook" }).filter({ hasText: "Verloopt" })).toBeVisible(); await foto(page, "mp-ingesteld");
  await sec.getByRole("button", { name: "Intrekken" }).click(); await expect(sec).toContainText("Nog geen programma.");
  expect(fouten).toEqual([]);
});

test("vindt een programma het niet zelf, dan staan de servers erbij; Thunderbird krijgt ook agenda en contacten", async ({ page }) => {
  await vindt(page, { outlook: "nee", thunderbird: "nee" });
  await page.goto("/#instellingen/mailprogramma"); const sec = page.locator('[data-sec="mailprogramma"].settings-sec'), dlg = page.locator("#mailprogrammaDlg");
  await sec.locator('[data-programma="thunderbird"]').click(); await expect(dlg.locator("[name=dav]")).toBeChecked();
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.getByRole("button", { name: "Verder" }).click();
  await expect(dlg.locator("details[open]")).toContainText("poort 993, SSL/TLS"); await foto(page, "mp-servers");
  await dlg.getByText("Ook je agenda en contacten").click(); await expect(dlg.locator("#mp-dav")).toHaveValue(/^https?:\/\/.+\/$/);
  const { credentials } = await page.evaluate(async () => (await fetch("/api/security")).json()); expect(JSON.parse(credentials[0].scopes)).toEqual(["mail", "caldav", "carddav"]);
  await page.goBack(); await expect(dlg).toBeHidden(); await expect(page).toHaveURL(/mailprogramma$/);
  // De eigenaar ziet hoe het per domein staat, waarom het niet lukt, en kan het uitzetten.
  await sec.getByText("Instellingen vanzelf vinden").click(); await expect(sec).toContainText("servers zelf invullen"); await foto(page, "mp-eigenaar");
  await sec.getByText("Waarom vindt een programma het niet?").click(); await expect(sec).toContainText("autodiscover.browser.test");
  await sec.locator("[name=aan]").uncheck(); await expect(sec.locator("[name=aan]")).not.toBeChecked(); await expect(sec).not.toContainText("servers zelf invullen");
  await page.reload(); await sec.getByText("Instellingen vanzelf vinden").click(); await expect(sec.locator("[name=aan]")).not.toBeChecked();
});

test("Apple Mail op een Mac: het profiel komt binnen, met de stappen erbij", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#mail"); await page.goto("/#instellingen/mailstart"); await page.locator('.settings-sec [data-doel="meer"]').click(); await page.locator('#mailstartDlg [data-doel="programma"]').click();
  await expect(page).toHaveURL(/mailprogramma$/); await expect(page.locator("#mailstartDlg")).toBeHidden(); const dlg = page.locator("#mailprogrammaDlg"); await foto(page, "mp-breed");
  await page.locator('[data-programma="mac"]').click(); await dlg.locator("[name=password]").fill("browser-test-password");
  const binnen = page.waitForEvent("download"); await dlg.getByRole("button", { name: "Bestand maken" }).click();
  expect((await binnen).suggestedFilename()).toBe("eigen-cloud.mobileconfig"); await expect(dlg).toContainText("Apparaatbeheer"); await foto(page, "mp-mac");
  const { credentials } = await page.evaluate(async () => (await fetch("/api/security")).json()); expect(credentials[0].label).toBe("Mac");
});
