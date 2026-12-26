import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";

const URL = ADRES;

test("slot op de app: aan of uit, hoe snel hij dichtgaat, en wat er mist zonder schermvergrendeling", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json();
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
  await context.addCookies([{ name: "session", value: token, url: URL }]);
  await context.addInitScript(() => {
    const w = window as any, uit = { on: false, permitted: true, last: 0, count: 0 };
    w.slot = { on: true, kan: true, na: 0 };
    w.EigenPhone = {
      info: () => JSON.stringify({ version: "1.0", backgroundLogin: true, backup: { photos: false }, calendar: uit, notify: { all: true, permitted: true }, updates: { on: false, status: {} }, slot: w.slot }),
      slot: (on: boolean, na: number) => { w.slot = { ...w.slot, on, na }; window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag: "slot" } })); },
    };
  });
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.goto(`${URL}/#instellingen/telefoon`);
  const kop = page.locator("#phoneApp summary", { hasText: "Slot op de app" }); await kop.click();
  const aan = page.locator("[data-slot=aan]"), na = page.locator("[data-slot=na]"), slot = () => page.evaluate(() => (window as any).slot);
  await expect(aan).toBeChecked(); await expect(na).toHaveValue("0");
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/slot.png` });
  await na.selectOption("5"); expect(await slot()).toEqual({ on: true, kan: true, na: 5 }); await expect(na).toHaveValue("5");
  // Uit en weer aan: je keuze blijft staan.
  await page.locator("label.switch", { has: aan }).click(); await expect(na).toHaveCount(0); expect(await slot()).toEqual({ on: false, kan: true, na: 5 });
  await page.locator("label.switch", { has: aan }).click(); await expect(na).toHaveValue("5"); expect(await slot()).toEqual({ on: true, kan: true, na: 5 });
  await page.evaluate(() => { const w = window as any; w.slot.kan = false; w.EigenPhone.slot(true, 5); });
  await expect(page.locator("#phoneApp")).toContainText("nog geen schermvergrendeling"); await expect(na).toHaveCount(0);
  expect(fouten).toEqual([]);
  await context.close();
});
