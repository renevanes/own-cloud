/** Zelfcontrole (web/features/zelfcontrole.js) met een nagemaakte app: alles nalopen, wat je zelf even doet, wat niet goed is, en de uitslag op je computer. */
import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { schermen } from "../helpers/hoogte.js";
import { ADRES } from "./adres.js";
import { klaargezet } from "./toestel.js";

const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/zelf-${waar}.png` }); expect(await schermen(page), waar).toBeLessThanOrEqual(1.3); };
/** Past alles in zijn kader, ook met langere teksten? Dit klapt elk blok open, dus pas aan het eind. */
const kader = async (page: Page, waar: string) => expect(await page.evaluate(meet), waar).toEqual([]);
/** De app: `w.app` is wat hij gaat melden, `w.gedaan` wat de pagina hem vroeg. */
function nepApp() {
  const w = window as any, uur = 3600_000, stand = JSON.parse(localStorage.getItem("proef") ?? "{}"); w.gedaan = [];
  const meld = (detail: object) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "zelfcontrole", ...detail } }));
  w.app = { console: true, blad: null, kopie: { id: "ab".repeat(16), aan: true, delen: "mail", max: 0, slot: true, er: true, heel: Date.now() - 9 * uur, bytes: 2e9, vrij: 5e10 }, delen: [
    ["verbinding", "goed", "ok", { ms: 240 }], ["achtergrond", "goed", "ok", { min: 12, gat: 95 }], ["fotos", "goed", "ok", { n: 40, er: 40, wacht: 0, weg: 0, bewerkt: 0, mis: 0, nog: 2 }],
    ["agenda", "goed", "ok", { n: 131 }], ["contacten", "goed", "ok", { n: 412 }] ], ...stand };
  w.zet = (o: object) => { Object.assign(w.app, o); localStorage.setItem("proef", JSON.stringify({ ...JSON.parse(localStorage.getItem("proef") ?? "{}"), ...o })); };
  w.meld = meld; const aan = { on: true, permitted: true, last: Date.now(), count: 3 };
  w.EigenPhone = {
    info: () => JSON.stringify({ version: "1.337", android: "16", device: "Pixel 9", backgroundLogin: true, console: w.app.console, backup: { photos: true, last: Date.now() }, calendar: aan, contacts: aan, notify: { all: false, permitted: true },
      updates: { on: true, status: { auto: true, canInstall: true, checked: Date.now() - uur, ...w.app.update } }, kopie: w.app.kopie }),
    zelfcontrole: () => { w.gedaan.push("alles"); setTimeout(() => { if (w.hou) return; for (const [id, stand, code, n] of w.app.delen) meld({ deel: { id, stand, code, n } }); meld({ klaar: true }); }, 50); },
    zelfcontroleKopie: () => { w.gedaan.push("kopie"); setTimeout(() => meld({ deel: { id: "kopie", stand: "goed", code: "ok", n: { van: Date.now() - 9 * uur, mails: 5210, afspraken: 131, contacten: 412, bestanden: 900, proef: 25, stuk: 0 } } }), 50); },
    zelfcontroleBlad: () => JSON.stringify(w.app.blad), openConsoleAt: (h: string) => w.gedaan.push(h), appInstellingen: () => w.gedaan.push("instellingen"), kopieer: (t: string) => { w.gekopieerd = t; return true; },
  };
}
async function telefoon(browser: any, request: any, extra = {}) {
  const { token } = await (await request.post(`${ADRES}/__test/reset`)).json();
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, locale: "nl-NL", timezoneId: "Europe/Amsterdam", ...extra });
  await context.addCookies([{ name: "session", value: token, url: ADRES }]); await context.addInitScript(volgLaden); await context.addInitScript(nepApp);
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e: Error) => fouten.push(e.message));
  return { context, page, fouten, token };
}

test("alles nalopen: wat goed is, wat je zelf doet, wat niet goed is, en dezelfde uitslag op je computer", async ({ browser, request }) => {
  const { context, page, fouten, token } = await telefoon(browser, request, { serviceWorkers: "block" });
  const deel = (id: string) => page.locator(`[data-deel=${id}]`), blok = (naam: string) => page.locator("#tab-instellingen .settings-sec:not([hidden]) summary", { hasText: naam }), kort = page.locator("[data-kort]");
  // Gaat een blok open, dan klappen de andere iets later dicht (fold.js). Daar eerst op wachten: anders lijkt het volgende blok nog open, en klapt het daarna alsnog dicht.
  const open = page.locator("#tab-instellingen .settings-sec:not([hidden]) details[open] > summary");
  const toon = (naam: string) => expect(async () => {
    const b = blok(naam); if (!await b.evaluate((x) => (x.parentElement as HTMLDetailsElement).open)) await b.click();
    await expect(open).toHaveCount(1, { timeout: 2000 }); await expect(open).toContainText(naam, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.goto(`${ADRES}/#instellingen/zelfcontrole`); await expect(kort).toHaveText("Dit duurt ongeveer een minuut."); await past(page, "begin");
  await page.evaluate(() => { (window as any).hou = true; }); await page.getByRole("button", { name: "Alles nalopen" }).click(); await expect(kort).toContainText("Laat de app even open"); await past(page, "bezig");
  await page.evaluate(() => { const w = window as any; for (const [id, stand, code, n] of w.app.delen) w.meld({ deel: { id, stand, code, n } }); w.meld({ klaar: true }); w.hou = false; });
  await expect(kort).toContainText("Alles wat nagekeken is, werkt"); await expect(deel("kopie")).toBeVisible(); await expect(deel("herstelblad")).toContainText("Pak je blad erbij"); await past(page, "klaar");
  await toon("Je gegevens"); await expect(deel("fotos")).toContainText("Je 40 nieuwste foto's staan in je cloud. Eén ervan kwam precies gelijk terug. Er wachten er nog 2."); await expect(deel("agenda")).toContainText("131 afspraken staan op je telefoon en in je cloud, precies gelijk."); await past(page, "gegevens");
  await toon("De app en je cloud"); await expect(deel("achtergrond")).toContainText("12 minuten geleden"); await expect(page.getByText(/Staat uit, dus niet nagekeken/)).toContainText("Meldingen"); await past(page, "app");

  // Zelf even doen: de kopie met een vinger, en het blad in Beheer. Een uitslag van een andere cloud telt niet.
  await toon("Dit doe je zelf even"); await deel("kopie").getByRole("button", { name: "Nakijken" }).click(); await expect(deel("kopie")).toBeHidden(); await toon("Je gegevens"); await expect(deel("kopie")).toContainText("met 5.210 mails en 131 afspraken");
  await toon("Dit doe je zelf even"); await deel("herstelblad").getByRole("button", { name: "Nakijken" }).click();
  const terug = (cloud: string) => page.evaluate((c) => { const w = window as any; w.zet({ blad: { op: Date.now(), stand: "goed", code: "ok", n: { open: 2, plekken: 2 }, cloud: c } }); document.dispatchEvent(new Event("visibilitychange")); }, cloud);
  await terug("ergens-anders.test"); await expect(deel("herstelblad")).toContainText("Pak je blad erbij"); await terug("127.0.0.1"); await expect(deel("herstelblad")).toHaveAttribute("data-stand", "goed"); await toon("Je gegevens"); await expect(deel("herstelblad")).toContainText("Met de sleutel op je blad kwamen je instellingen terug");
  expect(await page.evaluate(() => (window as any).gedaan)).toEqual(["alles", "kopie", "#bladproef"]);

  // Na opnieuw openen staat de uitslag er nog. Nog eens nalopen vraagt niet opnieuw om je vinger, en wat niet goed is staat bovenaan met wat je kunt doen.
  await page.evaluate(() => (window as any).zet({ delen: [["verbinding", "goed", "ok", { ms: 240 }], ["achtergrond", "mis", "beperkt"], ["fotos", "mis", "ontbreekt", { n: 40, er: 37, mis: 3, nog: 0 }], ["agenda", "mis", "fout"], ["contacten", "uit", "uit"]] }));
  await page.reload(); await expect(kort).toContainText("Alles wat nagekeken is, werkt"); await page.getByRole("button", { name: "Opnieuw nalopen" }).click();
  await expect(kort).toContainText("3 onderdelen zijn niet goed"); await expect(deel("fotos")).toContainText("Van je 40 nieuwste foto's staan er 3 niet in je cloud. Laat ze op je telefoon staan."); await expect(deel("achtergrond")).toContainText("Zet hem bij Batterij op Onbeperkt"); await past(page, "mis");
  await deel("achtergrond").getByRole("button", { name: "Instellingen van de app" }).click(); await page.getByRole("button", { name: "Rapport kopiëren" }).click(); await expect(page.locator("#melding")).toContainText("Gekopieerd");
  await kader(page, "alles open"); const rapport = await page.evaluate(() => (window as any).gekopieerd as string); expect(rapport).toContain("App 1.337"); expect(rapport).toContain("- Foto's: niet goed. Van je 40 nieuwste foto's staan er 3 niet in je cloud."); expect(rapport).toContain("(kopie.ok "); expect(rapport).toContain("- Meldingen: uit (meldingen.uit)");

  const pc = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: "block", locale: "nl-NL" }); await pc.addCookies([{ name: "session", value: token, url: ADRES }]);
  const daar = await pc.newPage(); await daar.goto(`${ADRES}/#instellingen/zelfcontrole`); await expect(daar.locator("[data-deel=fotos]")).toContainText("staan er 3 niet"); await expect(daar.getByRole("button", { name: "Alles nalopen" })).toHaveCount(0);
  if (process.env.SCHERM) await daar.screenshot({ path: `${process.env.SCHERM}/zelf-pc.png` });
  expect(fouten).toEqual([]); await pc.close(); await context.close();
});

