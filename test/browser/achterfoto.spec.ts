/** De foto achter de app, bij een stijl die daarom vraagt: zelf kiezen, met de dag mee, en elke letter te lezen op elke foto. */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { FOTOS } from "../../web/shared/achterfotos.js";
import { slechtOpDePunten } from "../helpers/opdepunten.js";
import { naar, openOp } from "./toestel.js";
import { om, werkdag } from "./werkdag.js";

let dag: Awaited<ReturnType<typeof werkdag>>; const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => { fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); dag = await werkdag(request, page, "panorama"); });
test.afterEach(() => expect(fouten).toEqual([]));
const TELEFOON = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, contextOptions: { reducedMotion: "reduce" } } as const, COMPUTER = { viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: "reduce" } } as const;
const klaar = (page: Page, id: string) => expect(page.locator(`#achterFoto.klaar .af-foto[src*="/${id}"]`)).toBeAttached();

/** Elke stijl met een foto; wat hij met de foto doet staat in `achter`. Een nieuwe doet vanzelf mee. */
const STIJLEN = fs.readdirSync("stijlen", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => JSON.parse(fs.readFileSync(`stijlen/${d.name}/stijl.json`, "utf8"))).filter((s) => s.opbouw?.achter?.startsWith("foto")) as { id: string; opbouw: { achter: string } }[];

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
  test("elke stijl doet iets anders met de foto: achter alles, als omslag, donker, in een vak of in één kleur", async ({ page }) => {
    const hoe: Record<string, unknown> = {}; await dag.zet("thema", { foto: "sherburne" }); await openOp(page, "vandaag");
    for (const { id } of STIJLEN) {
      await dag.zet("thema", { skin: id }); await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-skin", id); await klaar(page, "sherburne");
      hoe[id] = await page.evaluate(() => { const f = document.querySelector<HTMLElement>("#achterFoto")!, r = f.getBoundingClientRect(); return [f.dataset.soort, r.height >= innerHeight ? "heel" : "deel", f.parentElement === document.body ? "achter" : "vak"]; });
    }
    expect(hoe).toEqual({ panorama: ["vol", "heel", "achter"], omslag: ["vol", "deel", "achter"], schemer: ["donker", "deel", "achter"], venster: ["vak", "deel", "vak"], duotoon: ["tint", "deel", "achter"] });
    // Van een foto in een vak terug naar een stijl zonder foto, en weer naar een foto achter alles.
    for (const [id, waar] of [["strak", ""], ["venster", "zicht"], ["omslag", "body"]] as const) { await dag.zet("thema", { skin: id }); await page.reload(); if (waar) await klaar(page, "sherburne"); await expect.poll(() => page.evaluate(() => { const f = document.querySelector<HTMLElement>("#achterFoto"); return !f || f.hidden ? "" : f.parentElement!.dataset.stuk ?? f.parentElement!.localName; })).toBe(waar); }
  });
  test("een stijl zonder foto zegt waar het wel kan", async ({ page }) => {
    await dag.zet("thema", { skin: "strak" }); await openOp(page, "meer/foto"); await expect(page.locator("#achterFoto")).toBeHidden(); await expect(page.locator("#meerFoto")).toContainText("Panorama"); await page.getByRole("link", { name: "Panorama bekijken" }).click(); await expect(page).toHaveURL(/#meer\/stijl-panorama$/);
  });
});

/** Panorama krijgt ze allemaal. De andere stijlen de moeilijkste: heel licht, scherpe randen, druk, en puntjes licht in het donker. FOTOS=alle neemt ze overal. */
const MOEILIJK = ["duin", "pastelzee", "sherburne", "aarde"], fotosVan = (stijl: string) => FOTOS.filter((f) => stijl === "panorama" || process.env.FOTOS === "alle" || MOEILIJK.includes(f.id));
for (const { id: stijl } of STIJLEN) for (const [waar, toestel] of [["telefoon", TELEFOON], ["computer", COMPUTER]] as const) for (const stand of ["light", "dark"] as const) test.describe(`${stijl}, ${waar}, ${stand}`, () => {
  test.use({ ...toestel, colorScheme: stand });
  test("elke letter is te lezen, op elke foto", async ({ page }) => {
    test.setTimeout(120_000); await dag.zet("thema", { skin: stijl }); if (stand === "light") await page.addInitScript(() => localStorage.setItem("eigen-weergave", JSON.stringify({ thema: "licht" }))); await openOp(page, "vandaag"); const mis: string[] = [];
    for (const { id } of fotosVan(stijl)) {
      await dag.zet("thema", { foto: id }); await page.reload(); await klaar(page, id); await expect(page.locator("#tab-vandaag .opbouw")).toContainText("Offerte De Vries");
      mis.push(...(await slechtOpDePunten(page, "#app", 2)).map((m) => `${id}: ${m}`));
    }
    for (const scherm of ["mail", "agenda", "meer"]) { await naar(page, `#${scherm}`); await expect(page.locator(`#tab-${scherm}`)).toBeVisible(); mis.push(...(await slechtOpDePunten(page, "#app", 2)).map((m) => `${scherm}: ${m}`)); }
    expect(mis).toEqual([]);
  });
});
