import { test, expect } from "@playwright/test";
let headers: { authorization: string };
const toon = () => { const n = 8000 * 20, b = Buffer.alloc(44 + n, 128); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; };
test("radio: zender zoeken, bij je zenders zetten, luisteren en de volgorde wijzigen", async ({ page, request }) => {
  headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/__test/luisteren");
  await request.put("/api/uitbreidingen/radio", { headers, data: { aan: true } });
  await page.route("https://beeld.test/*", (r) => r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle cx="4.5" cy="4.5" r="4" fill="hsl(${Number(/(\d)\.svg/.exec(r.request().url())![1]) * 47} 60% 45%)"/></svg>` }));
  await page.route("https://stroom.test/*", (r) => r.fulfill({ contentType: "audio/wav", body: toon() }));
  // Terugspoelen staat hier uit (dat deel zit in radio-terug.spec.ts): dan speelt de zender rechtstreeks en is er geen schuif.
  await page.addInitScript(() => localStorage.setItem("radio.terugspoelen", "uit")); const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "deel/radio"; }); await page.getByRole("link", { name: "Zenders bekijken" }).click();
  await expect(page.locator("[data-ster]")).toHaveCount(6); for (const i of [0, 1, 2]) { await page.locator("[data-ster]").nth(i).click(); await expect(page.locator('[data-ster][aria-pressed="true"]')).toHaveCount(i + 1); }
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/radio1.png` });
  await page.locator("[name=zoek]").fill("noord"); await expect(page.locator("[data-ster]")).toHaveCount(1); await page.locator("[data-speel]").click(); await expect(page.locator("#spelerBalk")).toContainText("Radio Noord");
  await page.evaluate(() => { location.hash = "deel/radio/"; }); await expect(page.locator(".radio-tegel")).toHaveCount(3); await expect(page.getByText("Laatst geluisterd")).toBeVisible();
  await page.locator(".radio-tegel").nth(1).click(); await expect(page.locator(".radio-tegel.speelt")).toContainText("Klassiek 24"); await expect(page.locator("#spelerBalk")).toContainText("Klassiek 24");
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/radio2.png` });
  expect(await page.evaluate(() => { const t = document.querySelector("#tab-deel")!; return t.scrollHeight - t.clientHeight; })).toBeLessThan(60);
  await page.locator(".speler-open").click(); await expect(page.locator("[name=plek]")).toHaveCount(0); if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/radio3.png` });
  await page.goBack(); await page.locator('#spelerBalk [data-doe="dicht"]').click(); await expect(page.locator("#spelerBalk")).toBeHidden();
  await page.getByRole("button", { name: "Volgorde wijzigen" }).click(); await page.locator('[data-schuif="-1"]').nth(2).click(); await expect(page.locator(".radio-tegel b").nth(1)).toHaveText("Jazz aan Zee");
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/radio4.png` });
  expect(fouten).toEqual([]);
});
