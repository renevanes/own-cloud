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
