/** Wat de app op de telefoon ziet als iemand iets voordoet op een website (hulp/webtaak-voordoen.js). In de app roept WebtaakBlad.java dit aan. */
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { nepWebsite, type NepWebsite } from "../helpers/nep-website.js";

const CODE = ["hulp/webtaak-robot.js", "hulp/webtaak-voordoen.js"].map((f) => fs.readFileSync(f, "utf8")).join("\n;").replace("__SLEUTEL__", "sleutel-1");
interface Gezien { soort: string; doe?: string; wat?: { rol: string; tekst?: string; label?: string }; tekst?: string; waarde?: string; vraag?: boolean; enter?: boolean; knop?: string; rij?: number; wissel?: boolean }
let site: NepWebsite; test.beforeAll(async () => { site = await nepWebsite(); }); test.afterAll(async () => { await site.sluit(); });

/** De app zegt op elke pagina of er voorgedaan wordt, en luistert mee. */
async function app(page: Page) {
  const gezien: Gezien[] = [], bestanden: string[][] = []; let op = true, lezen = false;
  await page.exposeFunction("naarApp", (wie: string, soort: string, json: string) => { expect(wie).toBe("sleutel-1"); gezien.push({ soort, ...JSON.parse(json) }); });
  await page.exposeFunction("bestandApp", (_wie: string, data: string, naam: string) => { bestanden.push([data, naam]); });
  await page.addInitScript(() => { const w = window as never as Record<string, unknown>; w.WtBrug = { zeg: w.naarApp, bestand: w.bestandApp }; });
  const bij = () => page.evaluate(`${CODE}\n;__wv.bij(${op},${lezen})`), klaar = async () => { await page.waitForLoadState(); await bij(); };
  return { gezien, bestanden, klaar, js: (wat: string) => page.evaluate(`${CODE}\n;${wat}`) as Promise<string>, zet: async (o: boolean, l = false) => { op = o; lezen = l; await bij(); },
    wacht: async (n: number) => { await expect.poll(() => gezien.length).toBe(n); return gezien.at(-1)!; } };
}
const binnen = async (page: Page, pad: string) => { await page.context().addCookies([{ name: "ingelogd", value: "ja", url: `http://127.0.0.1:${site.poort}` }]); await page.goto(`http://127.0.0.1:${site.poort}${pad}`); };

test("tikken, invullen, kiezen en Enter worden stappen, en die vindt de robot later terug", async ({ page }) => {
  const a = await app(page); await binnen(page, "/"); await a.klaar();
  await page.getByLabel("Zoekwoord").click(); await page.keyboard.type("gas"); await page.getByLabel("Soort").focus(); await page.keyboard.type("Stroom"); // echt typen: wat een script invult telt niet
  const veld = a.gezien.filter((g) => g.doe === "vul"), kies = a.gezien.find((g) => g.doe === "kies")!;
  expect(veld.at(-1)).toMatchObject({ soort: "stap", tekst: "gas", wat: { rol: "veld", label: "Zoekwoord" } }); expect(kies).toMatchObject({ tekst: "Stroom", wat: { rol: "keuze" } });
  // Enter: één stap, en de tik die de browser daarna zelf op de knop doet telt niet mee.
  a.gezien.length = 0; await page.getByLabel("Zoekwoord").press("Enter"); await page.waitForURL(/zoek/); expect(a.gezien.filter((g) => g.enter)).toHaveLength(1); expect(a.gezien.filter((g) => g.doe === "klik")).toHaveLength(0);
  await binnen(page, "/"); await a.klaar(); a.gezien.length = 0; await page.getByRole("link", { name: "Mijn facturen" }).click(); await page.waitForURL(/facturen/); const klik = await a.wacht(1); expect(klik).toMatchObject({ soort: "stap", doe: "klik", wat: { rol: "link", tekst: "Mijn facturen" }, vraag: false });
  await a.klaar(); const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /Factuur december/ }).click()]); await download.cancel(); expect(await a.wacht(2)).toMatchObject({ doe: "klik", wissel: true, rij: 3 });
  // Een maand later staat er een andere maand; de robot vindt de bovenste.
  site.stand.maand = 12; await page.reload(); expect(JSON.parse(await a.js(`__wt.zoek(${JSON.stringify(a.gezien[1].wat)},"eerste")`))).toMatchObject({ n: 1, tekst: "Factuur januari 2026" }); site.stand.maand = 11;
});

test("iets bestellen gebeurt pas na een ja, en van een wachtwoord gaat er niets naar de app", async ({ page }) => {
  const a = await app(page); page.on("dialog", (d) => void d.accept()); await binnen(page, "/"); await a.klaar(); const besteld = site.besteld, knop = page.getByRole("button", { name: "Bestelling plaatsen" });
  await knop.click(); expect(await a.wacht(1)).toMatchObject({ soort: "vraag", doe: "klik", vraag: true, wat: { tekst: "Bestelling plaatsen" } });
  await a.js("__wv.nee()"); await a.js("__wv.door()"); await page.waitForTimeout(200); expect(site.besteld).toBe(besteld);
  await knop.click(); await a.wacht(2); await a.js("__wv.door()"); await expect.poll(() => site.besteld).toBe(besteld + 1); await page.waitForURL(/bestel/); expect(a.gezien).toHaveLength(2);
  await page.context().clearCookies(); await page.goto(`http://127.0.0.1:${site.poort}/`); await a.klaar(); await page.getByRole("button", { name: "Weigeren" }).click(); a.gezien.length = 0;
  await page.getByLabel("Wachtwoord").click(); await page.keyboard.type("geheim-123"); await page.getByLabel("Wachtwoord").blur(); await a.wacht(1); expect(a.gezien).toEqual([{ soort: "geheim" }]);
});

test("tekst aanwijzen, stoppen met voordoen, en een bestand dat de pagina zelf maakt", async ({ page }) => {
  const a = await app(page); await binnen(page, "/"); await a.klaar(); await a.zet(true, true);
  await page.getByText("111 kWh").click(); expect(await a.wacht(1)).toMatchObject({ doe: "lees", waarde: "111 kWh", naam: "Verbruik" }); await a.zet(false); await page.getByRole("link", { name: "Mijn facturen" }).click(); await page.waitForURL(/facturen/); expect(a.gezien).toHaveLength(1);
  // Het adres van zo'n bestand ruimt de website meteen weer op.
  await a.klaar(); const u = await a.js(`(() => { const u = URL.createObjectURL(new Blob(["a;b"], { type: "text/csv" })), l = document.createElement("a"); l.href = u; l.download = "verbruik.csv"; l.click(); URL.revokeObjectURL(u); return u; })()`);
  await a.js(`__wv.bestand(${JSON.stringify(u)}, "")`); await expect.poll(() => a.bestanden).toEqual([[`data:text/csv;base64,${Buffer.from("a;b").toString("base64")}`, "verbruik.csv"]]);
  // De website zelf kan zich niet voor de app uitgeven, en een namaaktik telt niet.
  await a.zet(true); await page.evaluate(() => document.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))).catch(() => {}); await page.waitForTimeout(150); expect(a.gezien).toHaveLength(1);
});
