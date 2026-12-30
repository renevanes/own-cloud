/** De voorkant: het inlogscherm in je eigen stijl en thema, met een foto en een groet die je altijd kunt lezen (web/features/voorkant.js). */
import { test, expect, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { slechtOpDePunten } from "../helpers/opdepunten.js";
import { naar, openOp, past } from "./toestel.js";
import { om, werkdag } from "./werkdag.js";

let dag: Awaited<ReturnType<typeof werkdag>>; const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => { fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden); dag = await werkdag(request, page, "strak"); });
test.afterEach(() => expect(fouten).toEqual([]));
const TELEFOON = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, contextOptions: { reducedMotion: "reduce" } } as const, COMPUTER = { viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: "reduce" } } as const;
const beeld = (page: Page) => page.locator("#login .vk-beeld img"), staat = (page: Page, id: string) => expect(page.locator(`#login .vk-beeld img.klaar[src*="/${id}"]`)).toBeAttached();
/** Uitgelogd terug op het inlogscherm, met wat dit apparaat van de vorige keer weet. */
const weer = async (page: Page) => { await page.context().clearCookies(); await page.reload(); await expect(page.locator("#login")).toBeVisible(); };
/** Eerst een keer binnen met deze stijl, dan het inlogscherm. */
const met = async (page: Page, thema: object) => { await dag.zet("thema", { skin: null, thema: null, foto: null, voorkant: null, ...thema }); await openOp(page, "vandaag"); await expect.poll(() => page.evaluate(() => !!localStorage.getItem("eigen-stijl"))).toBe(true); await weer(page); };

const STIJLEN = [["gewoon", {}, "kleur"], ["glas in zand", { skin: "glas", thema: "zand" }, "kleur"], ["panorama", { skin: "panorama" }, "foto"], ["schemer", { skin: "schemer" }, "donker"], ["duotoon in bes", { skin: "duotoon", thema: "bes" }, "kleur"], ["hoog contrast met een gewone foto", { thema: "contrast", voorkant: "foto" }, "foto"], ["strip zonder foto", { skin: "strip", voorkant: "geen" }, "geen"]] as const;

for (const [naam, toestel, stijlen] of [["telefoon", TELEFOON, STIJLEN], ["computer", COMPUTER, STIJLEN.slice(0, 4)]] as const) test.describe(naam, () => {
  test.use(toestel);
  for (const [stijl, thema, hoe] of stijlen) test(`${stijl}: op elk uur is alles te lezen, en het past`, async ({ page }) => {
    await met(page, thema); await expect(page.locator("#login")).toHaveAttribute("data-hoe", hoe); let vorige = "";
    for (const kleur of ["light", "dark"] as const) for (const [uur, groet] of hoe === "geen" ? [[10, "Goedemorgen"]] as const : [[3, "Goedenacht"], [7, "Goedemorgen"], [13, "Goedemiddag"], [19, "Goedenavond"]] as const) {
      await page.clock.setFixedTime(om(0, uur)); await page.emulateMedia({ colorScheme: kleur }); await page.evaluate(() => window.dispatchEvent(new Event("resize"))); await expect(page.locator("#login .vk-groet p")).toHaveText(groet);
      if (hoe !== "geen") { await expect(beeld(page)).not.toHaveAttribute("src", vorige); await expect(page.locator("#login .vk-beeld img.klaar")).toBeAttached(); vorige = (await beeld(page).getAttribute("src"))!; }
      expect(await slechtOpDePunten(page, "#login", hoe === "geen" ? 0 : 1.6), `${uur} uur, ${kleur}`).toEqual([]);
    }
    await past(page, stijl);
  });
});

