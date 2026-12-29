import { expect, test } from "@playwright/test";

/** Het tandwiel van het rooster deed niets als je erop tikte voordat het rooster er stond. */
test("het tandwiel werkt ook als het rooster nog laadt", async ({ page, context, request }) => {
  await request.post("/__test/reset"); await page.goto("/");
  await page.evaluate(async () => {
    const stuur = (method: string, url: string, body: object) => fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    await stuur("POST", "/api/login", { password: "browser-test-password" }); await stuur("PUT", "/api/gebruik", { soort: "bedrijf" });
    await stuur("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  });
  let laat = () => {}; const wacht = new Promise<void>((r) => { laat = r; });
  await context.route(/\/api\/rooster(\?.*)?$/, async (r) => { await wacht; await r.continue(); });
  await page.goto("/#deel/rooster"); await page.reload();
  await page.locator("[data-deel=rooster] .ds-tandwiel").click({ timeout: 15_000 }); await expect(page.locator("#roosterDlg")).toBeHidden(); laat();
  await expect(page.locator("#roosterDlg")).toBeVisible();
});
