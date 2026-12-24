import { test, expect } from "@playwright/test";

test("bestanden ontvangen: een link maken, een bezoeker stuurt iets met en zonder script, en het staat in de map", async ({ page, browser, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.locator('[data-tab="bestanden"]').click(); await page.locator("#filesNew").click(); await page.locator(".files-dlg input").fill("Foto's feest"); await page.locator(".files-dlg button.primary").click();
  const dlg = page.locator(".files-dlg"), rij = page.locator("#fileList .file-row", { hasText: "Foto's feest" });
  await page.getByLabel("Meer voor Foto's feest").click(); await dlg.getByText("Delen", { exact: true }).click(); await dlg.getByText("Bestanden ontvangen").click();
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.getByText("Aanzetten").click();
  await expect(dlg.locator("[name=gb]")).toHaveValue("5"); expect(await dlg.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight)).toBe(true);
  if (process.env.PLAAT) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.PLAAT}/maken.png` }); }
  await dlg.getByText("Link maken").click(); const url = await dlg.locator("input[readonly]").inputValue(); expect(url).toMatch(/\/d\/ontvang\/[\w-]{43}$/); await dlg.locator("[data-close]").first().click();

  const tekst = (name: string, inhoud: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(inhoud) });
  const gast = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); gast.on("pageerror", (e) => errors.push(e.message)); gast.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await gast.goto(url); await expect(gast.locator("body")).toContainText("Het komt in de map Foto's feest");
  await gast.locator("[name=van]").fill("Tante Jo"); await gast.locator("[type=file]").setInputFiles([tekst("een.txt", "1"), tekst("twee.txt", "2")]); await gast.getByRole("button", { name: "Versturen" }).click();
  await expect(gast.locator("#klaar")).toContainText("alles is aangekomen"); await expect(gast.locator("#stand li")).toHaveCount(2); await expect(gast.locator("#stand")).toContainText("Aangekomen");
  expect(await gast.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.PLAAT) await gast.screenshot({ path: `${process.env.PLAAT}/sturen.png` });
  // Een bestand dat er niet meer bij past, wordt niet eerst helemaal verstuurd.
  await gast.locator("form").evaluate((f: HTMLFormElement) => { f.dataset.past = "2"; }); await gast.locator("[type=file]").setInputFiles(tekst("groot.txt", "veel te groot")); await gast.getByRole("button", { name: "Versturen" }).click();
  await expect(gast.locator("#stand")).toContainText("te groot"); await expect(gast.locator("#klaar")).toContainText("Niet alles");

  const kaal = await (await browser.newContext({ javaScriptEnabled: false, locale: "nl-NL" })).newPage(); await kaal.goto(url);
  await kaal.locator("[type=file]").setInputFiles(tekst("drie.txt", "3")); await kaal.getByRole("button", { name: "Versturen" }).click(); await expect(kaal.locator("h1")).toHaveText("Gelukt");

  await rij.click(); await expect(page.locator("#fileList")).toContainText("Tante Jo", { timeout: 15_000 }); await expect(page.locator("#fileList")).toContainText("drie.txt");
  await page.locator("#fileList .file-row", { hasText: "Tante Jo" }).click(); await expect(page.locator("#fileList .file-row")).toHaveCount(2);
  expect(errors).toEqual([]);
});
