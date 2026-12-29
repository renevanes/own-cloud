import { test, expect, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { naar, openOp, past } from "./toestel.js";
// Een stijl uit de winkel: op de plank zien, ophalen en gebruiken, bijwerken, en wat er staat als de winkel niet antwoordt.

let kop: { authorization: string };
const uit = (page: Page) => page.evaluate(() => ({ skin: document.documentElement.dataset.skin, proef: getComputedStyle(document.documentElement).getPropertyValue("--proef").trim() }));
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });
test.beforeEach(async ({ page, request }) => { await page.addInitScript(volgLaden); kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; });
test.afterEach(async ({ request }) => { await request.post("/__test/stijlwinkel", { data: { versie: null } }); await request.put("/api/beleid", { headers: kop, data: { id: "stijlen-bijwerken", stand: "vrij" } }); });

test("een stijl uit de winkel ophalen, gebruiken en bijwerken", async ({ page, request }) => {
  await request.post("/__test/stijlwinkel", { data: { versie: 1 } }); await request.put("/api/beleid", { headers: kop, data: { id: "stijlen-bijwerken", stand: "verplicht", waarde: false } });
  await openOp(page, "meer/stijlen"); const tegel = page.locator('a[href="#meer/stijl-proef"]'); await expect(tegel).toContainText("Proefstijl");
  await tegel.scrollIntoViewIfNeeded(); await expect.poll(() => tegel.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(300); await past(page, "plank");
  // Komt de lijst nog eens binnen en is er niets anders, dan blijft de tegel dezelfde: hij verdwijnt niet onder je vinger.
  await tegel.evaluate((el) => { (window as any).tegel = el; dispatchEvent(new Event("stijl")); }); expect(await page.evaluate(() => (window as any).tegel.isConnected)).toBe(true);
  await tegel.click(); const vak = page.locator("#meerStijlen"); await expect(vak).toContainText("Versie 1."); await expect(vak).toContainText("Je cloud haalt hem op zodra je hem kiest."); await past(page, "nog in de winkel");
  await vak.locator("[data-gebruik]").click(); await expect(vak.locator(".stijl-aan")).toBeVisible(); await expect(page.locator("#melding")).toContainText("Proefstijl staat aan"); await expect.poll(() => uit(page)).toEqual({ skin: "proef", proef: "1" });
  await expect(vak).not.toContainText("haalt hem op"); await page.reload(); await expect.poll(() => uit(page)).toEqual({ skin: "proef", proef: "1" });
  await request.post("/__test/stijlwinkel", { data: { versie: 2, nieuw: "De knoppen zijn ronder." } });
  await naar(page, "meer/stijlen"); await naar(page, "meer/stijl-proef"); await expect(vak).toContainText("Er is een nieuwe versie. De knoppen zijn ronder."); await past(page, "nieuwe versie"); await vak.getByRole("button", { name: "Bijwerken" }).click();
  await expect(vak).toContainText("Versie 2. De knoppen zijn ronder."); await expect.poll(() => uit(page)).toEqual({ skin: "proef", proef: "2" }); await expect(vak.getByRole("button", { name: "Bijwerken" })).toHaveCount(0);
});

test("antwoordt de winkel niet, dan staat er wat je cloud al heeft, en je oude stijl blijft", async ({ page, request }) => {
  await request.post("/__test/stijlwinkel", { data: { versie: 1 } }); await openOp(page, "meer/stijl-proef"); const vak = page.locator("#meerStijlen"); await expect(vak.locator("[data-gebruik]")).toBeVisible();
  await request.post("/__test/stijlwinkel", { data: { versie: 1, stuk: true } }); await vak.locator("[data-gebruik]").click();
  await expect(page.locator("#melding")).toContainText("De winkel met stijlen is nu niet te bereiken"); expect((await uit(page)).skin).toBeUndefined();
  await naar(page, "meer/stijlen"); await expect(vak).toContainText("Nieuwe stijlen zijn nu niet op te halen."); await expect(page.locator('a[href="#meer/stijl-atlas"]')).toBeVisible(); await past(page, "winkel dicht");
});
