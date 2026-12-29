import { test, expect, type Page } from "@playwright/test";
import { buitenKader } from "../helpers/kaders.js";
import { inTaal } from "./toestel.js";

/** Het label Vertrouwelijk in Bestanden: erop zetten, zien waar het zit, en wat er dan met een link mag. */
const dlg = (page: Page) => page.locator("dialog.files-dlg"), rij = (page: Page, naam: string) => page.locator("#fileList li", { hasText: naam }), noot = (page: Page) => page.locator("#filesNote");
let kop: Record<string, string>;
const meer = async (page: Page, naam: string, wat: string) => { await rij(page, naam).locator("[data-more]").click(); await dlg(page).getByRole("button", { name: wat }).click(); };
const upload = async (page: Page, naam: string, inhoud: string, map = 0) => { const r = await page.request.post(`/api/bestanden/upload${map ? `?map=${map}` : ""}`, { headers: kop, multipart: { file: { name: naam, mimeType: "text/plain", buffer: Buffer.from(inhoud) } } }); return (await r.json())[0].id as number; };
test.beforeEach(async ({ request, page }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  expect((await request.post("/api/security/file-links", { headers: kop, data: { open: true, password: "browser-test-password" } })).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#bestanden"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#fileList")).toBeVisible();
});

test("een map vertrouwelijk maken: een link gaat alleen nog met een wachtwoord, en alles erin doet mee", async ({ page }) => {
  const map = (await (await page.request.post("/api/bestanden/map", { headers: kop, data: { naam: "Personeel" } })).json()).id as number; await upload(page, "beoordeling.txt", "Gaat goed", map);
  await page.request.post(`/api/bestanden/${map}/links`, { headers: kop, data: {} });
  await page.reload(); await expect(rij(page, "Personeel")).toBeVisible(); await expect(rij(page, "Personeel")).not.toContainText("vertrouwelijk");
  await meer(page, "Personeel", "Vertrouwelijk maken"); await expect(noot(page)).toHaveText("Personeel is nu vertrouwelijk. De link die er al was, werkt niet meer.");
  await expect(rij(page, "Personeel")).toContainText("vertrouwelijk");
  await rij(page, "Personeel").locator("[data-open]").click(); await expect(noot(page)).toHaveText("Alles in deze map is vertrouwelijk.");
  await rij(page, "beoordeling").locator("[data-more]").click(); await expect(dlg(page)).toContainText("Vertrouwelijk, want het zit in de map Personeel."); await expect(dlg(page).getByRole("button", { name: "Vertrouwelijk maken" })).toHaveCount(0);
  await dlg(page).getByRole("button", { name: "Delen" }).click(); await dlg(page).getByText("Met een link").click();
  await expect(dlg(page)).toContainText("Een link werkt daarom alleen met een wachtwoord, en hooguit 7 dagen."); await expect(dlg(page).locator("[name=dagen] option")).toHaveText(["1 dag", "3 dagen", "7 dagen"]);
  await dlg(page).getByRole("button", { name: "Link maken" }).click(); await expect(dlg(page).locator("input:invalid")).toHaveCount(1);
  await dlg(page).locator("[name=wachtwoord]").fill("geheim-slot"); await dlg(page).getByRole("button", { name: "Link maken" }).click(); await expect(dlg(page)).toContainText("Je link is klaar"); await expect(dlg(page)).toContainText("Stuur het wachtwoord apart.");
  await dlg(page).locator("button[data-close]").click(); await page.goto("/#bestanden"); await meer(page, "Personeel", "Delen"); await dlg(page).getByText("Met een link").click(); await expect(dlg(page)).toContainText("Werkt nu niet, want dit is vertrouwelijk");
  await dlg(page).locator("button[data-close]").click(); await meer(page, "Personeel", "Niet meer vertrouwelijk"); await expect(noot(page)).toHaveText("Personeel is niet meer vertrouwelijk.");
});

test("een link zonder wachtwoord naar iets met een burgerservicenummer: je cloud vraagt het eerst", async ({ page }) => {
  await upload(page, "gegevens.txt", "Naam: Jan, bsn 123456782"); await page.reload();
  await meer(page, "gegevens", "Delen"); await dlg(page).getByText("Met een link").click(); await dlg(page).getByRole("button", { name: "Link maken" }).click();
  await expect(dlg(page).locator(".nakijk")).toContainText("Een burgerservicenummer"); await expect(dlg(page).getByRole("alert")).toContainText("Kies een wachtwoord"); await expect(dlg(page).locator("[name=wachtwoord]")).toBeFocused();
  expect(await page.evaluate(buitenKader)).toEqual([]);
  await dlg(page).getByRole("button", { name: "Toch zonder wachtwoord" }).click(); await expect(dlg(page)).toContainText("Je link is klaar");
});

test("op een smalle telefoon in het Engels past het ook", async ({ page }) => {
  await upload(page, "gegevens.txt", "bsn 123456782"); const en = await inTaal(page, "en"); await en.setViewportSize({ width: 320, height: 640 }); await en.goto("/#bestanden");
  await meer(en, "gegevens", "Make confidential"); await expect(noot(en)).toHaveText("gegevens.txt is now confidential."); await expect(rij(en, "gegevens")).toContainText("confidential");
  await meer(en, "gegevens", "Share"); expect(await en.evaluate(buitenKader)).toEqual([]); await dlg(en).getByText("With a link").click(); await expect(dlg(en)).toContainText("This is confidential."); expect(await en.evaluate(buitenKader)).toEqual([]);
});
