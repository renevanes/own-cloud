import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";

const errors: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const picture = async (name: string, r: number) => ({ name, mimeType: "image/png", buffer: await sharp({ create: { width: 200, height: 200, channels: 3, background: { r, g: 120, b: 90 } } }).png().toBuffer() });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.beforeEach(async ({ request, page }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page);
});
const addSanne = (page: Page) => page.evaluate(async () => { const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }) }); if (!r.ok) throw new Error(await r.text()); });

test("een gezinsagenda maken, delen, aannemen en tijdelijk verbergen", async ({ page, browser }) => {
  const dlg = page.locator("#gezinDlg");
  await page.locator('[data-tab="agenda"]').click(); await page.locator("#dayList [data-agendas]").click();
  await dlg.locator("[data-nieuw]").click(); await dlg.locator("[name=name]").fill("Gezin <b>"); await dlg.locator("button.primary").click();
  await dlg.getByLabel("Meer over Gezin <b>").click(); await dlg.locator('[data-act="share"]').click();
  await expect(dlg).toContainText("nog niemand anders in je cloud"); await dlg.locator("a.btn[data-close]").click(); await expect(page.locator('[data-sec="gebruikers"].settings-sec')).toBeVisible();
  await addSanne(page);
  await page.locator('[data-tab="agenda"]').click(); await page.locator("#dayList [data-agendas]").click(); await dlg.getByLabel("Meer over Gezin <b>").click(); await dlg.locator('[data-act="share"]').click();
  await dlg.getByText("Uitnodigen").click(); await expect(dlg).toContainText("nog niet aangenomen"); await expect(dlg).toContainText("Je deelt dit al met iedereen"); await dlg.locator("[data-close]").first().click();
  await page.locator("#newEvent").click(); await page.locator("#eventForm [name=title]").fill("Zwemles"); await page.locator("#calSelect").selectOption({ label: "Gezin <b>" }); await page.locator('#eventForm button[value="save"]').click();
  await expect(page.locator("#dayList .item")).toContainText("Zwemles");

  const other = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage(); await login(other, "sanne");
  await other.locator("#kopTandwiel").click(); await expect(other.locator("#beginList")).toContainText("1 nieuw");
  await other.locator('[data-tab="agenda"]').click(); await expect(other.locator("#calInvites")).toContainText("Gezin <b>"); expect(await fits(other)).toBe(true);
  await other.locator("[data-ja]").click(); await expect(other.locator("#calInvites")).toBeEmpty();
  await expect(other.locator("#dayList .item")).toContainText("Gezin <b> van"); await other.locator("#dayList .item").click();
  await expect(other.locator("#eventDlgTitle")).toHaveText("Afspraak bekijken"); await expect(other.locator("#eventForm [name=title]")).toBeDisabled(); await other.locator('#eventDlg button[value="cancel"]').click();
  await other.locator("#newEvent").click(); await expect(other.locator("#eventForm [name=title]")).toBeEnabled(); await expect(other.locator("#calSelect option")).toHaveCount(1); await other.locator('#eventDlg button[value="cancel"]').click();
  await other.locator("#dayList [data-agendas]").click(); await other.locator("#gezinDlg li").filter({ hasText: "Gezin" }).locator("[data-toon]").uncheck(); await expect(other.locator("#dayList .item")).toHaveCount(0);
  await other.reload(); await expect(other.locator("#dayList")).toContainText("Geen afspraken"); await other.locator("#dayList [data-agendas]").click();
  await other.locator("#gezinDlg li").filter({ hasText: "Gezin" }).locator("[data-toon]").check(); await expect(other.locator("#dayList .item")).toHaveCount(1);
  await other.getByLabel("Meer over Gezin <b>").click(); await other.locator('[data-act="leave"]').click(); await expect(other.locator("#dayList .item")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("een album maken, vullen, delen en samen aanvullen", async ({ page, browser }) => {
  await addSanne(page); const dlg = page.locator("#gezinDlg");
  await page.locator('[data-tab="fotos"]').click(); await page.locator("#uploadInput").setInputFiles([await picture("a.png", 20), await picture("b.png", 200)]); await expect(page.locator("#photoGrid .ph")).toHaveCount(2);
  await page.locator("#albumButton").click(); await dlg.locator("[data-nieuw]").click(); await dlg.locator("[name=name]").fill("Zomer"); await dlg.locator("button.primary").click();
  await expect(page.locator("#albumBar h2")).toHaveText("Zomer"); await expect(page.locator("#photoGrid")).toContainText("Dit album is nog leeg"); expect(await fits(page)).toBe(true);
  await page.locator('[data-album="erbij"]').click(); await dlg.locator("[data-foto]").first().click(); await dlg.getByText("1 foto toevoegen").click(); await expect(page.locator("#photoGrid .ph")).toHaveCount(1);
  await page.locator('[data-album="delen"]').click(); await dlg.locator('[data-wie="mensen"]').click(); await dlg.locator("[name=role]").selectOption("write"); await dlg.getByText("Uitnodigen").click(); await expect(dlg).toContainText("nog niet aangenomen"); await dlg.locator("[data-close]").first().click();

  const other = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage(); await login(other, "sanne");
  await other.locator('[data-tab="fotos"]').click(); await other.locator("#photoInvites [data-ja]").click(); await other.locator("#albumButton").click(); await other.locator("#gezinDlg").getByText("Zomer").click();
  await expect(other.locator("#photoGrid .ph")).toHaveCount(1); await other.locator("#uploadInput").setInputFiles(await picture("c.png", 90)); await expect(other.locator("#photoGrid .ph")).toHaveCount(2);

  await page.locator('[data-album="terug"]').click(); await expect(page.locator("#photoGrid .ph")).toHaveCount(2); await page.locator("#photoGrid .ph").nth(1).click(); await page.locator("#pvAlbum").click(); await dlg.locator("[data-album]").check(); await dlg.getByText("Klaar").click(); await page.locator("#pvClose").click();
  await page.locator("#albumButton").click(); await dlg.getByText("Zomer").click(); await expect(page.locator("#photoGrid .ph")).toHaveCount(3);
  await page.locator('[data-album="delen"]').click(); await dlg.locator('[data-wie="mensen"]').click(); await dlg.getByText("Stoppen").waitFor(); // eerst helemaal open, anders houdt de rem hieronder dit venster al tegen
  // Stoppen, en het venster sluiten voordat het antwoord er is: het deelvenster komt niet over het volgende venster heen.
  let laatLos = () => {}, geremd = 0; const wacht = new Promise<void>((k) => { laatLos = k; });
  await page.context().route("**/api/sharing", async (r) => { geremd++; await wacht; await r.continue(); }); const laat = page.waitForResponse((r) => r.url().endsWith("/api/sharing/people"));
  await dlg.getByText("Stoppen").click(); await laat; await dlg.locator("[data-close]").first().click(); await page.locator('[data-album="terug"]').click(); await page.locator("#albumButton").click(); await expect(dlg).toContainText("2 foto's");
  laatLos(); await page.waitForTimeout(500); await expect(dlg).toContainText("2 foto's"); expect(geremd).toBeGreaterThan(0); await page.context().unroute("**/api/sharing"); await dlg.getByText("Zomer").click();
  await expect(page.locator("#photoGrid .ph")).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("opslag per persoon instellen bij Gebruikers", async ({ page }) => {
  await addSanne(page); await page.evaluate(() => { location.hash = "instellingen/gebruikers"; });
  const row = page.locator("#userList li").nth(1); await row.locator("summary").click(); await row.getByText("Opslag instellen").click();
  await page.locator("dialog[open] [name=limit]").selectOption("50000000000"); await page.locator("dialog[open] button.primary").click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator("#userList li").nth(1)).toContainText(/van (50|47|46[,.]\d) ?Gi?B/);
  await page.goto("/#instellingen/opslag"); await page.reload(); await expect(page.locator("#quotaForm")).toBeAttached();
  expect(errors).toEqual([]);
});
