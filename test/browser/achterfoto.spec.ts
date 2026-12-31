/** De foto achter de app, bij een stijl die daarom vraagt: zelf kiezen, met de dag mee, en elke letter te lezen op elke foto. */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { FOTOS } from "../../web/shared/achterfotos.js";
import { volgLaden } from "../helpers/kaders.js";
import { slechtOpDePunten } from "../helpers/opdepunten.js";
import { naar, openOp, past, staatEr } from "./toestel.js";
import { om, werkdag } from "./werkdag.js";

let dag: Awaited<ReturnType<typeof werkdag>>; const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => { fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); dag = await werkdag(request, page, "panorama"); });
test.afterEach(() => expect(fouten).toEqual([]));
const TELEFOON = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, contextOptions: { reducedMotion: "reduce" } } as const, COMPUTER = { viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: "reduce" } } as const;
const klaar = (page: Page, id: string) => expect(page.locator(`#achterFoto.klaar .af-foto[src*="/${id}"]`)).toBeAttached();
/** Een foto als bestand, zoals iemand hem op zijn toestel heeft; en: hij staat er, van het adres dat alleen van jou is. */
const foto = (id: string) => `web/beelden/achterfotos/${id}.webp`, eigenKlaar = (page: Page) => klaar(page, "api/achterfoto/tel?v=");

/** Elke stijl met een foto; wat hij met de foto doet staat in `achter`. Een nieuwe doet vanzelf mee. */
const STIJLEN = fs.readdirSync("stijlen", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => JSON.parse(fs.readFileSync(`stijlen/${d.name}/stijl.json`, "utf8"))).filter((s) => s.opbouw?.achter?.startsWith("foto")) as { id: string; opbouw: { achter: string } }[];

