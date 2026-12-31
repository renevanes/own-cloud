import { expect, test } from "@playwright/test";
import { openOp } from "./toestel.js";

test("importeren noemt de server met de minste ruimte, en wie niets zegt", async ({ page }) => {
  await page.request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  let ruimte: object = { vrij: 12e9, server: "Praag" }; await page.context().route("**/api/import/ruimte", (r) => r.fulfill({ json: ruimte }));
  await page.context().route("**/api/import/uploads", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 507, json: { error: "Op Praag is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server, en probeer het daarna opnieuw." } }) : r.fallback()));
  await openOp(page, "instellingen/importeren"); const regel = page.locator("#importRuimte");
  await expect(regel).toContainText("De minste ruimte is er op Praag"); await expect(regel).toContainText("twee keer zijn eigen grootte");
  await page.locator("#takeoutInput").setInputFiles({ name: "takeout-001.zip", mimeType: "application/zip", buffer: Buffer.from("PK") });
  await expect(page.getByText("Op Praag is niet genoeg ruimte vrij").first()).toBeVisible(); if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/import-krapste-server.png` });
  ruimte = { vrij: 12e9, server: "Praag", onbekend: ["Helsinki"] }; await page.reload(); await expect(regel).toContainText("Helsinki zegt nu niet hoeveel er vrij is");
});
