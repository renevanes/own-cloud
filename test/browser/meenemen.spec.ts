import { test, expect } from "@playwright/test";
import fs from "node:fs";

test("je gegevens meenemen: met een slot erop, of bewust zonder", async ({ page, request }) => {
  await request.post("/__test/reset"); const fouten: string[] = [], foto = (n: string) => process.env.FOTO && page.screenshot({ path: `${process.env.FOTO}/meenemen-${n}.png` }); page.on("pageerror", (e) => fouten.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "instellingen/gegevens"; });
  const deel = page.locator('.settings-sec[data-sec="gegevens"]'), w = deel.getByLabel("Wachtwoord van dit bestand"), status = deel.getByRole("status"), laadt = async () => { const [d] = await Promise.all([page.waitForEvent("download"), deel.getByRole("button", { name: "Alles downloaden" }).click()]); return { naam: d.suggestedFilename(), kop: fs.readFileSync((await d.path())!) }; };
  // Er staat al een sterk wachtwoord klaar; een zwak wachtwoord wordt niet genomen.
  await expect(w).toHaveValue(/^.{14,}$/); const klaar = await w.inputValue(); await foto("slot"); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await w.fill("kort"); await deel.getByRole("button", { name: "Alles downloaden" }).click(); await expect(status).toContainText("14"); await w.fill(klaar);
  const slot = await laadt(); expect(slot.naam).toBe("eigen-cloud-export-op-slot.zip"); expect(slot.kop.readUInt16LE(8)).toBe(99); expect(slot.kop.includes("agenda.ics")).toBe(false); await expect(status).toContainText("Heb je het wachtwoord bewaard?");
  await deel.locator(".switch").click(); await expect(w).toBeHidden(); await expect(deel.getByText("Iedereen die het bestand in handen krijgt")).toBeVisible(); await foto("open");
  const open = await laadt(); expect(open.naam).toBe("eigen-cloud-export.zip"); expect(open.kop.includes("agenda.ics")).toBe(true);
  expect(fouten).toEqual([]);
});