test.describe("kiezen", () => {
  test.use(TELEFOON);
  test("elf foto's, of een die met de dag meeloopt; de kleur van de knoppen gaat mee", async ({ page }) => {
    await openOp(page, "meer"); await page.locator(".meer-stijl").getByRole("link", { name: "Foto kiezen" }).click(); const plank = page.locator("#meerFoto"); await expect(plank.getByRole("button")).toHaveCount(FOTOS.length + 2);
    await expect(plank.getByRole("button", { name: "Met de dag mee" })).toHaveAttribute("aria-pressed", "true"); await klaar(page, "matterhorn");
    const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--accent")), eerst = await accent();
    await plank.getByRole("button", { name: "Duin" }).click(); await klaar(page, "duin"); await expect(plank.getByRole("button", { name: "Duin" })).toHaveAttribute("aria-pressed", "true"); await expect(plank.getByRole("button", { name: "Duin" })).toBeFocused(); expect(await accent()).not.toBe(eerst);
    await plank.getByRole("button", { name: "Nevel" }).click(); await klaar(page, "nevelberg"); await expect(page.locator("#meerFoto")).toContainText("Foto: Matteo Botto. Bijgesneden, CC BY-SA 4.0.");
    // Blijft staan, ook na het verversen en bij een ander thema.
    await dag.zet("thema", { thema: "bos" }); await page.reload(); await klaar(page, "nevelberg");
    await page.locator("#meerFoto").getByRole("button", { name: "Met de dag mee" }).click(); await klaar(page, "matterhorn"); for (const [uur, id] of [[7, "stenenmeer"], [19, "avondrood"], [22, "sterrennacht"]] as const) { await page.clock.setFixedTime(om(0, uur)); await page.reload(); await klaar(page, id); }
  });
  test("in de Android-app loopt de foto door achter de statusbalk en onderaan", async ({ page }) => {
    await page.addInitScript(() => { const w = window as any; w.randen = {}; w.EigenPhone = { info: () => "null", thema: () => {}, rand: (k: string) => { w.randen.boven = k; }, randOnder: (k: string) => { w.randen.onder = k; } }; });
    await openOp(page, "vandaag"); await klaar(page, "matterhorn"); const randen = () => page.evaluate(() => (window as any).randen); await expect.poll(randen).toEqual({ boven: expect.stringMatching(/^#[0-9a-f]{6}$/), onder: expect.stringMatching(/^#[0-9a-f]{6}$/) });
    const { boven } = await randen() as { boven: string }, blauw = parseInt(boven.slice(5), 16), rood = parseInt(boven.slice(1, 3), 16); expect(blauw).toBeGreaterThan(rood + 30); // de lucht boven de berg
    await naar(page, "#mail"); await expect.poll(randen).toEqual({ boven: expect.stringMatching(/^#/), onder: expect.stringMatching(/^#/) }); await dag.zet("thema", { skin: "strak" }); await page.reload(); await expect(page.locator("html")).not.toHaveAttribute("data-skin", "panorama"); await expect.poll(randen).toEqual({ boven: "", onder: "" });
  });
  test("de foto blijft op het toestel, dus hij is er ook zonder verbinding", async ({ page, context }) => {
    await openOp(page, "vandaag"); await klaar(page, "matterhorn"); await page.waitForFunction(() => !!navigator.serviceWorker.controller); await page.reload(); await klaar(page, "matterhorn");
    await expect.poll(() => page.evaluate(async () => (await (await caches.open("eigen-achterfoto")).keys()).map((k) => new URL(k.url).pathname))).toEqual(["/beelden/achterfotos/matterhorn-tel.webp"]);
    await context.setOffline(true); expect(await page.evaluate(async () => (await fetch("/beelden/achterfotos/matterhorn-tel.webp")).ok)).toBe(true);
  });
  test("elke stijl doet iets anders met de foto: achter alles, als omslag, donker, in een vak of in één kleur", async ({ page }) => {
    const hoe: Record<string, string[]> = { panorama: ["vol", "heel", "achter"], omslag: ["vol", "deel", "achter"], schemer: ["donker", "deel", "achter"], venster: ["vak", "deel", "vak"], duotoon: ["tint", "deel", "achter"] };
    expect(STIJLEN.map((s) => s.id).sort()).toEqual(Object.keys(hoe).sort()); await dag.zet("thema", { foto: "sherburne" }); await openOp(page, "vandaag");
    for (const { id } of STIJLEN) {
      await dag.zet("thema", { skin: id }); await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-skin", id); await klaar(page, "sherburne");
      // De opmaak van een nieuwe stijl komt iets na zijn naam binnen; tot dan heeft de foto nog zijn oude maat.
      await expect.poll(() => page.evaluate(() => { const f = document.querySelector<HTMLElement>("#achterFoto")!, r = f.getBoundingClientRect(); return [f.dataset.soort, r.height >= innerHeight ? "heel" : "deel", f.parentElement === document.body ? "achter" : "vak"]; }), id).toEqual(hoe[id]);
    }
    // Van een foto in een vak terug naar een stijl zonder foto, en weer naar een foto achter alles.
    for (const [id, waar] of [["strak", ""], ["venster", "zicht"], ["omslag", "body"]] as const) { await dag.zet("thema", { skin: id }); await page.reload(); if (waar) await klaar(page, "sherburne"); await expect.poll(() => page.evaluate(() => { const f = document.querySelector<HTMLElement>("#achterFoto"); return !f || f.hidden ? "" : f.parentElement!.dataset.stuk ?? f.parentElement!.localName; })).toBe(waar); }
  });
  test("een eigen foto: kiezen van je toestel, een andere nemen en weer weghalen", async ({ page }) => {
    await page.addInitScript(volgLaden); await openOp(page, "meer/foto"); const plank = page.locator("#meerFoto"), kies = async (id: string) => { const antwoord = page.waitForResponse((r) => r.url().endsWith("/api/achterfoto") && r.request().method() === "PUT"); await plank.locator("input[type=file]").setInputFiles(foto(id)); expect((await antwoord).ok()).toBe(true); };
    const [venster] = await Promise.all([page.waitForEvent("filechooser"), plank.getByRole("button", { name: "Een eigen foto" }).click()]); expect(venster.isMultiple()).toBe(false);
    await kies("duin"); const eigen = plank.getByRole("button", { name: "Je eigen foto" }); await expect(eigen).toHaveAttribute("aria-pressed", "true"); await expect(eigen).toBeFocused(); await eigenKlaar(page); await expect(page.locator("#app")).toHaveAttribute("data-foto", "inkt"); await expect(plank).toContainText("Alleen jij ziet deze foto."); await past(page, "Foto kiezen, met een eigen foto");
    // Blijft na het verversen, en een van ons kiezen gooit hem niet weg.
    await page.reload(); await eigenKlaar(page); await plank.getByRole("button", { name: "Matterhorn" }).click(); await klaar(page, "matterhorn"); await expect(plank.getByRole("button", { name: "Weghalen" })).toHaveCount(0); await eigen.click(); await eigenKlaar(page);
    // Een donkere erna: de letters worden wit.
    const eerst = await page.locator("#achterFoto .af-foto").getAttribute("src"); await kies("sterrennacht"); await expect(page.locator("#app")).toHaveAttribute("data-foto", "wit"); await eigenKlaar(page); expect(await page.locator("#achterFoto .af-foto").getAttribute("src")).not.toBe(eerst);
    await plank.getByRole("button", { name: "Weghalen" }).click(); await klaar(page, "matterhorn"); await expect(plank.getByRole("button", { name: "Een eigen foto" })).toBeVisible(); await expect(plank.getByRole("button", { name: "Met de dag mee" })).toHaveAttribute("aria-pressed", "true");
    // Iets wat geen foto is: een zin waarom, en alles blijft zoals het was.
    await plank.locator("input[type=file]").setInputFiles({ name: "brief.txt", mimeType: "text/plain", buffer: Buffer.from("geen foto") }); await expect(page.locator("#melding")).toContainText("Deze foto kan je cloud niet lezen."); await expect(plank.getByRole("button", { name: "Een eigen foto" })).toBeVisible();
  });
  test("een eigen foto staat op slot op het toestel, en is er dan ook zonder verbinding", async ({ page, context, request }) => {
    expect((await request.put("/api/achterfoto", { headers: { ...dag.kop, "content-type": "application/octet-stream" }, data: fs.readFileSync(foto("quiraing")) })).ok()).toBe(true); await dag.zet("thema", { foto: "eigen" }); await openOp(page, "vandaag"); await eigenKlaar(page); await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await naar(page, "#instellingen/offline"); await page.locator("#offlineForm button.primary").click(); await expect(page.locator("#offlineMessage")).toContainText("Ingeschakeld"); await naar(page, "#vandaag"); await page.reload(); await eigenKlaar(page); await expect.poll(() => staatEr(page, /\/api\/achterfoto\/tel\?v=\d+$/)).toBe(true); expect(await page.evaluate(async () => { for (const naam of await caches.keys()) for (const k of await (await caches.open(naam)).keys()) if (k.url.includes("/api/achterfoto")) return k.url; return ""; })).toBe("");
    await context.setOffline(true); await page.reload(); await eigenKlaar(page); await context.setOffline(false);
    // Bewaard is bewaard: hij komt niet elke keer opnieuw over de lijn.
    let keer = 0; await context.route("**/api/achterfoto/**", (r) => { keer++; return r.continue(); }); await page.reload(); await eigenKlaar(page); expect(keer).toBe(0);
  });
  test("een foto uit Foto's achter de app, met ongedaan maken; zonder fotostijl staat hij klaar", async ({ page }) => {
    await page.addInitScript(volgLaden); await dag.zet("thema", { foto: "duin" }); await openOp(page, "fotos"); await page.locator("#uploadInput").setInputFiles(foto("avondrood")); const open = async () => { await page.locator("#photoGrid .ph").first().click(); await page.getByRole("button", { name: "Gegevens van de foto" }).click(); await expect(page.getByRole("button", { name: "Achter de app" })).toBeVisible(); await past(page, "de gegevens van een foto"); await page.getByRole("button", { name: "Achter de app" }).click(); };
    await open(); const melding = page.locator("#melding"); await expect(melding).toContainText("Deze foto staat nu achter de app."); await expect(page.locator("#photoDlg")).toBeHidden(); await eigenKlaar(page); await melding.getByRole("button", { name: "Ongedaan maken" }).click(); await klaar(page, "duin");
    await dag.zet("thema", { skin: "strak" }); await page.goto("/#fotos"); await page.reload(); await open(); await expect(melding).toContainText("Je foto staat klaar."); await melding.getByRole("button", { name: "Stijl kiezen" }).click(); await expect(page).toHaveURL(/#meer\/stijlen$/);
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
