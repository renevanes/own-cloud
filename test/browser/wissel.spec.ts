/** Meer clouds in één app (web/features/wissel.js); de app zelf is hier nagebootst, de echte staat in test/toestel/telefoon.ts. */
import { test, expect, type Page } from "@playwright/test";

const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 360, height: 740 });
});
test.afterEach(() => { expect(fouten).toEqual([]); });

const WERK = { nr: 1, naam: "cloud.werk.test", wie: "Rene op <b>werk</b>", open: false, ingelogd: true }, VER = { nr: 2, naam: "cloud.vereniging.test", wie: null, open: false, ingelogd: false };
async function alsApp(page: Page, andere: object[]) {
  await page.addInitScript((clouds) => {
    const w = window as any, uit = { on: false, permitted: true, last: 0, count: 0 }; w.gedaan = [];
    w.EigenPhone = {
      info: () => JSON.stringify({ version: "1.0", backgroundLogin: true, backup: { photos: false }, calendar: uit, notify: { all: true, permitted: true }, updates: { on: false, status: {} } }),
      clouds: () => JSON.stringify(clouds), wissel: (nr: number) => w.gedaan.push(["wissel", nr]), wie: (naam: string) => w.gedaan.push(["wie", naam]), forget: () => w.gedaan.push(["forget"]),
    };
  }, [{ nr: 0, naam: "cloud.thuis.test", wie: "Rene", open: true, ingelogd: true }, ...andere]);
  await page.goto("/"); await page.evaluate(async () => { await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }); });
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); await page.evaluate(() => { location.hash = "instellingen"; });
}
const gedaan = (page: Page) => page.evaluate(() => (window as any).gedaan);

test("een tik op je naam laat je clouds zien, en een tik op een andere opent die", async ({ page }) => {
  await alsApp(page, [WERK, VER]);
  await expect(page.locator(".meer-me small")).toHaveText("cloud.thuis.test"); await page.locator(".meer-me").click();
  const dlg = page.locator("#wisselDlg"); await expect(dlg).toBeVisible();
  await expect(dlg.locator("[data-cloud]")).toHaveCount(3); await expect(dlg.locator("[aria-current]")).toContainText("cloud.thuis.test");
  await expect(dlg.locator('[data-cloud="1"] small')).toHaveText("Rene op <b>werk</b>"); await expect(dlg.locator('[data-cloud="2"]')).toContainText("opnieuw inloggen");
  if (process.env.BEELD) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.BEELD}/wissel.png` }); }
  await dlg.locator("[aria-current]").click(); await expect(dlg).toBeHidden(); expect((await gedaan(page)).filter((x: any) => x[0] === "wissel")).toEqual([]);
  await page.locator(".meer-me").click(); await dlg.locator('[data-cloud="1"]').click(); await expect(dlg).toBeHidden(); expect(await gedaan(page)).toContainEqual(["wissel", 1]);
  await page.locator(".meer-me").click(); await dlg.getByRole("link", { name: "Account en beveiliging" }).click(); await expect(page.locator("#schermTitel")).toHaveText("Jouw account"); await expect(dlg).toBeHidden();
});

test("bij Telefoon staat over welke cloud het gaat, ook als je loskoppelt", async ({ page }) => {
  await alsApp(page, [WERK]); await page.evaluate(() => { location.hash = "#instellingen/telefoon"; });
  await expect(page.locator("#phoneApp > .note")).toContainText("cloud.thuis.test");
  let vraag = ""; page.once("dialog", (d) => { vraag = d.message(); void d.accept(); });
  await page.locator("#phoneApp summary", { hasText: "App" }).last().click(); await page.locator("#phoneForget").click();
  expect(vraag).toContain("cloud.thuis.test"); expect(await gedaan(page)).toContainEqual(["forget"]);
});

test("met één cloud: dezelfde plek om er een toe te voegen, zonder extra uitleg bij Telefoon", async ({ page }) => {
  await alsApp(page, []); await expect(page.locator(".meer-me small")).toHaveText("Account en je clouds"); await page.locator(".meer-me").click();
  await expect(page.locator("#wisselDlg").getByRole("link", { name: "Cloud toevoegen" })).toHaveAttribute("href", /start\.html#keuzes$/); await page.locator("#wisselDlg [data-dicht]").click();
  await page.evaluate(() => { location.hash = "#instellingen/telefoon"; }); await expect(page.locator("#phoneForget")).toBeAttached(); await expect(page.locator("#phoneApp > .note")).toHaveCount(0);
});