test.describe("op de telefoon", () => {
  test.use(TELEFOON);
  test("een nieuw apparaat krijgt een landschap in groen; op een klein scherm blijven de velden bereikbaar", async ({ page }) => {
    await page.goto("/"); await staat(page, "sherburne"); await expect(page.locator("#login")).toHaveAttribute("data-hoe", "kleur"); await expect(page.locator("#login .vk-groet")).toContainText("Goedemorgen");
    for (const [breed, hoog] of [[320, 568], [360, 420], [844, 390]] as const) { await page.setViewportSize({ width: breed, height: hoog }); for (const veld of ["#password", "#loginForm button.primary"]) { await page.locator(veld).scrollIntoViewIfNeeded(); await expect(page.locator(veld)).toBeInViewport({ ratio: 1 }); } await past(page, `${breed} bij ${hoog}`); }
  });
  test("de groet en de foto lopen mee met de dag, ook als het scherm open blijft staan", async ({ page }) => {
    await page.goto("/"); await staat(page, "sherburne"); await page.clock.setFixedTime(om(0, 19)); await page.evaluate(() => window.dispatchEvent(new Event("resize"))); await staat(page, "duin"); await expect(page.locator("#login .vk-groet p")).toHaveText("Goedenavond");
  });
  test("zelf kiezen bij Thema en stijl: gewone kleuren, geen foto, of weer vanzelf", async ({ page }) => {
    await openOp(page, "instellingen/thema"); const keuze = page.locator("select[name=voorkant]"), kies = async (waarde: string) => { await naar(page, "#instellingen/thema"); await page.locator("details", { has: keuze }).last().evaluate((d) => { (d as HTMLDetailsElement).open = true; }); const bewaard = page.waitForResponse((r) => r.url().endsWith("/api/settings/thema") && r.request().method() === "PUT"); await keuze.selectOption(waarde); expect((await bewaard).ok()).toBe(true); };
    await kies("foto"); await weer(page); await expect(page.locator("#login")).toHaveAttribute("data-hoe", "foto"); await staat(page, "sherburne");
    await openOp(page, "instellingen/thema"); await expect(keuze).toHaveValue("foto"); await kies("geen"); await weer(page); await expect(page.locator("#login")).toHaveAttribute("data-hoe", "geen"); await expect(beeld(page)).toBeHidden(); await expect(page.locator("#login .vk-groet p")).toBeVisible();
    await openOp(page, "instellingen/thema"); await kies("thema"); await weer(page); await expect(page.locator("#login")).toHaveAttribute("data-hoe", "kleur");
  });
  test("je eigen foto staat nooit op het inlogscherm: dan komt er een van ons", async ({ page }) => {
    const sharp = (await import("sharp")).default, foto = await sharp({ create: { width: 900, height: 1600, channels: 3, background: "#7a3c1e" } }).webp().toBuffer();
    await dag.zet("thema", { skin: "panorama" }); await openOp(page, "meer/foto"); const klaar = page.waitForResponse((r) => r.url().endsWith("/api/achterfoto") && r.request().method() === "PUT"); await page.locator("#meerFoto input[type=file]").setInputFiles({ name: "thuis.webp", mimeType: "image/webp", buffer: foto }); expect((await klaar).ok()).toBe(true);
    await expect(page.locator('#achterFoto.klaar .af-foto[src*="/api/achterfoto/"]')).toBeAttached();
    // Eerst helemaal weg: het keuzescherm haalt zijn kleine plaatje soms nog op, en dat is geen vraag van het inlogscherm.
    await page.context().clearCookies(); await page.goto("about:blank"); const gevraagd: string[] = []; page.on("request", (r) => { if (r.url().includes("/api/achterfoto")) gevraagd.push(r.url()); });
    await page.goto("/"); await expect(page.locator("#login")).toBeVisible(); await staat(page, "matterhorn"); expect(await page.evaluate(() => localStorage.getItem("eigen-stijl"))).not.toContain("eigen\""); expect(gevraagd).toEqual([]);
  });
  test("de app krijgt de foto en de kleuren mee voor het slot en het openen", async ({ page }) => {
    await page.addInitScript(() => { const w = window as any; w.EigenPhone = { info: () => "null", thema: (t: string) => { w.thema = t; }, rand: () => {}, randOnder: () => {} }; });
    const thema = () => page.evaluate(() => (window as any).thema as string | undefined), voorkant = async () => JSON.parse((await thema()) || "{}").voorkant;
    await openOp(page, "vandaag"); await expect.poll(thema).toBe(""); // niets gekozen: dan doet de app wat hij zelf al weet
    await dag.zet("thema", { voorkant: "geen" }); await page.reload(); await expect.poll(voorkant).toMatchObject({ hoe: "geen" }); expect(Object.keys(JSON.parse((await thema())!))).toEqual(["voorkant"]);
    await dag.zet("thema", { skin: "duotoon", thema: "bes", foto: "nevelberg", voorkant: null }); await page.reload(); await expect.poll(voorkant).toEqual({ hoe: "kleur", fotos: { ochtend: "nevelberg", dag: "nevelberg", avond: "nevelberg", nacht: "nevelberg" }, tint: [expect.stringMatching(/^#[0-9a-f]{6}$/), expect.stringMatching(/^#[0-9a-f]{6}$/)] }); expect((await thema())!.length).toBeLessThan(8000);
  });
});
