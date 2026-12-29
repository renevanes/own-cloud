/** De foto achter de app, bij een stijl die daarom vraagt: zelf kiezen, met de dag mee, en elke letter te lezen op elke foto. */
import { test, expect, type Page } from "@playwright/test";
import { FOTOS } from "../../web/shared/achterfotos.js";
import { slechtOpDePunten } from "../helpers/opdepunten.js";
import { naar, openOp } from "./toestel.js";
import { om, werkdag } from "./werkdag.js";

let dag: Awaited<ReturnType<typeof werkdag>>; const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => { fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); dag = await werkdag(request, page, "panorama"); });
test.afterEach(() => expect(fouten).toEqual([]));
const TELEFOON = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, contextOptions: { reducedMotion: "reduce" } } as const, COMPUTER = { viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: "reduce" } } as const;
const klaar = (page: Page, id: string) => expect(page.locator(`#achterFoto.klaar .af-foto[src*="/${id}"]`)).toBeAttached();

test.describe("kiezen", () => {
  test.use(TELEFOON);
  test("elf foto's, of een die met de dag meeloopt; de kleur van de knoppen gaat mee", async ({ page }) => {
    await openOp(page, "meer"); await page.locator(".meer-stijl").getByRole("link", { name: "Foto kiezen" }).click(); const plank = page.locator(".foto-plank"); await expect(plank.getByRole("button")).toHaveCount(FOTOS.length + 1);
    await expect(plank.getByRole("button", { name: "Met de dag mee" })).toHaveAttribute("aria-pressed", "true"); await klaar(page, "matterhorn");
    const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--accent")), eerst = await accent();
    await plank.getByRole("button", { name: "Duin" }).click(); await klaar(page, "duin"); await expect(plank.getByRole("button", { name: "Duin" })).toHaveAttribute("aria-pressed", "true"); await expect(plank.getByRole("button", { name: "Duin" })).toBeFocused(); expect(await accent()).not.toBe(eerst);
    await plank.getByRole("button", { name: "Nevel" }).click(); await klaar(page, "nevelberg"); await expect(page.locator("#meerFoto")).toContainText("Foto: Matteo Botto. Bijgesneden, CC BY-SA 4.0.");
    // Blijft staan, ook na het verversen en bij een ander thema.
    await dag.zet("thema", { thema: "bos" }); await page.reload(); await klaar(page, "nevelberg");
    await page.locator(".foto-plank").getByRole("button", { name: "Met de dag mee" }).click(); await klaar(page, "matterhorn"); for (const [uur, id] of [[7, "stenenmeer"], [19, "avondrood"], [22, "sterrennacht"]] as const) { await page.clock.setFixedTime(om(0, uur)); await page.reload(); await klaar(page, id); }
  });
  test("in de Android-app loopt de foto door achter de statusbalk en onderaan", async ({ page }) => {
    await page.addInitScript(() => { const w = window as any; w.randen = {}; w.EigenPhone = { info: () => "null", thema: () => {}, rand: (k: string) => { w.randen.boven = k; }, randOnder: (k: string) => { w.randen.onder = k; } }; });
    await openOp(page, "vandaag"); await klaar(page, "matterhorn"); const randen = () => page.evaluate(() => (window as any).randen); await expect.poll(async () => Object.values(await randen()).every((k) => /^#[0-9a-f]{6}$/.test(k as string))).toBe(true);
    const [boven] = Object.values(await randen()) as string[], blauw = parseInt(boven!.slice(5), 16), rood = parseInt(boven!.slice(1, 3), 16); expect(blauw).toBeGreaterThan(rood + 30); // de lucht boven de berg
    await naar(page, "#mail"); await expect.poll(randen).toEqual({ boven: expect.stringMatching(/^#/), onder: expect.stringMatching(/^#/) }); await dag.zet("thema", { skin: "strak" }); await page.reload(); await expect(page.locator("html")).not.toHaveAttribute("data-skin", "panorama"); await expect.poll(randen).toEqual({ boven: "", onder: "" });
  });
  test("de foto blijft op het toestel, dus hij is er ook zonder verbinding", async ({ page, context }) => {
    await openOp(page, "vandaag"); await klaar(page, "matterhorn"); await page.waitForFunction(() => !!navigator.serviceWorker.controller); await page.reload(); await klaar(page, "matterhorn");
    await expect.poll(() => page.evaluate(async () => (await (await caches.open("eigen-achterfoto")).keys()).map((k) => new URL(k.url).pathname))).toEqual(["/beelden/achterfotos/matterhorn-tel.webp"]);
    await context.setOffline(true); expect(await page.evaluate(async () => (await fetch("/beelden/achterfotos/matterhorn-tel.webp")).ok)).toBe(true);
  });
  test("een stijl zonder foto zegt waar het wel kan", async ({ page }) => {
    await dag.zet("thema", { skin: "strak" }); await openOp(page, "meer/foto"); await expect(page.locator("#achterFoto")).toBeHidden(); await expect(page.locator("#meerFoto")).toContainText("Panorama"); await page.getByRole("link", { name: "Panorama bekijken" }).click(); await expect(page).toHaveURL(/#meer\/stijl-panorama$/);
  });
});

for (const [waar, toestel] of [["telefoon", TELEFOON], ["computer", COMPUTER]] as const) for (const stand of ["light", "dark"] as const) test.describe(`${waar}, ${stand}`, () => {
  test.use({ ...toestel, colorScheme: stand });
  test("elke letter is te lezen, op elke foto", async ({ page }) => {
    test.setTimeout(120_000); await openOp(page, "vandaag"); const mis: string[] = [];
    for (const { id } of FOTOS) {
      await dag.zet("thema", { foto: id }); await page.reload(); await klaar(page, id); await expect(page.locator("[data-stuk=zicht]")).toContainText("Offerte De Vries");
      mis.push(...(await slechtOpDePunten(page, "#app", 2)).map((m) => `${id}: ${m}`));
    }
    await naar(page, "#mail"); await expect(page.locator(".messages li[data-id]").first()).toBeVisible(); mis.push(...(await slechtOpDePunten(page, "#app", 2)).map((m) => `mail: ${m}`));
    expect(mis).toEqual([]);
  });
});
