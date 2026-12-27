import { test, expect, type Page } from "@playwright/test";
import { kiesWeergave } from "./toestel.js";

/** Een lijst met zijn tweeën: uitdelen, reageren en het bord, op de telefoon en op de computer. */
const errors: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const post = (page: Page, url: string, body: object) => page.evaluate(async ([u, b]) => { const r = await fetch(u as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [url, body] as const);
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
let sanne: Page, lijst = 0;
test.beforeEach(async ({ request, page, browser }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 800 }); await login(page);
  await post(page, "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  sanne = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne");
  lijst = (await post(page, "/api/taken/lijsten", { naam: "Verbouwing" })).id;
  const deling = (await post(page, "/api/sharing", { kind: "tasklist", resourceId: lijst, member: "sanne", role: "write" })).id;
  await post(sanne, `/api/sharing/${deling}/respond`, { accept: true });
});
test.afterEach(async () => { await sanne.context().close(); expect(errors).toEqual([]); });

test("een taak uitdelen, erop reageren, en hem over het bord schuiven", async ({ page }) => {
  await post(page, "/api/taken", { titel: "Verf <b>kopen</b>", lijst });
  await page.evaluate(() => { location.hash = "#taken"; }); await page.locator("#taskView").selectOption(String(lijst));
  await page.locator("#taskList [data-open]").click(); await page.locator("#taskDlg [name=voor]").selectOption({ label: "Sanne" }); await page.locator("#taskDlg button.primary").click();
  await expect(page.locator("#taskList")).toContainText("Sanne"); await page.locator("#taskView").selectOption("alles"); await expect(page.locator("#taskList")).toContainText("Geen open taken");
  await page.locator("#taskView").selectOption("anderen"); await expect(page.locator("#taskList")).toContainText("Verf <b>kopen</b>");

  // Sanne ziet hem op haar naam staan en reageert.
  await sanne.evaluate(() => { location.hash = "#taken"; }); await sanne.locator("#taskView").selectOption("mij"); await sanne.locator("#taskList [data-open]").click();
  await expect(sanne.locator("#taskDlg [name=voor] option:checked")).toHaveText("Ik"); expect(await fits(sanne)).toBe(true);
  await sanne.locator("#taskDlg [data-reacties]").click(); await sanne.locator("#taskDlg [name=tekst]").fill("Welke <i>kleur</i>?"); await sanne.locator("#taskDlg button.primary").click();
  await expect(sanne.locator(".reacties")).toContainText("Welke <i>kleur</i>?"); await expect(sanne.locator("#taskDlg [name=tekst]")).toHaveValue("");
  await sanne.locator("#taskDlg [data-terug]").click(); await expect(sanne.locator("#taskDlg [data-reacties]")).toContainText("(1)");
  await sanne.locator("#taskDlg [data-close]").click(); await expect(sanne.locator("#taskDlg")).toBeHidden();

  // Het bord op de telefoon: één kolom tegelijk, met pijltjes.
  await sanne.locator("#taskView").selectOption({ label: "Verbouwing (1)" }); await kiesWeergave(sanne, "#taskWeergave", "Bord");
  await expect(sanne.locator(".bord-kolom")).toHaveCount(1); await sanne.locator('.bord-kaart [data-naar="bezig"]').click();
  await expect(sanne.locator("[data-kolom=bezig]")).toContainText("1"); await sanne.locator("[data-kolom=bezig]").click(); await expect(sanne.locator(".bord-kaart")).toContainText("Verf <b>kopen</b>"); expect(await fits(sanne)).toBe(true);

  // Op de computer vier kolommen; slepen naar Klaar vinkt af, en terug zet hem weer open.
  await page.locator("#taskView").selectOption(String(lijst)); await kiesWeergave(page, "#taskWeergave", "Bord"); await expect(page.locator(".bord-kolom")).toHaveCount(4);
  await expect(page.locator('[data-in="bezig"] .bord-kaart')).toHaveCount(1);
  await page.locator(".bord-kaart").dragTo(page.locator('[data-in="klaar"]')); await expect(page.locator('[data-in="klaar"] .bord-kaart')).toHaveCount(1);
  await page.locator('.bord-kaart [data-naar="wacht"]').click(); await expect(page.locator('[data-in="wacht"] .bord-kaart')).toHaveCount(1);
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); await page.locator("#taskView").selectOption(String(lijst)); await expect(page.locator(".bord-kolom")).toHaveCount(4); // onthouden
  await kiesWeergave(page, "#taskWeergave", "Op datum"); await expect(page.locator("#taskList")).toContainText("wacht op iets");
});

test("zonder delen valt er niets te verdelen, maar een bord kan wel", async ({ page }) => {
  const eigen = (await post(page, "/api/taken/lijsten", { naam: "Zelf" })).id; await post(page, "/api/taken", { titel: "Alleen", lijst: eigen });
  await page.evaluate(() => { location.hash = "#taken"; }); await page.locator("#taskView").selectOption(String(eigen)); await page.locator("#taskList [data-open]").click();
  await expect(page.locator("#taskDlg [data-voor]")).toBeHidden(); await page.locator("#taskDlg [name=stand]").selectOption("bezig"); await page.locator("#taskDlg button.primary").click();
  await kiesWeergave(page, "#taskWeergave", "Bord"); await expect(page.locator('[data-in="bezig"]')).toContainText("Alleen");
});
