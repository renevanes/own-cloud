import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { ADRES } from "./adres.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klaargezet } from "./toestel.js";
// Kiezen hoe je je bestanden en foto's ziet: elke weergave past op een smalle telefoon, wordt per toestel onthouden en volgt wat je bij Hoe … werkt koos.
let auth: Record<string, string>, errors: string[];
const LANG = "Jaarverslag van de vereniging van eigenaren van de Burgemeester van der Heijden-Oosterhuisstraat 2026.pdf";
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const zet = async (page: Page, url: string, name: string, buffer: Buffer) => expect((await page.request.post(url, { headers: auth, multipart: { file: { name, mimeType: "application/octet-stream", buffer } } })).ok()).toBe(true);
const foto = (kleur: string, breed: number, hoog: number, dag?: string) => { const s = sharp({ create: { width: breed, height: hoog, channels: 3, background: kleur } }); return (dag ? s.withExif({ IFD2: { DateTimeOriginal: `${dag} 12:00:00` } } as any) : s).jpeg().toBuffer(); };
/** Kiezen met de knop boven de lijst. */
const kies = async (page: Page, knop: string, naam: string) => { await page.locator(knop).click(); await page.locator("dialog:modal").getByRole("button", { name: naam }).click(); await expect(page.locator("dialog:modal")).toHaveCount(0); };
/** Niets buiten zijn kader, ook met langere teksten. */
const past = async (page: Page, wat: string) => expect(await page.evaluate(meet), wat).toEqual([]);

test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden);
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); await page.setViewportSize({ width: 360, height: 740 });
});
test.afterEach(() => expect(errors).toEqual([]));
const open = async (page: Page, hash: string) => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); await naar(page, hash); };

