import { test, expect } from "@playwright/test";

test("videogesprek: eerst een dienst kiezen, dan staat de link bij de afspraak en kun je meedoen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  const stuur = (url: string, body: object) => page.evaluate(async ([u, b]) => { const r = await fetch(u as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); }, [url, body] as const);
  await stuur("/api/login", { password: "browser-test-password" }); await page.goto("/#agenda"); await page.reload();
  const balk = page.locator("#videoBalk"), plaats = page.locator("#eventForm [name=location]");
  await page.locator("#newEvent").click(); await balk.locator("[data-maak]").click(); await balk.locator('a[href="#instellingen/koppelingen"]').click();
  await expect(page.locator("#eventDlg")).toBeHidden(); await expect(page.locator('.settings-sec[data-sec="koppelingen"]')).toBeVisible();
  await stuur("/api/koppelingen", { dienst: "vaste-link", velden: { adres: "https://zoom.us/j/123" } });
  await page.goto("/#agenda"); await page.locator("#newEvent").click(); await page.locator("#eventForm [name=title]").fill("Overleg"); await balk.locator("[data-maak]").click();
  await expect(plaats).toHaveValue("https://zoom.us/j/123"); await expect(balk.locator("a")).toHaveAttribute("href", "https://zoom.us/j/123"); await expect(balk.locator("a")).toHaveAttribute("rel", /noopener/);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/video.png` });
  await page.locator('#eventDlg [value="cancel"]').click(); await page.locator("#newEvent").click(); await plaats.fill("Zaal 1"); await balk.locator("[data-maak]").click();
  await expect(plaats).toHaveValue("Zaal 1"); await expect(page.locator("#eventForm [name=description]")).toHaveValue("https://zoom.us/j/123");
  await plaats.fill("javascript:alert(1)"); await page.locator("#eventForm [name=description]").fill('https://x.test/"><img src=x>'); await page.locator("#eventForm [name=title]").click(); await expect(balk.locator("a")).toHaveAttribute("href", "https://x.test/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