test("zonder internet: de vliegtuigstand aan, alles gaat open van je telefoon, en daarna is je cloud er weer", async ({ browser, request }) => {
  const { context, page, fouten } = await telefoon(browser, request), dlg = page.locator("#zelfDlg"), offline = page.locator("[data-deel=offline]");
  await page.goto(`${ADRES}/#instellingen/zelfcontrole`); await klaargezet(page); await page.getByRole("button", { name: "Alles nalopen" }).click(); await offline.getByRole("button", { name: "Beginnen" }).click();
  await expect(dlg).toContainText("Zet nu de vliegtuigstand aan"); await kader(page, "vliegtuig"); await page.reload(); await offline.getByRole("button", { name: "Beginnen" }).click(); await expect(dlg).toContainText("Zet nu de vliegtuigstand aan"); await past(page, "vliegtuig"); await context.setOffline(true); await expect(dlg).toContainText("Alles ging open."); await past(page, "zonder"); await context.setOffline(false);
  await expect(dlg).toBeHidden(); await page.locator("summary", { hasText: "De app en je cloud" }).click(); await expect(offline).toContainText(/Zonder verbinding ging alles open\. Daarna was je cloud er na \d+ seconden weer\./);

  // Staat er iets niet, dan zegt hij wat.
  await page.evaluate(async () => { for (const naam of await caches.keys()) if (naam.startsWith("eigen-private-")) { const c = await caches.open(naam); for (const k of await c.keys()) await c.delete(k); } });
  await offline.getByRole("button", { name: "Nog een keer" }).click(); await expect(dlg).toContainText("Zet nu de vliegtuigstand aan"); await context.setOffline(true); await expect(dlg).toContainText("Niet alles ging open."); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await expect(offline).toContainText("Zonder verbinding ging dit niet open: de app zelf"); await context.setOffline(false);
  expect(fouten).toEqual([]); await context.close();
});

