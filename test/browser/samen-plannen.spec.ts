import { test, expect, type Page } from "@playwright/test";

const errors: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const post = (page: Page, url: string, body: object) => page.evaluate(async ([u, b]) => { const r = await fetch(u as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [url, body] as const);
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));

test("samen plannen: ruimte neerzetten, vrij of bezet delen, een moment zoeken en reserveren", async ({ page, browser, request }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await login(page); await page.goto("/#agenda"); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  await page.locator("#newEvent").click(); await expect(page.locator("#eventDlg")).toBeVisible(); await expect(page.locator(".samen-balk")).toBeHidden(); await page.locator('#eventDlg [value="cancel"]').click();
  await post(page, "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });

  await page.goto("/#instellingen/samenplannen"); const sec = page.locator('.settings-sec[data-sec="samenplannen"]');
  await sec.locator("[data-nieuw]").click(); await page.locator("#samenDlg [name=naam]").fill("Zaal <b>1</b>"); await page.locator("#samenDlg [name=plekken]").fill("8"); await page.locator("#samenDlg button.primary").click();
  await expect(sec.locator("#ruimteLijst")).toContainText("Zaal <b>1</b>"); await expect(sec.locator("#ruimteLijst")).toContainText("8 plekken · vrij");

  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#agenda"); await page.locator("#newEvent").click(); await page.locator("#eventForm [name=title]").fill("Overleg");
  await page.locator(".samen-balk [data-moment]").click(); await page.locator("#samenDlg [data-wie]").click(); await expect(page.locator("#samenDlg .note")).toContainText("Sanne");
  await page.locator("#samenDlg [data-vraag]").click(); await expect(page.locator("#samenDlg [data-vraag]")).toHaveText("Gevraagd");

  const sanne = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne");
  await sanne.goto("/#instellingen/samenplannen"); await sanne.reload(); await sanne.locator("#samenZien").check(); await expect(sanne.locator("[data-nieuw]:visible")).toHaveCount(0);
  await sanne.reload(); await expect(sanne.locator("#samenZien")).toBeChecked(); await sanne.context().close();

  await page.locator("#samenDlg [data-wat]").click(); await expect(page.locator("#samenDlg .note")).toHaveCount(0); expect(await past(page)).toBe(true);
  await page.locator('#samenDlg [data-tab="1"]').click(); await expect(page.locator(".samen-dag")).toContainText("Sanne"); expect(await past(page)).toBe(true);
  await page.locator('#samenDlg [data-tab="0"]').click(); await page.locator("#samenDlg [data-kies]").first().click();
  await expect(page.locator("#eventForm [name=guests]")).toHaveValue("Sanne <sanne@browser.test>"); await expect(page.locator(".samen-balk [data-ruimte]")).toContainText("Zaal"); expect(await past(page)).toBe(true);
  await page.locator('#eventForm button[value="save"]').click(); await expect(page.locator("#eventDlg")).toBeHidden();

  // Hetzelfde moment nog eens: de zaal is dan bezet, en de afspraak staat er wel.
  const start = await page.evaluate(async () => { const nu = Date.now(); return (await (await fetch(`/api/events?from=${nu}&to=${nu + 40 * 864e5}`)).json()).find((e: any) => e.title === "Overleg").start; });
  const id = await page.evaluate(async () => (await (await fetch("/api/ruimtes")).json()).ruimtes[0].id);
  const r = await page.evaluate(async ([s, i]) => { const e = await (await fetch("/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Dubbel", start: s, end: s + 6e5 }) })).json(); return (await fetch(`/api/events/${e.id}/ruimtes`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ruimtes: [i] }) })).status; }, [start, id] as const);
  expect(r).toBe(409); expect(errors).toEqual([]);
});
