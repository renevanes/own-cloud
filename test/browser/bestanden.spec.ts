import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { pdf } from "../helpers/pdf.js";

const errors: string[] = [];
test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.locator('[data-tab="bestanden"]').click(); await expect(page.locator("#fileList")).toContainText("Nog geen bestanden");
});
test.afterEach(() => expect(errors).toEqual([]));
const row = (page: Page, name: string) => page.locator("#fileList .file-row", { hasText: name });
const put = async (page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) => {
  await page.locator("#filesInput").setInputFiles(files);
  await expect(page.locator("#filesBusy")).toContainText("in je cloud");
};
const more = async (page: Page, name: string, action: string) => { await page.getByLabel(`Meer voor ${name}`).click(); await page.locator(".files-dlg").getByText(action, { exact: true }).click(); };

test("een map maken, uploaden, bekijken, verplaatsen, weggooien en terugzetten", async ({ page }) => {
  await page.locator("#filesNew").click(); await page.locator(".files-dlg input").fill("Verzekering"); await page.locator(".files-dlg button.primary").click();
  await row(page, "Verzekering").click(); await expect(page.locator("#filesTitle")).toHaveText("Verzekering");
  await put(page, { name: "notitie.txt", mimeType: "text/plain", buffer: Buffer.from("<b>polis 123</b>") }, { name: "foto.jpg", mimeType: "image/jpeg", buffer: fs.readFileSync("test/fixtures/astronaut.jpg") });
  await row(page, "notitie.txt").click();
  await expect(page.locator("#fileViewer pre")).toHaveText("<b>polis 123</b>");
  await page.goBack(); await expect(page.locator("#fileViewer")).toBeHidden(); await expect(page.locator("#filesTitle")).toHaveText("Verzekering");
  await row(page, "foto.jpg").click();
  await expect.poll(() => page.locator("#fileViewer img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100);
  await page.locator("#fileViewer [data-shut]").click(); await expect(page.locator("#fileViewer")).toBeHidden();

  await more(page, "notitie.txt", "Naam wijzigen"); await page.locator(".files-dlg input").fill("foto.jpg"); await page.locator(".files-dlg button.primary").click();
  await expect(page.locator(".files-dlg .error")).not.toBeEmpty();
  await page.locator(".files-dlg input").fill("polis.txt"); await page.locator(".files-dlg button.primary").click(); await expect(row(page, "polis.txt")).toBeVisible();
  await more(page, "polis.txt", "Verplaatsen"); await page.locator(".files-dlg").getByText("Hierheen").click();
  await expect(row(page, "polis.txt")).toHaveCount(0);
  await page.locator("#filesUp").click(); await expect(row(page, "polis.txt")).toBeVisible();

  await page.locator("#filesSearch").fill("FOTO"); await expect(row(page, "foto.jpg")).toContainText("in Verzekering"); await page.locator("#filesSearch").fill("");
  await more(page, "polis.txt", "Naar de prullenbak"); await expect(row(page, "polis.txt")).toHaveCount(0);
  await page.locator("#filesTrash").click(); await expect(page.locator("#filesTitle")).toHaveText("Prullenbak");
  await row(page, "polis.txt").click(); await page.locator(".files-dlg").getByText("Terugzetten").click(); await expect(row(page, "polis.txt")).toHaveCount(0);
  await page.locator("#filesUp").click(); await expect(row(page, "polis.txt")).toBeVisible();
});

test("een pdf is te lezen, ook in de app waar de telefoon dat zelf niet kan", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => false }));
  await page.reload(); await expect(page.locator("#fileList")).toContainText("Nog geen bestanden");
  await put(page, { name: "contract.pdf", mimeType: "application/pdf", buffer: pdf() });
  await row(page, "contract.pdf").click();
  await expect(page.locator(".pdf-balk span")).toHaveText("1 van 2");
  const ink = () => page.locator(".pdf-blad canvas").evaluate((c: HTMLCanvasElement) => { const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] < 100) n++; return n; });
  expect(await ink()).toBeGreaterThan(200);
  await page.locator('.pdf-balk [data-blad="1"]').click(); await expect(page.locator(".pdf-balk span")).toHaveText("2 van 2");
  await page.locator("#fileViewer [data-shut]").click(); await expect(page.locator("#fileViewer")).toBeHidden();
});

test("veel bestanden: op de telefoon per bladzijde, dus geen lange pagina", async ({ page }) => {
  await put(page, ...Array.from({ length: 14 }, (_, i) => ({ name: `document ${String(i + 1).padStart(2, "0")}.txt`, mimeType: "text/plain", buffer: Buffer.from(`nummer ${i}`) })));
  await expect(page.locator("#filesPager")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)).toBeLessThanOrEqual(1.1);
  await page.locator('#filesPager [data-blad="1"]').click(); await expect(row(page, "document 01.txt")).toHaveCount(0);
  await expect(page.locator("#fileList .file-row").first()).toBeVisible();
});
