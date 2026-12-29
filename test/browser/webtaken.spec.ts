import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { naar, openOp } from "./toestel.js";

const kiek = async (p: Page, n: string) => { if (process.env.KIJK) await p.waitForTimeout(400), await p.screenshot({ path: `${process.env.KIJK}/webtaken-${n}.png` }); expect(await p.evaluate(meet), n).toEqual([]); };
const LANG = "Verzamelfactuur van de energieleverancier voor de oudercommissie Bovenkarspel";
/** Een telefoon met het onderdeel aan. `echt`: met een echte browser op de server, en een nagebootste website. */
async function begin(page: Page, echt: boolean, breed = 360) {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden); await page.setViewportSize({ width: breed, height: breed > 900 ? 860 : 740 });
  const headers = { authorization: `Bearer ${(await (await page.request.post("/__test/reset")).json()).token}` }, zend = async (m: "post" | "put" | "patch", url: string, data: object) => { const r = await page.request[m](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await zend("put", "/api/uitbreidingen/webtaken", { aan: true }); const { kan } = echt ? await zend("post", "/__test/webtaken", {}) : (await zend("post", "/__test/webtaken/uit", {}), { kan: false });
  const deel = page.locator("[data-deel=webtaken]"), dlg = page.locator("#webtakenDlg"), venster = page.locator("#webtaakVenster"), doe = (n: string) => deel.locator(`[data-doe="${n}"]`), v = (n: string) => venster.locator(`[data-v="${n}"]`);
  /** Tikken op iets in het beeld van de website. */
  const tik = async (sel: string) => {
    const taak = (await page.evaluate(() => location.hash)).split("/").pop()!; let p: { x: number; y: number } | null = null; await expect.poll(async () => (p = await zend("post", "/__test/webtaken/plek", { taak, sel }).catch(() => null)), { message: sel }).not.toBeNull();
    const r = (await venster.locator("img").boundingBox())!; await page.mouse.click(r.x + r.width * p!.x, r.y + r.height * p!.y);
  };
  return { fouten, deel, dlg, venster, doe, v, tik, headers, zend, kan };
}

test("een factuur ophalen: inloggen, één keer voordoen, plannen en nog eens laten doen", async ({ page }) => {
  test.setTimeout(120_000); const { fouten, deel, dlg, venster, doe, v, tik, zend, kan } = await begin(page, true); test.skip(!kan, "deze computer kan het hok niet maken");
  await openOp(page, "deel/webtaken"); await expect(doe("nieuw")).toBeVisible(); await kiek(page, "leeg"); await doe("hoe").click(); await kiek(page, "hoe"); await dlg.locator("[data-close]").click();
  await doe("nieuw").click(); await dlg.locator("[name=adres]").fill("energie.test/overzicht"); await kiek(page, "nieuw"); await dlg.locator("button.primary").click();
  // Inloggen in het venster. Een wachtwoord is op je eigen scherm niet te lezen.
  await expect(venster.locator(".wt-host")).toHaveText("energie.test"); await expect(venster.locator(".wt-onder")).toContainText("Log eerst in"); await expect(venster.locator("img")).toBeVisible(); await kiek(page, "inloggen");
  await tik("[type=email]"); const veld = venster.locator("[name=tekst]"); await expect(venster.locator(".wt-onder")).toContainText("E-mail"); await expect(veld).toBeFocused(); await veld.fill("jan@huis.test"); await kiek(page, "typen"); await venster.locator("button.primary").click();
  await tik("[type=password]"); await expect(veld).toHaveAttribute("type", "password"); await veld.fill("geheim-123"); await v("enter").click(); await expect(venster.locator(".wt-onder")).toContainText("Ben je waar je wilt beginnen");
  // Voordoen.
  await v("opnemen").click(); await expect(venster.locator(".wt-onder")).toContainText("Doe nu voor"); await tik("a[href='/facturen']"); await expect(venster.locator(".wt-onder")).toContainText("Tikt op “Mijn facturen”"); await tik("a[href='/2026-12.pdf']"); await expect(venster.locator(".wt-onder")).toContainText("Haalt op: het bovenste uit de lijst"); await kiek(page, "voordoen");
  await v("klaar").click(); await expect(venster).toBeHidden(); await expect(dlg.locator("[name=elke]")).toHaveValue("maand"); await kiek(page, "wanneer"); await dlg.locator("button.primary").click(); await expect(deel).toContainText("Elke maand op dag 1 om 08:00"); await kiek(page, "taak"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  // Nog eens, terwijl je meekijkt. Daarna staat de factuur in Bestanden.
  await doe("nu").click(); await expect(venster.locator(".wt-onder")).toContainText("Klaar, met 1 nieuw bestand", { timeout: 30_000 }); await kiek(page, "klaar"); await v("sluit").last().click(); await expect(doe("keren")).toContainText("Gelukt, 1 nieuw bestand");
  await doe("stappen").click(); await expect(dlg.locator("li")).toHaveCount(3); await kiek(page, "stappen"); await dlg.locator("[data-stap]").click(); await dlg.locator("[name=welke]").selectOption("alle"); await dlg.locator("button.primary").click(); await expect(dlg.locator("li").last()).toContainText("alles uit de lijst"); await dlg.locator("[data-close]").click();
  await doe("nu").click(); await expect(venster.locator(".wt-onder")).toContainText("Klaar, met 2 nieuwe bestanden", { timeout: 30_000 }); await v("sluit").last().click();
  // Past er iets niet meer, dan zegt hij bij welke stap.
  await zend("post", "/__test/webtaken", { ander: true }); await doe("nu").click(); await expect(venster.locator(".wt-onder")).toContainText("Hij stopte bij stap 3", { timeout: 40_000 }); await kiek(page, "gestopt"); await v("sluit").last().click(); await expect(deel.locator(".wt-let")).toContainText("Doe de taak opnieuw voor"); await kiek(page, "taak-gestopt");
  await naar(page, "deel/webtaken"); await expect(deel.locator(".file-row")).toContainText("Heeft je even nodig"); await kiek(page, "lijst"); expect(fouten).toEqual([]);
});

test("iets bestellen vraagt om jouw ja, en iets bijhouden komt in een lijst", async ({ page }) => {
  test.setTimeout(120_000); const { fouten, deel, dlg, venster, doe, v, tik, zend, kan } = await begin(page, true, 1280); test.skip(!kan, "deze computer kan het hok niet maken");
  const { id } = await zend("post", "/api/webtaken", { naam: "Verbruik", adres: "energie.test/overzicht", waar: "server", breed: true }); await openOp(page, `deel/webtaken/${id}`); await doe("voordoen").click();
  await tik("[type=email]"); await venster.locator("[name=tekst]").fill("jan@huis.test"); await venster.locator("button.primary").click(); await tik("[type=password]"); await expect(venster.locator("[name=tekst]")).toHaveAttribute("type", "password"); await venster.locator("[name=tekst]").fill("geheim-123"); await v("enter").click(); await v("opnemen").click();
  await v("lezen").click(); await expect(venster.locator(".wt-onder")).toContainText("Tik op het getal"); await tik("td"); await expect(venster.locator(".wt-onder")).toContainText("111 kWh"); await kiek(page, "bijhouden"); await venster.locator("[name=tekst]").fill("Verbruik"); await venster.locator("button.primary").click(); await expect(venster.locator(".wt-onder")).toContainText("Houdt “Verbruik” bij");
  // De website vraagt zelf ook nog eens of je het zeker weet; nee zeggen doet niets.
  await tik("form[action='/bestel'] button"); await expect(venster.locator(".wt-onder")).toContainText("verstuurt of wijzigt de website iets"); await kiek(page, "vraag"); await v("onthoud").click(); await expect(venster.locator(".wt-onder")).toContainText("Tikt op “Bestelling plaatsen”"); await v("klaar").click();
  await expect(venster).toBeHidden(); if (await dlg.isVisible()) await dlg.locator("[data-close]").click(); await expect(deel.locator(".wt-let")).toContainText("alleen als jij erbij bent"); await kiek(page, "computer");
  await doe("nu").click(); await expect(v("ja")).toBeVisible({ timeout: 30_000 }); await v("nee").click(); await expect(venster.locator(".wt-onder")).toContainText("Je zei nee"); await v("sluit").last().click(); await doe("gelezen").click(); await expect(dlg).toContainText("111 kWh"); await kiek(page, "gelezen"); expect(fouten).toEqual([]);
});

test("webtaken passen op een smalle telefoon met lange namen en in het Engels, en een server die het niet kan zegt dat", async ({ page }) => {
  test.setTimeout(90_000); const { fouten, deel, dlg, doe, zend } = await begin(page, false, 320); await zend("put", "/api/settings/taal", { taal: "en" }).catch(() => {});
  const wat = (tekst: string, rol = "knop") => ({ rol, plek: "main > a", nr: 0, tekst }), { id } = await zend("post", "/api/webtaken", { naam: LANG, adres: "https://mijn.energieleverancier-bovenkarspel.nl/facturen", waar: "server" });
  await zend("patch", `/api/webtaken/${id}`, { schema: { elke: "week", dag: 4, om: "07:30" }, stappen: [{ doe: "open", adres: "https://mijn.energieleverancier-bovenkarspel.nl/facturen/overzicht" }, { doe: "vul", wat: { rol: "veld", plek: "input", nr: 0, label: LANG }, tekst: "31-12-2026" }, { doe: "klik", wat: wat(LANG), vraag: false }, { doe: "lees", wat: wat(LANG, "tekst"), naam: LANG.slice(0, 60) }, { doe: "download", wat: wat(LANG, "link"), welke: "alle" }] });
  await openOp(page, "deel/webtaken"); await expect(deel.locator(".wt-let")).toContainText("browser"); await kiek(page, "smal-lijst"); await expect(doe("nieuw")).toHaveCount(0); await deel.locator("a.file-row").click(); await expect(doe("stappen")).toBeVisible(); await kiek(page, "smal-taak"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  await doe("stappen").click(); await kiek(page, "smal-stappen"); await dlg.locator("[data-stap='1']").click(); await dlg.locator("[name=dag]").selectOption("vorige-begin"); await kiek(page, "smal-veld"); await dlg.locator("button.primary").click(); await expect(dlg.locator("li").nth(1)).not.toContainText("31-12-2026"); await dlg.locator("[data-close]").click();
  for (const d of ["planning", "wijzig", "map", "gelezen"]) { await doe(d).click(); await kiek(page, `smal-${d}`); await dlg.locator("[data-close]").click(); } expect(fouten).toEqual([]);
});
