import { test, expect, type Page } from "@playwright/test";

const errors: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => void d.accept());
  await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
let sanne: Page;
test.beforeEach(async ({ request, page, browser }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page);
  await page.evaluate(async () => { const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }) }); if (!r.ok) throw new Error(await r.text()); });
  sanne = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne");
});
test.afterEach(async () => { await sanne.context().close(); expect(errors).toEqual([]); });

/** Uitnodigen in het venster dat open staat, en bij Sanne aannemen. */
async function nodigUit(page: Page, recht: string, plek: string, box: string) {
  const dlg = page.locator("#gezinDlg"); await dlg.locator("[name=role]").selectOption(recht); await dlg.getByText("Uitnodigen").click();
  await expect(dlg).toContainText("nog niet aangenomen"); await dlg.locator("[data-close]").first().click();
  await naar(sanne, plek); await sanne.locator(`${box} [data-ja]`).click(); await expect(sanne.locator(box)).toBeEmpty(); expect(await fits(sanne)).toBe(true);
}

test("samen een boodschappenlijst: delen, aannemen, samen afvinken en ermee stoppen", async ({ page }) => {
  await naar(page, "#taken"); await page.locator("#taskListNew").click(); await page.locator("#taskDlg [name=naam]").fill("Boodschappen"); await page.locator("#taskDlg button.primary").click();
  await expect(page.locator("#taskView option:checked")).toHaveText("Boodschappen"); await expect(page.locator("#taskDlg")).toBeHidden(); // pas dan staat het invoerveld klaar
  await page.locator("#taskForm input").fill("Melk"); await page.keyboard.press("Enter"); await expect(page.locator("#taskList")).toContainText("Melk");
  await page.locator("#taskListEdit").click(); await page.locator("#taskDlg [data-deel]").click();
  await nodigUit(page, "write", "#taken", "#taskInvites");
  await expect(sanne.locator("#taskList")).toContainText("Melk"); await expect(sanne.locator('#taskView optgroup[label="Met je gedeeld"]')).toContainText("Boodschappen (1)");
  await sanne.locator("#taskView").selectOption({ label: "Boodschappen (1)" }); await expect(sanne.locator("#taskListEdit")).toBeVisible(); await sanne.locator("#taskForm input").fill("Kaas"); await sanne.keyboard.press("Enter"); await expect(sanne.locator("#taskList")).toContainText("Kaas");
  await expect(page.locator("#taskList")).toContainText("Kaas", { timeout: 15_000 }); // ververst vanzelf
  await sanne.locator("#taskList li", { hasText: "Melk" }).locator("[data-check]").click(); await expect(page.locator("#taskList")).not.toContainText("Melk", { timeout: 15_000 });
  await sanne.locator("#taskListEdit").click(); await expect(sanne.locator("#taskDlg")).toContainText("Deze lijst is van"); 
  await sanne.locator("#taskDlg [data-stop]").click(); await expect(sanne.locator("#taskList")).toContainText("Geen open taken"); await expect(page.locator("#taskList")).toContainText("Kaas");
});

test("een lijst en een notitie om alleen te bekijken, en een notitie waar je samen in schrijft", async ({ page }) => {
  const auth = { "content-type": "application/json" };
  const lijst = await page.evaluate(async (headers) => { const post = async (u: string, b: object) => (await fetch(u, { method: "POST", headers, body: JSON.stringify(b) })).json(); const l = await post("/api/taken/lijsten", { naam: "Klussen" }); await post("/api/taken", { titel: "Schilderen", lijst: l.id }); return l.id as number; }, auth);
  await naar(page, "#taken"); await page.locator("#taskView").selectOption(String(lijst)); await page.locator("#taskListEdit").click(); await page.locator("#taskDlg [data-deel]").click();
  await nodigUit(page, "read", "#taken", "#taskInvites");
  await expect(sanne.locator("#taskList")).toContainText("Geen open taken"); await sanne.locator("#taskView").selectOption(String(lijst)); await expect(sanne.locator("#taskList")).toContainText("Schilderen");
  await expect(sanne.locator("#taskForm")).toBeHidden(); await expect(sanne.locator("#taskList [data-check]")).toBeDisabled();
  await sanne.locator("#taskList [data-open]").click(); await expect(sanne.locator("#taskDlg")).toContainText("Je mag hier alleen kijken"); await expect(sanne.locator("#taskDlg [name=titel]")).toBeDisabled(); await sanne.locator("#taskDlg [data-close]").click();

  await naar(page, "#notities/nieuw"); await page.locator("#noteTitle").fill("Vakantie"); await page.locator("#noteText").fill("Tent"); await page.locator("#noteText").blur(); await expect(page.locator("#noteState")).toHaveText("Opgeslagen");
  await page.locator("#noteShare").click(); await nodigUit(page, "read", "#notities", "#noteInvites");
  await expect(sanne.locator("#noteList")).toContainText("Van "); await sanne.locator("#noteList [data-id]").click(); await expect(sanne.locator("#noteText")).toHaveValue("Tent"); await expect(sanne.locator("#noteText")).toHaveJSProperty("readOnly", true);
  await expect(sanne.locator("#noteShare")).toBeHidden(); await expect(sanne.locator("#notePin")).toBeHidden();
  // Van kijken naar samen schrijven: opnieuw uitnodigen.
  await page.locator("#noteShare").click(); await page.locator("#gezinDlg [data-weg]").click(); await nodigUit(page, "write", "#notities", "#noteInvites");
  await sanne.locator("#noteList [data-id]").click(); await sanne.locator("#noteText").fill("Tent en haringen"); await sanne.locator("#noteText").blur(); await expect(sanne.locator("#noteState")).toHaveText("Opgeslagen");
  await expect(page.locator("#noteText")).toHaveValue("Tent en haringen", { timeout: 15_000 });
  await sanne.locator("#noteDelete").click(); await expect(sanne.locator("#noteList")).toContainText("Nog geen notities"); await expect(page.locator("#noteText")).toHaveValue("Tent en haringen");
});
