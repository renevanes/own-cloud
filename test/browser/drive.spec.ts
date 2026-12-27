import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { ZipArchive } from "archiver";

const foto = async (page: import("@playwright/test").Page, naam: string) => { if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/${naam}.png` }); };

test("overstappen van Google: een export met Drive komt met zijn mappen in Bestanden", async ({ page, request }, info) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  page.on("dialog", (d) => { console.log("MELDING", d.message()); void d.dismiss(); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const zip = new ZipArchive(), file = path.join(info.outputDir, "takeout-001.zip"); fs.mkdirSync(info.outputDir, { recursive: true });
  zip.append(Buffer.from("hypotheek"), { name: "Takeout/Drive/Huis/Hypotheek.txt" }); zip.append(Buffer.from("brief"), { name: "Takeout/Drive/Brief.txt" });
  await new Promise<void>((r) => { zip.pipe(fs.createWriteStream(file)).on("close", () => r()); void zip.finalize(); });
  await page.goto("/#instellingen/importeren"); await expect(page.locator("#importRuimte")).toContainText("vrij"); await foto(page, "importeren");
  await page.locator("#takeoutInput").setInputFiles(file); await expect(page.locator("#startImport")).toBeEnabled(); await page.locator("summary", { hasText: "Waar het terechtkomt" }).click(); await page.locator("#importMap").fill("Drive werk"); await page.locator("#startImport").click();
  const stand = page.locator("#importProgress"); await expect(stand).toContainText("Klaar met importeren", { timeout: 20_000 }); await expect(stand).toContainText("2bestanden"); await stand.scrollIntoViewIfNeeded(); await foto(page, "klaar");
  await page.goto("/#bestanden"); await page.getByText("Drive werk", { exact: true }).click(); await expect(page.getByText("Brief.txt")).toBeVisible(); await page.getByText("Huis", { exact: true }).click(); await expect(page.getByText("Hypotheek.txt")).toBeVisible(); await foto(page, "bestanden");
});
