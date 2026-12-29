import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { pdf } from "../helpers/pdf.js";
import { schermen } from "../helpers/hoogte.js";
import { uitloggen } from "./toestel.js";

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
  await expect(page.locator(".pdf-stand")).toHaveText("1 van 2");
  const ink = () => page.locator(".pdf-blad canvas").first().evaluate((c: HTMLCanvasElement) => { const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] < 100) n++; return n; });
  await expect.poll(ink).toBeGreaterThan(200);
  await page.locator(".pdf-stand").click(); await page.getByLabel("Naar bladzijde").fill("2"); await page.keyboard.press("Enter"); await expect(page.locator(".pdf-stand")).toHaveText("2 van 2");
  await page.locator("#fileViewer [data-shut]").click(); await expect(page.locator("#fileViewer")).toBeHidden();
});

test("veel bestanden: op de telefoon per bladzijde, dus geen lange pagina", async ({ page }) => {
  await put(page, ...Array.from({ length: 14 }, (_, i) => ({ name: `document ${String(i + 1).padStart(2, "0")}.txt`, mimeType: "text/plain", buffer: Buffer.from(`nummer ${i}`) })));
  await expect(page.locator("#filesPager")).toBeVisible();
  expect(await schermen(page)).toBeLessThanOrEqual(1.1);
  await page.locator('#filesPager [data-blad="1"]').click(); await expect(row(page, "document 01.txt")).toHaveCount(0);
  await expect(page.locator("#fileList .file-row").first()).toBeVisible();
});

test("offline bewaren: zonder verbinding te openen, en weg zodra het in je cloud weg is of je uitlogt", async ({ page, context }) => {
  await put(page, { name: "ticket.txt", mimeType: "text/plain", buffer: Buffer.from("stoel 12") }, { name: "reis.pdf", mimeType: "application/pdf", buffer: pdf() }, { name: "thuis.txt", mimeType: "text/plain", buffer: Buffer.from("niet mee") });
  for (const name of ["ticket.txt", "reis.pdf"]) { await more(page, name, "Offline bewaren"); await expect(row(page, name)).toContainText("offline bewaard"); }
  await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => false }));
  await context.setOffline(true); await page.reload();
  await expect(page.locator("#filesTitle")).toHaveText("Offline bewaard"); await expect(page.locator("#fileList .file-row")).toHaveCount(2);
  await row(page, "ticket.txt").click(); await expect(page.locator("#fileViewer pre")).toHaveText("stoel 12"); await page.goBack();
  const part = await page.evaluate(async () => { const id = (await (await fetch("/api/bestanden")).json()).items.find((f: any) => f.naam === "ticket.txt").id; const r = await fetch(`/api/bestanden/${id}/inhoud/x`, { headers: { range: "bytes=6-" } }); return [r.status, await r.text()]; });
  expect(part).toEqual([206, "12"]);
  await row(page, "reis.pdf").click(); await expect(page.locator(".pdf-stand")).toHaveText("1 van 2"); await page.goBack();

  await context.setOffline(false); await page.reload(); await expect(row(page, "thuis.txt")).toBeVisible();
  await more(page, "ticket.txt", "Naar de prullenbak"); await expect(row(page, "ticket.txt")).toHaveCount(0);
  await page.reload(); await expect(row(page, "reis.pdf")).toContainText("offline bewaard");
  await expect.poll(() => page.evaluate(async () => { const n = (await caches.keys()).find((k) => k.endsWith(":bestanden"))!; return (await (await caches.open(n)).keys()).length; })).toBe(1);
  await page.setViewportSize({ width: 1200, height: 800 }); await uitloggen(page); await expect(page.locator("#login")).toBeVisible();
  expect(await page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("eigen-private-")))).toEqual([]);
});