test("bestanden: lijst, compact, tegels en details, elk soort herkenbaar", async ({ page }) => {
  for (const [naam, inhoud] of [[LANG, Buffer.from("pdf")], ["begroting.xlsx", Buffer.alloc(90_000)], ["strand.jpg", await foto("#c8553d", 800, 600)], ["kapot.jpg", Buffer.from("geen foto")]] as const) await zet(page, "/api/bestanden/upload", naam, inhoud);
  await page.request.post("/api/bestanden/map", { headers: auth, data: { naam: "Zomer" } });
  await open(page, "bestanden"); const lijst = page.locator("#fileList"), rij = (n: string) => lijst.locator("li", { hasText: n }), namen = () => lijst.locator(".file-row b").allTextContents(); await expect(rij("begroting.xlsx")).toBeVisible();
  // Een foto laat zichzelf zien; lukt dat niet, dan staat er het gewone icoon.
  await expect.poll(() => rij("strand").locator(".tegel img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(480); await expect(rij("kapot").locator(".tegel svg")).toBeVisible(); await expect(rij("kapot").locator(".tegel img")).toHaveCount(0);
  const tint = (n: string) => rij(n).locator(".tegel").evaluate((el) => getComputedStyle(el).backgroundColor); expect(new Set([await tint("Jaarverslag"), await tint("begroting"), await tint("Zomer")]).size).toBe(3);
  await past(page, "lijst");
  for (const [naam, vorm] of [["Compact", "compact"], ["Tegels", "tegels"], ["Details", "details"]] as const) { await kies(page, "#filesWeergave", naam); await expect(lijst).toHaveAttribute("data-aanzicht", vorm); await expect(page.locator("#filesWeergave")).toHaveAttribute("aria-label", new RegExp(naam)); await past(page, vorm); }
  // Dit toestel onthoudt het; een vaste keuze bij Hoe Bestanden werkt gaat voor en geldt meteen.
  await page.reload(); await expect(lijst).toHaveAttribute("data-aanzicht", "details"); expect((await namen())[0]).toBe("Zomer");
  await page.locator("#kopTandwiel").click(); await page.locator(".settings-sec:not([hidden]) a[href='#instellingen/bestandengedrag']").click();
  const veld = (n: string) => page.locator(`[data-sec=bestandengedrag] [name=${n}]`), klaar = page.locator("[data-sec=bestandengedrag] [role=status]"); await veld("weergave").selectOption("tegels"); await expect(klaar).toHaveText("Opgeslagen.");
  await page.locator("[data-sec=bestandengedrag] summary", { hasText: "Volgorde" }).click(); await veld("mappen").selectOption("tussen"); await expect(klaar).toHaveText("Opgeslagen."); await past(page, "Hoe Bestanden werkt");
  await naar(page, "bestanden"); await expect(lijst).toHaveAttribute("data-aanzicht", "tegels"); await expect.poll(async () => (await namen()).at(-1)).toBe("Zomer");
  // Op een groot scherm sorteer je bij Details met de koppen.
  await page.setViewportSize({ width: 1200, height: 800 }); await page.reload(); await kies(page, "#filesWeergave", "Details"); const kop = (n: string) => lijst.locator(".kolom-kop").getByRole("button", { name: n });
  await kop("Naam").click(); await expect(page.locator("#filesSort")).toHaveValue("naam-af"); await expect.poll(async () => (await namen())[0]).toBe("Zomer"); await kop("Grootte").click(); await expect.poll(async () => (await namen())[0]).toBe("begroting.xlsx"); await expect(kop("Grootte")).toHaveAttribute("aria-pressed", "true");
});

test("bestanden: een andere volgorde lukt ook zonder verbinding", async ({ page }) => {
  for (const [naam, groot] of [["a.txt", 10], ["b.zip", 5000], ["c.pdf", 300]] as const) await zet(page, "/api/bestanden/upload", naam, Buffer.alloc(groot, 65));
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await open(page, "bestanden"); await klaargezet(page);
  await page.request.post("/__test/storing", { data: { soort: "fout" } });
  try {
    const namen = () => page.locator("#fileList .file-row b").allTextContents();
    for (const [hoe, uit] of [["groot", ["b.zip", "c.pdf", "a.txt"]], ["naam-af", ["c.pdf", "b.zip", "a.txt"]], ["soort", ["c.pdf", "a.txt", "b.zip"]], ["klein", ["a.txt", "c.pdf", "b.zip"]]] as const) { await page.locator("#filesSort").selectOption(hoe); await expect.poll(namen).toEqual(uit); }
  } finally { await page.request.post("/__test/storing", { data: { soort: "" } }); }
});

test("foto's: van groot tot jaren en hele foto's, met koppen die blijven staan", async ({ page }) => {
  const FOTOS = [["2026:06:12", 1200, 900], ["2026:06:11", 900, 1200], ["2026:06:03", 1600, 600], ["2026:05:20", 1200, 900], ["2025:12:31", 900, 900], ["2025:12:30", 1200, 800], ["2024:02:29", 800, 1200]] as const;
  for (const [i, [dag, b, h]] of FOTOS.entries()) await zet(page, "/api/photos/upload", `foto-${i}.jpg`, await foto(`hsl(${i * 47} 50% 50%)`, b, h, dag));
  await open(page, "fotos"); const raster = page.locator("#photoGrid"), koppen = () => raster.locator("h3").allTextContents(), stukken = raster.locator(".ph"); await expect(stukken).toHaveCount(7);
  await expect(raster).toHaveAttribute("data-aanzicht", "maanden"); expect(await koppen()).toEqual(["juni 2026", "mei 2026", "december 2025", "februari 2024"]);
  await stukken.first().evaluate((el) => { (el as any).merk = true; });
  const breed = () => stukken.first().evaluate((el) => el.getBoundingClientRect().width), maten: Record<string, number> = {};
  for (const [naam, vorm] of [["Groot", "groot"], ["Dagen", "dagen"], ["Jaren", "jaren"], ["Hele foto's", "heel"]] as const) { await kies(page, "#fotoWeergave", naam); await expect(raster).toHaveAttribute("data-aanzicht", vorm); maten[vorm] = await breed(); await past(page, vorm); if (vorm === "jaren") expect(await koppen()).toEqual(["2026", "2025", "2024"]); if (vorm === "dagen") expect((await koppen()).length).toBe(7); }
  expect(maten.groot).toBeGreaterThan(maten.dagen); expect(maten.dagen).toBeGreaterThan(maten.jaren); expect(await stukken.first().evaluate((el) => (el as any).merk)).toBe(true); // de foto's worden niet opnieuw opgehaald
  // Hele foto's: niets eraf gesneden, dus elk stuk heeft de vorm van zijn foto.
  for (const [i, [, b, h]] of FOTOS.entries()) expect(await stukken.nth(i).evaluate((el) => el.getBoundingClientRect().width / el.getBoundingClientRect().height)).toBeCloseTo(b / h, 1);
  // De kop blijft bovenaan staan zolang je bij zijn foto's bent; ook onder de balk als je foto's kiest.
  await kies(page, "#fotoWeergave", "Groot"); await page.setViewportSize({ width: 360, height: 420 }); const scherm = page.locator("#tab-fotos"), boven = (el: ReturnType<Page["locator"]>) => el.evaluate((e) => Math.round(e.getBoundingClientRect().top - document.querySelector("#tab-fotos")!.getBoundingClientRect().top));
  await stukken.first().evaluate((el) => { const t = el.closest(".tab")!; t.scrollTop += el.getBoundingClientRect().top - t.getBoundingClientRect().top + 30; }); expect(await boven(raster.locator("h3").first())).toBe(12);
  await page.locator("#tab-fotos").evaluate((t) => { t.scrollTop = 0; }); await page.locator("#fotoKies").click(); await stukken.nth(2).click(); await scherm.evaluate((t) => { t.scrollTop = 400; }); const balk = await page.locator("#fotoBalk").boundingBox(), tops = await raster.locator("h3").evaluateAll((e) => e.map((x) => x.getBoundingClientRect().top)); expect(Math.min(...tops.filter((t) => t >= balk!.y))).toBeGreaterThanOrEqual(Math.floor(balk!.y + balk!.height) - 1);
  await page.locator("#fotoKies").evaluate((k: HTMLElement) => k.click()); await scherm.evaluate((t) => { t.scrollTop = 0; });
  // Met twee vingers uit elkaar wordt het groter, naar elkaar toe kleiner.
  await page.setViewportSize({ width: 360, height: 740 }); await kies(page, "#fotoWeergave", "Dagen"); const cdp = await page.context().newCDPSession(page), knijp = async (van: number, tot: number) => { const vingers = (d: number) => [{ x: 180 - d, y: 400, id: 0 }, { x: 180 + d, y: 400, id: 1 }]; await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: vingers(van) }); for (let i = 1; i < 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: vingers(van + (tot - van) * i / 4) }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
  await knijp(40, 90); await expect(raster).toHaveAttribute("data-aanzicht", "groot"); await knijp(120, 60); await expect(raster).toHaveAttribute("data-aanzicht", "dagen"); await expect(page.locator("#fotoBalk")).toBeHidden(); await expect(page.locator("#photoDlg")).toBeHidden();
  // Vaste keuzes: datum op de foto, geen koppen.
  await page.request.put("/api/settings/fotogedrag", { headers: auth, data: { weergave: "groot", opfoto: "datum", kopjes: "geen", rand: "strak" } }); await page.reload(); await expect(stukken.first().locator(".ph-tekst")).toHaveText("12 jun 2026"); expect(await koppen()).toEqual([]); await expect(raster).toHaveAttribute("data-aanzicht", "groot"); await past(page, "met datum");
  // Een gekozen filter staat vooraan, anders zie je op de telefoon niet waarom er zo weinig staat.
  await page.locator("#photoFilter").selectOption("favorites"); await expect(raster).toContainText("Nog geen foto's"); await expect(page.locator("#photoFilter")).toBeInViewport({ ratio: 1 });
  await naar(page, "instellingen/fotogedrag"); await expect(page.locator("[data-sec=fotogedrag] [name=opfoto]")).toHaveValue("datum"); await past(page, "Hoe Foto's werkt");
});
