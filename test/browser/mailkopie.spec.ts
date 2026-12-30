import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page, request }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
const foto = async (page: import("@playwright/test").Page, naam: string) => { if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/${naam}.png` }); };

test("een postvak van KPN toevoegen, map en periode kiezen, en de mail verschijnt", async ({ page }) => {
  await page.goto("/#instellingen/mailkopie");
  const form = page.locator("#kopieAdd"); await expect(form).toBeVisible();
  await form.locator("[name=address]").fill("rene@kpnmail.nl"); await form.locator("[name=address]").blur();
  await expect(form.locator("[name=provider]")).toHaveValue("kpn");
  await form.locator("[name=password]").fill("fout"); await form.locator("button.primary").click();
  await expect(form.locator(".error")).toContainText("accepteert dit adres of wachtwoord niet");
  await form.locator("[name=password]").fill("postvak-wachtwoord"); await foto(page, "toevoegen"); await form.locator("button.primary").click();
  const box = page.locator("form[data-source]"); await expect(box).toBeVisible();
  await expect(box.locator("[name=periode]")).toHaveValue("30d"); await foto(page, "kiezen");
  await box.locator("[name=folder]").selectOption("INBOX"); await box.getByRole("button", { name: "Begin met kopiëren" }).click();
  await expect(box.locator("[data-status]")).toContainText("1 mail gekopieerd", { timeout: 15_000 }); await expect(box.locator("[data-status]")).toContainText("Bijgewerkt om"); await foto(page, "bezig");
  await page.goto("/#mail"); await expect(page.locator("#messages")).toContainText("Nieuwe inbox"); await expect(page.locator("#messages")).not.toContainText("Oude inbox");
  await page.goto("/#instellingen/mailkopie");
  await box.getByRole("button", { name: "Postvak weghalen" }).click(); await box.getByRole("button", { name: /Zeker weten/ }).click();
  await expect(page.locator('[data-sec="mailkopie"].settings-sec')).toContainText("De gekopieerde mail blijft staan"); await expect(box).toHaveCount(0);
});

test("Microsoft vraagt een app-ID en toont daarna de code; Gmail verwijst naar het eigen scherm", async ({ page }) => {
  await page.goto("/#instellingen/mailkopie");
  const form = page.locator("#kopieAdd");
  await form.locator("[name=address]").fill("rene@outlook.com"); await form.locator("[name=address]").blur();
  await expect(form.locator("[name=password]")).toHaveCount(0);
  await form.locator("[name=appId]").fill("11111111-2222-3333-4444-555555555555"); await foto(page, "microsoft-id"); await form.locator("button.primary").click();
  await expect(page.locator("#msCode")).toHaveValue("ABCD1234"); await foto(page, "microsoft-code");
  await page.locator("#msStop").click(); await expect(page.locator("#msCode")).toHaveCount(0);
  await form.locator("[name=provider]").selectOption("gmail"); await form.getByRole("link", { name: "Gmail koppelen" }).click();
  await expect(page.locator("#gmailForm")).toBeVisible();
  await page.locator("#gmailMode label", { hasText: "Naast Gmail" }).click(); await page.locator("#gmailForm summary", { hasText: "Wat kopiëren" }).click();
  await expect(page.locator("#gmailPeriode [name=periode]")).toHaveValue("30d"); await foto(page, "gmail");
});
