import { test, expect } from "@playwright/test";
import sharp from "sharp";

for (const width of [390, 1280]) test(`een foto bij een contact: kiezen, zien, laten staan en weghalen (${width})`, async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await page.setViewportSize({ width, height: 780 }); await page.goto("/");
  await page.evaluate(async () => { const post = (u: string, b: object) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); await post("/api/login", { password: "browser-test-password" }); await post("/api/contacts", { name: "Bram" }); await post("/api/contacts", { name: "Anna", email: "anna@x.test" }); });
  await page.goto("/#contacten"); await page.reload(); const f = page.locator("#contactForm"), rij = (n: string) => page.locator("#contactList li", { hasText: n }), los = page.locator("#contactMessage");
  await rij("Anna").locator("[data-edit]").click(); await expect(f.locator("[data-foto-weg]")).toBeHidden();
  await f.locator("input[type=file]").setInputFiles({ name: "x.jpg", mimeType: "image/jpeg", buffer: Buffer.from("geen foto") }); await expect(los).toContainText("kan ik niet lezen");
  const groot = await sharp({ create: { width: 1600, height: 2400, channels: 3, background: "#3a7" } }).jpeg().toBuffer(); await f.locator("input[type=file]").setInputFiles({ name: "anna.jpg", mimeType: "image/jpeg", buffer: groot });
  await expect(f.locator(".ava img")).toBeVisible(); await expect(f.locator("[data-foto-kies]")).toHaveText("Andere foto"); await f.locator("button.primary").click(); await expect(los).toContainText("opgeslagen");
  const img = rij("Anna").locator(".ava img"); await expect(img).toBeVisible(); await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(360); await expect(rij("Bram").locator(".ava img")).toHaveCount(0);
  // Iets anders wijzigen laat de foto staan; een ander contact openen toont hem niet.
  await rij("Anna").locator("[data-edit]").click(); await expect(f.locator(".ava img")).toBeVisible(); await f.locator("[name=phone]").fill("0612345678"); await f.locator("button.primary").click(); await expect(rij("Anna")).toContainText("0612345678"); await expect(img).toBeVisible();
  await rij("Bram").locator("[data-edit]").click(); await expect(f.locator(".ava img")).toHaveCount(0); await f.locator("[type=reset]").click();
  await rij("Anna").locator("[data-edit]").click(); await f.locator("[data-foto-weg]").click(); await f.locator("button.primary").click(); await expect(img).toHaveCount(0); await expect(rij("Anna")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
