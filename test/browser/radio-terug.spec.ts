import { test, expect } from "@playwright/test";
test("live radio: pauzeren, terugspoelen en weer naar live; lukt het via de cloud niet, dan speelt hij rechtstreeks", async ({ page, request, context }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, { basis } = await (await request.post("/__test/luisteren")).json();
  await request.put("/api/uitbreidingen/radio", { headers, data: { aan: true } });
  const z = await (await request.post("/api/radio", { headers, data: { naam: "Radio Echt", url: `${basis}/live.mp3`, favoriet: true } })).json();
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.addInitScript(() => { const A = window.Audio; (window as any).Audio = function () { return ((window as any).geluid = new A()); }; });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "deel/radio"; }); await page.locator(".radio-tegel").click(); await expect(page.locator(".radio-tegel.speelt")).toBeVisible();
  const plek = () => page.evaluate(() => (window as any).geluid.currentTime as number); await expect.poll(plek).toBeGreaterThan(1);
  await page.locator(".speler-open").click(); const dlg = page.locator("#spelerDlg"), schuif = dlg.locator("[name=plek]"); await expect(schuif).toBeVisible();
  await expect.poll(async () => Number(await schuif.getAttribute("max"))).toBeGreaterThan(35);
  // Vooruit tot live, en dan 15 seconden terug.
  await dlg.locator('[data-doe="live"]').click(); await expect.poll(plek).toBeGreaterThan(30); await expect(dlg.locator("[data-plek]")).toHaveText("Live"); const live = await plek();
  await dlg.locator('[data-doe="terug"]').click(); await expect.poll(plek).toBeLessThan(live - 8); await expect(dlg.locator("[data-plek]")).toContainText("terug"); const terug = await plek(); await expect.poll(plek).toBeGreaterThan(terug + 0.7);
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/radio-terug.png` });
  // Pauze: de opname loopt door, en je gaat verder waar je was.
  await dlg.locator('[data-doe="speel"]').click(); const stil = await plek(), eind = Number(await schuif.getAttribute("max")); await page.waitForTimeout(1500); expect(await plek()).toBe(stil);
  await dlg.locator('[data-doe="speel"]').click(); await expect.poll(plek).toBeGreaterThan(stil + 0.5); expect(await plek()).toBeLessThan(stil + 6); await expect.poll(async () => Number(await schuif.getAttribute("max"))).toBeGreaterThan(eind + 3);
  // Helemaal terug naar het begin: ook wat de browser zelf al weggooide, speelt weer.
  await schuif.evaluate((i: HTMLInputElement) => { i.value = i.min; i.dispatchEvent(new Event("change", { bubbles: true })); }); await expect.poll(plek).toBeLessThan(5); const b = await plek(); await expect.poll(plek).toBeGreaterThan(b + 0.7);
  await page.goBack(); await page.locator('#spelerBalk [data-doe="dicht"]').click(); await expect(page.locator("#spelerBalk")).toBeHidden();
  await context.route(`**/api/radio/${z.id}/stroom`, (r) => r.fulfill({ status: 502, json: { error: "nee" } }));
  await page.locator(".radio-tegel").click(); await expect.poll(() => page.evaluate(() => (window as any).geluid.src)).toContain("live.mp3");
  expect(fouten).toEqual([]);
});
