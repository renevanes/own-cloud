import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });
let errors: string[];
test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => void d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); expect((await request.post("/__test/bijlagen")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#messages li[data-id]")).toHaveCount(2);
});
test.afterEach(() => { expect(errors).toEqual([]); });
const post = (page: import("@playwright/test").Page, url: string, body: unknown, method = "POST") => page.evaluate(async ([u, b, m]) => (await fetch(u as string, { method: m as string, headers: { "content-type": "application/json", "x-requested-with": "eigen-cloud" }, body: JSON.stringify(b) })).json(), [url, body, method]);

test("een bijlage bekijken en bewaren, en daarna met een nieuwe mail meesturen", async ({ page }) => {
  await page.locator("#messages li[data-id]", { hasText: "Stukken" }).click(); const lezer = page.locator("#reader"), venster = page.locator("#bijlageDlg");
  await expect(lezer.locator(".bijlage")).toHaveCount(2); expect(await lezer.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await lezer.locator(".bijlage a", { hasText: "strand.jpg" }).click(); await expect(page.locator("dialog[open] img[alt='strand.jpg']")).toBeVisible(); await page.goBack(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await lezer.getByLabel("Meer voor strand.jpg").click(); await venster.getByText("Bij je foto's zetten").click(); await expect(page.locator("#melding")).toContainText("Staat bij je foto's.");
  await lezer.getByLabel("Meer voor lijstje.txt").click(); await venster.getByText("Bewaren in Bestanden").click();
  await venster.getByRole("button", { name: "Nieuwe map" }).click(); await venster.getByLabel("Naam").fill("Uit de mail"); await venster.getByRole("button", { name: "Maken" }).click();
  await expect(venster.locator(".files-where")).toHaveText("Uit de mail"); await venster.getByRole("button", { name: "Hier bewaren" }).click(); await expect(page.locator("#melding")).toContainText("Bewaard in Uit de mail.");

  // Een nieuwe mail met iets uit Bestanden en iets uit Foto's.
  await page.goto("/#mail"); await page.reload(); await page.locator("#composeFab").click(); const f = page.locator("#composeForm");
  await f.getByRole("button", { name: "Uit je cloud" }).click(); await venster.locator('[data-uit="bestanden"]').click(); await venster.getByText("Uit de mail").click(); await venster.getByText("lijstje.txt").click(); await venster.getByRole("button", { name: "1 toevoegen" }).click();
  await expect(f).toContainText("lijstje.txt");
  await f.getByRole("button", { name: "Uit je cloud" }).click(); await venster.locator('[data-uit="fotos"]').click(); await venster.locator("[data-foto]").first().click(); await venster.getByRole("button", { name: "1 toevoegen" }).click();
  await expect(f).toContainText("strand.jpg"); expect(await f.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await f.locator("[name=to]").fill("owner@browser.test"); await f.locator("[name=subject]").fill("Met bijlagen"); await f.getByRole("button", { name: "Versturen", exact: true }).click(); await expect(page.locator("#composeDlg")).toBeHidden();
});

test("vanuit een foto en vanuit Bestanden meteen mailen", async ({ page }) => {
  const { attachments } = await page.evaluate(async () => { const l = await (await fetch("/api/mail/messages?folder=inbox")).json(); const m = (l.items ?? l.messages ?? l).find((x: { subject: string }) => x.subject === "Stukken"); return (await fetch(`/api/mail/messages/${m.id}`)).json(); });
  await post(page, `/api/mail/attachments/${attachments[0].id}/bewaar`, { naar: "bestanden" }); await post(page, `/api/mail/attachments/${attachments[1].id}/bewaar`, { naar: "fotos" });
  const dlg = page.locator("#composeDlg");
  await page.goto("/#fotos"); await page.reload(); await page.locator("#tab-fotos img[src*='/thumb']").first().click(); await expect(page.locator("#photoDlg")).toBeVisible();
  await page.getByLabel("Gegevens van de foto").click(); await page.locator("#photoMail").click(); await expect(dlg).toBeVisible(); await expect(dlg).toContainText("strand.jpg"); await expect(page.locator("#photoDlg")).toBeHidden();
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(dlg).toBeHidden();
  await page.locator("#zoekKnop").click(); await page.locator("#tab-zoeken input[type=search]").fill("strand"); await page.locator("#tab-zoeken img[src*='/thumb']").first().click();
  await page.locator("#photoMail").click(); await expect(dlg).toContainText("strand.jpg"); await page.waitForTimeout(300); await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(dlg).toBeHidden();
  await page.locator('[data-tab="bestanden"]').click(); await page.getByLabel("Meer voor lijstje.txt").click(); await page.locator(".files-dlg[open]").getByText("Mailen", { exact: true }).click();
  await expect(dlg).toBeVisible(); await expect(dlg).toContainText("lijstje.txt");
});

test("alles wat met een link gedeeld is staat bij Delen en is daar in te trekken", async ({ page }) => {
  await post(page, "/api/bestanden/delen-links", {}); const { id } = await post(page, "/api/bestanden/map", { naam: "Vakantie" });
  await page.route("**/api/sharing/links", async (r) => r.fulfill({ json: { aan: true, links: weg ? [] : [{ soort: "bestand", naam: "Vakantie", tot: Date.now() + 864e5, aantal: 2, slot: true, weg: `/api/bestanden/${id}/links/x` }] } }));
  let weg = false; await page.route(`**/api/bestanden/${id}/links/x`, async (r) => { weg = r.request().method() === "DELETE"; await r.fulfill({ json: { ok: true } }); });
  await page.goto("/#instellingen/delen"); const delen = page.locator('.settings-sec[data-sec="delen"]'); await delen.getByText("Met een link").click();
  await expect(delen.locator("#deellinks")).toContainText("2 keer geopend"); await delen.getByRole("button", { name: "Intrekken" }).click(); await expect(delen.locator("#deellinks")).toHaveCount(0); expect(weg).toBe(true);
});

test("een contact verwijderen en meteen weer terughalen", async ({ page }) => {
  await post(page, "/api/contacts", { name: "Piet Kraan", phone: "010-7654321", details: { bedrijf: "Loodgieters" } });
  await page.goto("/#contacten"); await page.reload(); const tab = page.locator("#tab-contacten"); await tab.locator("#contactList [data-edit]").click(); await page.locator("#contactForm").getByRole("button", { name: "Verwijderen" }).click();
  await expect(tab.locator("#contactList")).not.toContainText("Piet Kraan"); await page.locator("#melding").getByRole("button", { name: "Ongedaan maken" }).click(); await expect(tab).toContainText("Piet Kraan");
});
