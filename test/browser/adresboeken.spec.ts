import { test, expect, type Page } from "@playwright/test";

const errors: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => void d.accept());
  await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
let sanne: Page;
test.beforeEach(async ({ request, page, browser }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page);
  await page.evaluate(async () => { const r = await fetch("/api/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }) }); if (!r.ok) throw new Error(await r.text()); });
  sanne = await (await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne");
});
test.afterEach(async () => { await sanne.context().close(); expect(errors).toEqual([]); });
async function nodigUit(page: Page, recht: string) {
  await page.locator("#contactGroepen [data-boek-meer]").click(); await page.locator("#adresboekDlg [data-deel]").click();
  const dlg = page.locator("#gezinDlg"); await dlg.locator("[name=role]").selectOption(recht); await dlg.getByText("Uitnodigen").click(); await expect(dlg).toContainText("nog niet aangenomen"); await dlg.locator("[data-close]").first().click();
  await naar(sanne, "#contacten"); await sanne.locator("#contactInvites [data-ja]").click(); await expect(sanne.locator("#contactInvites")).toBeEmpty();
}

test("een adresboek maken, delen, samen bijhouden en ermee stoppen", async ({ page }) => {
  await naar(page, "#contacten"); await page.locator("#contactGroepen [data-boek-nieuw]").click(); await page.locator("#adresboekDlg [name=naam]").fill("Gezin"); await page.locator("#adresboekDlg button.primary").click();
  await expect(page.locator('#contactGroepen [aria-pressed="true"]')).toContainText("Gezin");
  await page.locator(".contact-bar button").click(); await expect(page.locator("#contactForm [name=boek] option:checked")).toHaveText("Gezin");
  await page.locator("#contactForm [name=name]").fill("Huisarts"); await page.locator("#contactForm button.primary").click(); await expect(page.locator("#contactList")).toContainText("Huisarts"); expect(await past(page)).toBe(true);
  await nodigUit(page, "write");
  await expect(sanne.locator("#contactList")).toContainText("Huisarts"); expect(await past(sanne)).toBe(true);
  await sanne.locator("#contactGroepen [data-boek]").click(); await expect(sanne.locator("#contactForm [name=boek] option:checked")).toHaveText("Gezin");
  await sanne.locator("#contactForm [name=name]").fill("Oppas"); await sanne.locator("#contactForm button.primary").click(); await expect(page.locator("#contactList")).toContainText("Oppas", { timeout: 15_000 });
  await sanne.locator("#contactGroepen [data-boek-meer]").click(); await expect(sanne.locator("#adresboekDlg")).toContainText("Dit adresboek is van"); await sanne.locator("#adresboekDlg [data-stop]").click();
  await expect(sanne.locator("#contactList")).not.toContainText("Huisarts"); await expect(sanne.locator("#contactGroepen [data-boek]")).toHaveCount(0); await expect(page.locator("#contactList")).toContainText("Oppas");
});

test("een adresboek om alleen te bekijken, en verwijderen zonder contacten kwijt te raken", async ({ page }) => {
  await page.evaluate(async () => { const post = async (u: string, b: object) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json(); const b = await post("/api/adresboeken", { naam: "Familie" }); await post("/api/contacts", { name: "Oma Riet", phone: "010 1234567", boek: b.id }); });
  await naar(page, "#contacten"); await page.locator("#contactGroepen [data-boek]").click(); await nodigUit(page, "read");
  const rij = sanne.locator("#contactList li", { hasText: "Oma Riet" }); await expect(rij.locator("[data-delete]")).toHaveCount(0); await rij.locator("[data-edit]").click();
  await expect(sanne.locator("#contactForm [name=name]")).toBeDisabled(); await expect(sanne.locator("#contactForm button.primary")).toBeHidden(); await expect(sanne.locator("#contactMessage")).toContainText("alleen bekijken"); await expect(sanne.locator("#contactForm .contact-acties a")).toBeVisible();
  await sanne.locator("#contactForm [type=reset]").click(); await expect(sanne.locator("#contactForm [name=name]")).toBeEnabled(); await expect(sanne.locator("#contactForm button.primary")).toBeVisible();
  await page.locator("#contactGroepen [data-boek-meer]").click(); await page.locator("#adresboekDlg [data-weg]").click();
  await expect(page.locator("#contactGroepen [data-boek]")).toHaveCount(0); await expect(page.locator("#contactList")).toContainText("Oma Riet"); await expect(sanne.locator("#contactList")).not.toContainText("Oma Riet", { timeout: 15_000 });
});