test("houdt Google een nieuwe versie van de app tegen, dan zegt de zelfcontrole dat, met wat je kunt doen", async ({ browser, request }) => {
  const { context, page, fouten } = await telefoon(browser, request, { serviceWorkers: "block" }), deel = page.locator("[data-deel=bijwerken]");
  const loop = async (update: object) => { await page.evaluate((u) => (window as any).zet({ update: u }), update); await page.reload(); await page.getByRole("button", { name: /nalopen$/i }).click(); await expect(page.locator("[data-kort]")).toContainText("Nagekeken"); };
  await page.goto(`${ADRES}/#instellingen/zelfcontrole`); await loop({ available: "9.999", error: "INSTALL_FAILED_VERIFICATION_FAILURE", geweigerd: "maker" });
  await expect(deel).toHaveAttribute("data-stand", "mis"); await expect(deel).toContainText("Google houdt de nieuwe versie van de app tegen"); await past(page, "google"); await deel.getByRole("button", { name: "Wat nu?" }).click();
  await expect(page.locator("#weigeringDlg")).toContainText("Je app en je cloud blijven gewoon werken"); await page.locator("#weigeringDlg [data-dicht]").click();
  await loop({ available: "9.999", error: "geen internet", geweigerd: "internet" }); await expect(deel).toHaveAttribute("data-stand", "let"); await expect(deel).toContainText("De app probeert het vanzelf opnieuw");
  expect(fouten).toEqual([]); await context.close();
});
