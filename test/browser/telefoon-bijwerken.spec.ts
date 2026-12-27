import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";

test.use({ viewport: { width: 360, height: 740 } });

test("bijwerken staat los van meldingen, en zegt wanneer er gekeken is", async ({ page, context, request }) => {
  const { token } = await (await request.post(`${ADRES}/__test/reset`)).json(); await context.addCookies([{ name: "session", value: token, url: ADRES }]);
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.addInitScript(() => {
    const w = window as any; w.gezet = [];
    // Zoals op een telefoon waar meldingen nooit zijn toegestaan.
    w.stand = { version: "1.0", backgroundLogin: true, backup: {}, calendar: {}, contacts: {}, notify: { all: true, permitted: false }, updates: { on: false, status: { auto: true, mobiel: false, canInstall: true, checked: Date.now() } } };
    w.EigenPhone = { info: () => JSON.stringify(w.stand), set: (vlag: string, aan: boolean) => {
      w.gezet.push([vlag, aan]);
      const nee = vlag === "notify" && aan; if (vlag === "updates") w.stand.updates.on = aan; if (vlag === "update.mobiel") w.stand.updates.status.mobiel = aan; if (nee) w.stand.notify.all = false;
      window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag: vlag, denied: nee } }));
    } };
  });
  await page.goto("/#instellingen/telefoon");
  const vak = page.locator("#phoneApp"), vlag = (naam: string) => vak.locator(`[data-flag="${naam}"]`), deel = (naam: string | RegExp) => vak.locator("details.fold", { has: page.locator("summary", { hasText: naam }) }).locator("summary").first();
  await deel(/^\s*App\b/).click(); // niet "Slot op de app"
  await expect(vak).toContainText("Meldingen hoeven hiervoor niet aan"); await expect(vak).toContainText("Laatst gekeken: vandaag"); await expect(vlag("autoInstall")).toHaveCount(0);
  await vlag("updates").check(); await expect(vlag("updates")).toBeChecked();
  await vlag("update.mobiel").check(); await expect(vlag("update.mobiel")).toBeChecked();
  expect(await page.evaluate(() => (window as any).gezet)).toEqual([["updates", true], ["update.mobiel", true]]);
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/bijwerken.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // Zonder toestemming van Android staat de schakelaar uit, en waarom hij niet aan kan zie je pas als je het probeert.
  await expect(deel("Meldingen")).toContainText("Uit"); await deel("Meldingen").click(); await expect(vlag("notify")).not.toBeChecked(); await expect(vak).not.toContainText("Meldingen staan uit voor deze app");
  await vlag("notify").click(); await expect(vak).toContainText("Meldingen staan uit voor deze app"); await expect(vlag("notify")).not.toBeChecked();
  expect(fouten).toEqual([]);
});
