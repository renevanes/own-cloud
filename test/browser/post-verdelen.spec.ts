import { test, expect, type Page } from "@playwright/test";

const errors: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
  await page.goto("/#mail"); await page.reload(); await expect(page.locator("#app")).toBeVisible();
}
const post = (page: Page, url: string, body: object) => page.evaluate(async ([u, b]) => { const r = await fetch(u as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [url, body] as const);

test("gedeelde post: iemand kiezen, een notitie erbij en afhandelen; je eigen postvak blijft zoals het was", async ({ page, browser, request }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 800 }); await login(page);
  await page.locator("#messages li").first().click(); await expect(page.locator("#reader h2")).toBeVisible(); await expect(page.locator("#teamBalk")).toHaveCount(0); await expect(page.locator("#teamKeuze")).toBeHidden();
  const { user } = await post(page, "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  const vak = (await post(page, "/api/postvakken", { name: "Info", localpart: "info", members: [1, user.id] })).id;
  await request.post("/__test/mail", { data: { subject: "Offerte dak", to: "info@browser.test" } });
  await page.reload(); await page.locator("#messages li", { hasText: "Offerte dak" }).click();
  await page.locator("#teamBalk select").selectOption({ label: "Sanne" }); await expect(page.locator("#messages li", { hasText: "Offerte dak" })).toContainText("Sanne");
  await page.locator("#teamBalk [data-notities]").click(); await page.locator("#teamDlg textarea").fill("Bel eerst <b>even</b>"); await page.locator("#teamDlg button.primary").click();
  await expect(page.locator("#teamDlg .reacties")).toContainText("Bel eerst <b>even</b>"); await page.locator("#teamDlg [data-close]").click(); await expect(page.locator("#teamBalk")).toContainText("Notities (1)");

  const sanne = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne");
  await sanne.locator(`#postvakBalk [data-postvak="${vak}"]`).click(); await expect(sanne.locator("#teamKeuze")).toBeVisible();
  await sanne.locator('[data-team="niemand"]').click(); await expect(sanne.locator("#messages")).toContainText("Geen berichten");
  await sanne.locator('[data-team="mij"]').click(); await expect(sanne.locator("#messages")).toContainText("Voor jou");
  await sanne.locator("#messages li", { hasText: "Offerte dak" }).click(); await expect(sanne.locator("#teamBalk select option:checked")).toHaveText("Ik doe dit");
  expect(await sanne.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await sanne.locator("#teamBalk [data-klaar]").click(); await expect(sanne.locator("#teamBalk [data-klaar]")).toHaveText("Afgehandeld");
  await sanne.locator('#reader [data-act="back"]').click(); await expect(sanne.locator("#messages")).toContainText("Geen berichten");
  await sanne.locator('[data-team="klaar"]').click(); await expect(sanne.locator("#messages")).toContainText("Klaar"); await expect(sanne.locator("#messages")).toContainText("Offerte dak");
  await sanne.context().close(); expect(errors).toEqual([]);
});