test("delen: een map met iemand in je cloud en een link met wachtwoord voor iemand zonder account", async ({ page, browser }) => {
  await page.evaluate(async () => { const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }) }); if (!r.ok) throw new Error(await r.text()); });
  await page.locator("#filesNew").click(); await page.locator(".files-dlg input").fill("Vakantie"); await page.locator(".files-dlg button.primary").click();
  await row(page, "Vakantie").click(); await expect(page.locator("#filesTitle")).toHaveText("Vakantie"); await put(page, { name: "route.txt", mimeType: "text/plain", buffer: Buffer.from("naar het zuiden") }); await page.locator("#filesUp").click();
  const dlg = page.locator(".files-dlg");
  await more(page, "Vakantie", "Delen"); await dlg.getByText("Met iemand in je cloud").click(); await dlg.locator("[name=member]").selectOption("sanne@browser.test"); await dlg.getByText("Uitnodigen").click();
  await expect(dlg).toContainText("nog niet aangenomen"); await dlg.locator("button[data-close]").click(); await expect(row(page, "Vakantie")).toContainText("gedeeld");

  await more(page, "Vakantie", "Delen"); await dlg.getByText("Met een link").click(); await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.getByText("Aanzetten").click();
  await dlg.locator("[name=voor]").fill("de buren"); await dlg.locator("[name=wachtwoord]").fill("zomer2026"); await dlg.getByText("Link maken").click();
  const url = await dlg.locator("input[readonly]").inputValue(); expect(url).toMatch(/\/d\/[\w-]{43}$/);

  await dlg.locator("[data-close]").first().click(); await page.getByLabel("Meer voor Vakantie").click();
  const [eigen] = await Promise.all([page.waitForEvent("download"), dlg.getByText("Alles downloaden").click()]); expect(eigen.suggestedFilename()).toBe("Vakantie.zip"); expect(await eigen.failure()).toBeNull();
  const guest = await (await browser.newContext()).newPage(); await guest.goto(url);
  await guest.locator("input[type=password]").fill("zomer2026"); await guest.getByRole("button", { name: "Openen" }).click();
  await expect(guest.locator("h1")).toHaveText("Vakantie"); await expect(guest.locator("body")).toContainText("ziet dat en wanneer je het opent"); await expect(guest.locator("body")).not.toContainText("de buren");
  const [zip] = await Promise.all([guest.waitForEvent("download"), guest.getByText("Alles downloaden").click()]); expect(zip.suggestedFilename()).toBe("Vakantie.zip"); expect(await zip.failure()).toBeNull();
  await guest.getByText("route.txt").click(); await expect(guest.locator("body")).toContainText("naar het zuiden");

  const other = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage(); await other.goto("/");
  await other.evaluate(async () => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: "sanne", password: "sanne-password" }) }); if (!r.ok) throw new Error(await r.text()); });
  await other.goto("/#bestanden"); await other.reload();
  await other.locator("[data-shared]").click(); await other.getByText("Aannemen").click(); await row(other, "Vakantie").click();
  await expect(other.locator("#filesNote")).toContainText("alleen kijken"); await expect(other.locator("#filesUpload")).toBeHidden();
  await expect(other.locator("#filesNote")).toContainText("ziet wanneer je iets opent"); await row(other, "route.txt").click(); await expect(other.locator("#fileViewer pre")).toHaveText("naar het zuiden");
  // De eigenaar ziet wie er iets mee deed, en met welke link.
  await more(page, "Vakantie", "Delen"); await dlg.getByText("Wie heeft dit geopend?").click(); await expect(dlg.locator(".deel-rij", { hasText: "Sanne" })).toContainText("route.txt"); await expect(dlg.locator(".deel-rij", { hasText: "Link voor de buren" }).first()).toBeVisible();
  await expect(dlg).toContainText("1 keer gedownload"); if (process.env.SCHERM) { await page.setViewportSize({ width: 390, height: 780 }); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SCHERM}/gezien.png` }); }
});

test("op je computer: een apart wachtwoord en uitleg voor de netwerkmap", async ({ page, request }) => {
  await page.setViewportSize({ width: 1200, height: 800 }); await page.reload();
  const dlg = page.locator(".files-dlg"); await page.locator("#filesComputer").click(); await dlg.getByText("Liever niets installeren").click();
  await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.getByText("Verder").click();
  await dlg.getByText("Windows", { exact: true }).click(); await expect(dlg).toContainText("Verkenner");
  const [url, user, password] = await dlg.locator("input[readonly]").evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value));
  const auth = { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` };
  expect((await request.fetch(`${url}van-pc.txt`, { method: "PUT", headers: auth, data: "hallo" })).status()).toBe(201);
  await dlg.getByText("Klaar").click(); await page.reload(); await expect(row(page, "van-pc.txt")).toBeVisible();
});
