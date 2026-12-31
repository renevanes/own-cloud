import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/groei-${naam}.png` }); } };
const KEUS = { size: "groot", naam: "Groot", cpus: 2, ram: 4, schijf: 160, bedrag: 21, past: true };
const VOORSTEL = { server: "b", naam: "Server Praag", dagen: 22, at: 1, doel: 120, keus: KEUS, nu: { schijf: 60, bedrag: 8 }, extra: 13, eraf: 12e9, hand: false, domein: true };
/** Twee servers waarvan er een vol raakt, met het voorstel dat erbij hoort. */
async function cloud(page: Page, stand: { v: object | null; gestuurd: object[]; fout?: string }) {
  const deel = (id: string, gb: number) => ({ id, bytes: gb * 1e9, aantal: 100 }), schijf = { totaal: 60e9, vrij: 12e9, gebruikt: 48e9, gemeten: Date.now(), delen: [deel("fotos", 24), deel("mail", 12), deel("bijlagen", 7), deel("database", 5)], gespaard: 0, leeg: 0 }, r = (vrij: number) => ({ totaal: 60e9, vrij: vrij * 1e9 });
  const servers = [{ id: "a", naam: "Server Amsterdam", hier: true, stil: false, ruimte: r(40), stand: { ruimte: r(40), schijf, oud: { bytes: 0, aantal: 0 }, bezig: false } }, { id: "b", naam: "Server Praag", hier: false, stil: false, ruimte: r(11), stand: { ruimte: r(11), schijf, oud: { bytes: 0, aantal: 0 }, bezig: false } }];
  await page.context().route((u) => u.pathname === "/api/opslag", async (x) => { const echt = await (await x.fetch()).json(); await x.fulfill({ json: { ...echt, cluster: true, schijf } }); });
  await page.context().route((u) => u.pathname === "/api/opslag/servers", (x) => x.fulfill({ json: { servers, opslag: [] } }));
  await page.context().route((u) => u.pathname.startsWith("/api/cluster/groeien"), async (x) => {
    const pad = new URL(x.request().url()).pathname;
    if (pad.endsWith("/later")) { stand.v = { ...VOORSTEL, later: Date.now() + 11 * 864e5 }; return x.fulfill({ json: { dagen: 11 } }); }
    if (pad.endsWith("/tegen")) { stand.v = { ...VOORSTEL, tegen: true, reden: "Je hield dit eerder tegen. Daarom beslis jij.", later: Date.now() + 11 * 864e5 }; return x.fulfill({ json: { dagen: 11 } }); }
    if (pad.endsWith("/doen")) { if (stand.fout) { stand.v = { ...VOORSTEL, keus: { ...KEUS, bedrag: 23 }, extra: 15 }; return x.fulfill({ status: 409, json: { error: stand.fout } }); } stand.gestuurd.push(x.request().postDataJSON()); stand.v = null; return x.fulfill({ json: { ok: true } }); }
    return x.fulfill({ json: { voorstel: stand.v } });
  });
}
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset"); await request.post("/__test/opslag"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("een server raakt vol: het voorstel met de prijs, andere mogelijkheden, later, en pas na een tweede tik begint het", async ({ page }) => {
  const errors: string[] = [], stand = { v: VOORSTEL as object | null, gestuurd: [] as object[], fout: undefined as string | undefined }; page.on("pageerror", (e) => errors.push(e.message)); await cloud(page, stand);
  await page.goto("/#instellingen/opslaggebruik"); const root = page.locator('.settings-sec[data-sec="opslaggebruik"]'), kaart = root.locator(".groei"), dlg = page.locator("dialog[open]"), knop = (naam: string) => kaart.getByRole("button", { name: naam });
  await expect(kaart).toContainText("Je cloud heeft binnenkort meer ruimte nodig"); await expect(kaart).toContainText("Server Praag is over ongeveer 22 dagen vol. Een grotere schijf kost ongeveer € 13,00 per maand extra."); await foto(page, "voorstel");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await knop("Andere mogelijkheden").click(); await expect(dlg).toContainText("Er kan ongeveer 12 GB van deze server af. Dat kost niets extra."); await foto(page, "anders"); await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page);
  await knop("Later").click(); await expect(kaart).toContainText("opnieuw of er een grotere schijf mag komen"); await foto(page, "later"); await knop("Nu bekijken").click();
  // De prijs veranderde net: er begint niets, en daarna staat de nieuwe prijs er.
  stand.fout = "De prijzen zijn net veranderd. Bekijk het nog eens."; await knop("Doen").click(); await expect(dlg).toContainText("Zolang het duurt, betaal je voor allebei."); await foto(page, "doen"); await dlg.getByRole("button", { name: "Grotere schijf nemen" }).click();
  await expect(dlg.getByRole("alert")).toContainText("De prijzen zijn net veranderd."); await dlg.getByRole("button", { name: "Annuleren" }).click(); await vensterDicht(page); await expect(kaart).toContainText("€ 15,00 per maand extra"); expect(stand.gestuurd).toEqual([]);
  stand.fout = undefined; await knop("Doen").click(); await dlg.getByRole("button", { name: "Grotere schijf nemen" }).click(); await expect(kaart).toHaveCount(0); expect(stand.gestuurd).toEqual([{ size: "groot", schijf: 160, bedrag: 23 }]); expect(errors).toEqual([]);
});

test("zonder grotere server op die plek is er geen Doen, en boven je grens staat dat erbij", async ({ page }) => {
  const stand = { v: { ...VOORSTEL, keus: null, extra: null, eraf: undefined } as object, gestuurd: [] }; await cloud(page, stand);
  await page.goto("/#instellingen/opslaggebruik"); const kaart = page.locator('.settings-sec[data-sec="opslaggebruik"] .groei'); await expect(kaart).toContainText("is er geen grotere"); await expect(kaart.getByRole("button", { name: "Doen" })).toHaveCount(0); await foto(page, "geen");
  stand.v = { ...VOORSTEL, boven: { totaal: 34, grens: 30 } }; await page.reload(); await expect(kaart).toContainText("Je hele cloud kost dan ongeveer € 34,00 per maand. Dat is meer dan je grens van € 30,00."); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await foto(page, "grens");
});

test("boven je grens: drie keuzes, en een hogere grens koopt niets", async ({ page }) => {
  const errors: string[] = [], stand = { v: { ...VOORSTEL, boven: { totaal: 34, grens: 30, naar: 35 } } as object, gestuurd: [] as object[] }, grens: object[] = []; page.on("pageerror", (e) => errors.push(e.message)); await cloud(page, stand);
  await page.context().route((u) => u.pathname === "/api/kosten", (x) => { if (x.request().method() !== "PUT") return x.fallback(); grens.push(x.request().postDataJSON()); stand.v = VOORSTEL; return x.fulfill({ json: { ok: true } }); });
  await page.goto("/#instellingen/opslaggebruik"); const kaart = page.locator('.settings-sec[data-sec="opslaggebruik"] .groei'), dlg = page.locator("dialog[open]"), knop = (naam: string | RegExp) => kaart.getByRole("button", { name: naam });
  await expect(knop(/Grens verhogen naar € 35,00/)).toBeVisible(); await expect(kaart.getByRole("link", { name: "Zuiniger bewaren" })).toHaveAttribute("href", "#instellingen/opslagsoorten"); await expect(knop("Zo laten")).toBeVisible(); await expect(knop("Doen")).toHaveCount(0);
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); await foto(page, "keuzes");
  // Zelf over je grens gaan kan nog steeds.
  await knop("Andere mogelijkheden").click(); await dlg.getByRole("button", { name: /Toch een grotere schijf/ }).click(); await expect(dlg).toContainText("Zolang het duurt, betaal je voor allebei."); await dlg.getByRole("button", { name: "Annuleren" }).click(); await vensterDicht(page);
  await knop(/Grens verhogen/).click(); await expect(dlg).toContainText("Je grens gaat van € 30,00 naar € 35,00 per maand. Er wordt nu niets gekocht."); await foto(page, "verhogen"); await dlg.getByRole("button", { name: "Verhogen" }).click();
  await vensterDicht(page); await expect(knop("Doen")).toBeVisible(); await expect(kaart).not.toContainText("Dat is meer dan je grens"); expect(grens).toEqual([{ budget: 35, bevestig: true }]); expect(stand.gestuurd).toEqual([]); expect(errors).toEqual([]);
});

test("vanzelf: er staat wanneer het begint en wat het samen kost, en Tegenhouden maakt er weer een vraag van", async ({ page }) => {
  const errors: string[] = [], op = Date.now() + 20 * 3600e3, stand = { v: { ...VOORSTEL, uitgave: { straks: 47, eenmalig: 0 }, vooraf: { op, bedrag: 21 } } as object, gestuurd: [] as object[] }; page.on("pageerror", (e) => errors.push(e.message)); await cloud(page, stand);
  await page.goto("/#instellingen/opslaggebruik"); const kaart = page.locator('.settings-sec[data-sec="opslaggebruik"] .groei'), dlg = page.locator("dialog[open]"), knop = (naam: string) => kaart.getByRole("button", { name: naam });
  await expect(kaart).toContainText("Je cloud begint hier vanzelf aan, na"); await expect(kaart).toContainText("Alles samen kost je cloud dan ongeveer € 47,00 per maand."); await foto(page, "vooraf");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await knop("Nu al doen").click(); await expect(dlg).toContainText("Zolang het duurt, betaal je voor allebei."); await dlg.getByRole("button", { name: "Annuleren" }).click(); await vensterDicht(page); expect(stand.gestuurd).toEqual([]);
  await knop("Tegenhouden").click(); await expect(kaart).toContainText("opnieuw of er een grotere schijf mag komen"); await expect(page.locator("body")).toContainText("Tegengehouden. Je cloud vraagt het later opnieuw.");
  await knop("Nu bekijken").click(); await expect(kaart).toContainText("Je hield dit eerder tegen. Daarom beslis jij."); await expect(knop("Doen")).toBeVisible(); await expect(knop("Tegenhouden")).toHaveCount(0); await foto(page, "tegen"); expect(errors).toEqual([]);
});

test("bijna geen ruimte: Opslag zegt wat er wacht, en een import die wacht zegt dat ook", async ({ page }) => {
  let wacht: object | null = { wat: "oud", server: "b", naam: "Server Praag" }; await cloud(page, { v: VOORSTEL, gestuurd: [] });
  await page.context().route((u) => u.pathname === "/api/opslag/servers", async (x) => x.fulfill({ json: { servers: [{ id: "a", naam: "Server Amsterdam", hier: true, stil: true, ruimte: null, stand: null }, { id: "b", naam: "Server Praag", hier: false, stil: true, ruimte: null, stand: null }], opslag: [], wacht } }));
  await page.goto("/#instellingen/opslaggebruik"); const zin = page.locator("[data-wacht]"); await expect(zin).toHaveText("Op Server Praag is bijna geen ruimte meer. Oude mail, imports en bestanden van andere diensten wachten nu. Nieuwe mail komt gewoon binnen. Is er weer ruimte, dan gaat het vanzelf verder.");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); await foto(page, "wacht");
  wacht = { wat: "nieuw", server: "a", naam: "Server Amsterdam" }; await page.reload(); await expect(zin).toContainText("Foto's en bestanden wachten nu, ook nieuwe."); wacht = null; await page.reload(); await expect(page.locator(".groei:not([data-wacht])")).toBeVisible(); await expect(zin).toHaveCount(0);

  await page.context().route((u) => u.pathname === "/api/import/status", (x) => x.fulfill({ json: { id: "x", status: "paused", running: false, wacht: true, error: "Op Server Praag is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server. Daarna gaat het vanzelf verder. Nieuwe mail komt gewoon binnen.", progress: { phase: "mail", file: "oud.mbox", vol: 1, log: [], mail: { added: 12, skipped: 0 }, calendar: { added: 0, updated: 0, calendars: 0 }, photos: { added: 0, duplicates: 0 } }, startedAt: Date.now() } }));
  await page.goto("/#instellingen/importeren"); const scherm = page.locator('.settings-sec[data-sec="importeren"]'); await expect(scherm).toContainText("Wacht op ruimte. Op Server Praag"); await expect(scherm).not.toContainText("Gestopt"); await expect(scherm.getByRole("button", { name: "Nu proberen" })).toBeVisible(); await expect(scherm.getByRole("button", { name: "Import stoppen" })).toBeVisible(); await foto(page, "import");
});
