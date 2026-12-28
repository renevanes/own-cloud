import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const DAG = 864e5, NU = Date.now();
const goed = (naam: string, land: string, o = {}) => ({ naam, land, ok: true, leeg: false, reden: null, melding: null, tot: NU - 2 * DAG, duur: 38 * 60_000, totaal: 78415, goed: 78415, mist: 0, stuk: 0, archief: 0, bytes: 16.13e9, inhoud: { mails: 76720, afspraken: 812, fotos: 1340, bestanden: 355 }, ...o });
const PLEKKEN = [goed("Amsterdam · Scaleway", "NL"), goed("Parijs · Scaleway", "FR", { archief: 12 }), goed("Frankfurt · UpCloud", "DE")];
const MIS = [PLEKKEN[0], goed("Parijs · Scaleway", "FR", { ok: false, reden: "bestanden", goed: 78412, mist: 2, stuk: 1 }), goed("Frankfurt · UpCloud", "DE", { ok: false, reden: "anders", melding: "socket hang up", totaal: null, goed: null, inhoud: null, bytes: null, tot: null, duur: 900 })];
const geschiedenis = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 1000 - i, at: NU - (2 + i * 7) * DAG, uit: i === 3 ? "mis" : "goed", buiten: false, verslag: null, plekken: i === 3 ? MIS : i === 24 ? [] : PLEKKEN }));
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const niets = { totaal: 0, goed: 0, bytes: 0, duur: 900, inhoud: { mails: 0, afspraken: 0, fotos: 0, bestanden: 0 } };
const LEEG = { id: 900, at: NU - 6 * DAG, uit: "leeg", buiten: false, verslag: null, plekken: [goed("Frankfurt · UpCloud", "DE", { leeg: true, weg: true, tot: NU - 6 * DAG, ...niets })] };
const BUITEN = { id: 1100, at: NU - DAG, uit: "goed", buiten: true, verslag: "https://github.com/iemand/cloud/actions/runs/42", plekken: [goed("Frankfurt · UpCloud", "DE", { inhoud: null, duur: 12 * 60_000 })] };
const LOOPT = { sinds: NU - 3 * 3600e3, wacht: null as object | null, plekken: [{ naam: "Amsterdam · Scaleway", land: "NL", stand: "goed" }, { naam: "Parijs · Scaleway", land: "FR", stand: "nu", begin: NU - 3600e3, keer: 1, gedaan: 12345, van: 78415, eerder: 0 } as Record<string, unknown>, { naam: "Frankfurt · UpCloud", land: "DE", stand: "straks" }] };
/** Steekt er in dit vak iets uit? */
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

async function open(page: Page, tests: object[], o: object = {}, bezig: object | null = null) {
  const stand = { bezig, tests };
  await page.request.post("/__test/reset");
  await page.route("**/api/backuptests*", (r) => {
    const voor = Number(new URL(r.request().url()).searchParams.get("voor") ?? Infinity), l = stand.tests as { id: number; uit: string; at: number; buiten: boolean }[], laatste = l.find((t) => !t.buiten) ?? null, tel = (uit: string) => l.filter((t) => t.uit === uit).length;
    const na = voor === Infinity ? l : l.slice(l.findIndex((t) => t.id === voor) + 1);
    return r.fulfill({ json: { cluster: true, elkeDagen: 7, aantal: l.length, mislukt: tel("mis"), leeg: tel("leeg"), bezig: stand.bezig, laatste, gevuld: true, volgende: laatste ? laatste.at + (laatste.uit === "goed" ? 7 * DAG : laatste.uit === "leeg" ? DAG : 3600e3) : null, tests: na.slice(0, 20), ...o } });
  });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/backuptests");
  return { root: page.locator('.settings-sec[data-sec="backuptests"]'), stand };
}

test("de laatste test, de uitslag per plek en de hele geschiedenis", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root } = await open(page, geschiedenis(25)), dlg = page.locator("#backuptestDlg");
  await expect(root.locator(".meer-status.ok")).toContainText("Je back-up werkt"); await expect(root).toContainText("Je cloud test elke 7 dagen. De volgende test is rond");
  await expect(root.locator("li", { hasText: "Parijs · Scaleway" }).first()).toContainText("78.415 bestanden nagekeken, alles klopt."); await expect(root.locator("li .sv-merk.goed").filter({ visible: true })).toHaveCount(3);
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="backuptests"]')).toEqual([]); await shot(page, "backuptests");

  await root.locator("summary", { hasText: "Alle tests" }).click(); const rijen = root.locator(".meer-group [data-test]");
  await expect(root).toContainText("25 keer getest, waarvan 1 keer mislukt."); await expect(rijen).toHaveCount(5); await expect(rijen.first()).toBeVisible();
  // Het vorige blok gaat een tel later dicht (het bericht "toggle" komt na de tik): pas dan is het scherm zo lang als het blijft.
  await expect(root.locator("details.fold[open]")).toHaveCount(1); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "backuptests-alle");
  await rijen.nth(3).click(); await expect(dlg).toContainText("Test mislukt"); await expect(dlg).toContainText("78.415 bestanden nagekeken. Ontbreekt: 2. Beschadigd: 1."); await expect(dlg).toContainText("Melding: socket hang up"); await expect(dlg).toContainText("Terug te halen: 76.720 mails, 812 afspraken, 1.340 foto's en 355 bestanden.");
  expect(await past(page, "#backuptestDlg")).toEqual([]); await shot(page, "backuptests-mislukt"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  // De rest komt in stukken; ook de oudste is te openen.
  for (const n of [10, 15, 20, 25]) { await root.getByRole("button", { name: "Meer laten zien" }).click(); await expect(rijen).toHaveCount(n); }
  await expect(root.getByRole("button", { name: "Meer laten zien" })).toHaveCount(0); await rijen.nth(24).click(); await expect(dlg).toContainText("Van deze test is alleen bewaard of hij lukte."); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await root.locator("summary", { hasText: "Wat er getest wordt" }).click(); await expect(root).toContainText("Aan je echte gegevens verandert niets."); await expect(rijen.first()).toBeHidden();
  expect(errors).toEqual([]);
});

test("nu testen: hij loopt, en de uitslag komt er vanzelf bij", async ({ page }) => {
  const { root, stand } = await open(page, geschiedenis(2)); let gevraagd = "";
  await page.route("**/api/health/fix", (r) => { gevraagd = r.request().postDataJSON().action; stand.bezig = { ...LOOPT, sinds: Date.now(), plekken: LOOPT.plekken.map(({ naam, land }) => ({ naam, land, stand: "straks" })) }; return r.fulfill({ json: { ok: true, message: "" } }); });
  await root.getByRole("button", { name: "Nu testen" }).click();
  await expect(root.getByRole("button", { name: "Bezig met testen" })).toBeDisabled(); await expect(root.locator('[role="status"]')).toContainText("De test is gestart"); await expect(root).toContainText("Begonnen vandaag om"); expect(gevraagd).toBe("drill:run"); await shot(page, "backuptests-loopt");
  stand.bezig = null; stand.tests = [{ id: 1001, at: Date.now(), uit: "mis", buiten: false, verslag: null, plekken: MIS }, ...stand.tests];
  await expect(root.locator(".meer-status.fail")).toContainText("De laatste test mislukte", { timeout: 15_000 }); await expect(root.getByRole("button", { name: "Nu testen" })).toBeEnabled(); await expect(root).toContainText(/De volgende poging is .* om \d\d:\d\d\. Mislukt die ook, dan wacht je cloud steeds langer\./); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await expect(root.locator("summary", { hasText: "Per opslagplaats" })).toContainText("1 van 3"); await shot(page, "backuptests-net-mislukt");
  await root.locator(".meer-status").click(); await expect(page.locator("#backuptestDlg")).toContainText("Test mislukt");
});

test("een lege test is niet gelukt, en een test van buiten je cloud staat ertussen", async ({ page }) => {
  const { root, stand } = await open(page, [BUITEN, LEEG]), dlg = page.locator("#backuptestDlg"), rijen = root.locator(".meer-group [data-test]"), dicht = () => dlg.getByRole("button", { name: "Sluiten" }).click();
  // Bovenaan telt de laatste test van je cloud zelf, niet die van buiten.
  await expect(root.locator(".meer-status.warn")).toContainText("Nog niet echt getest"); await expect(root).toContainText("De volgende test begint binnen een kwartier."); await expect(root.locator("li").filter({ visible: true }).first()).toContainText("Deze back-up was nog leeg."); await expect(root).not.toContainText("alles klopt"); await shot(page, "backuptests-leeg");
  await root.locator(".meer-status").click(); await expect(dlg).toContainText("Lege test"); await expect(dlg).toContainText("Er stond toen nog niets in je cloud."); await expect(dlg).toContainText("Je cloud gebruikt deze opslagplaats niet meer."); await expect(dlg).not.toContainText("0 mails"); await expect(dlg).not.toContainText("Gelukt"); await shot(page, "backuptests-leeg-venster"); await dicht();
  await root.locator("summary", { hasText: "Alle tests" }).click(); await expect(root).toContainText("2 keer getest, nooit mislukt. 1 keer was je cloud nog leeg."); await expect(rijen.nth(0)).toContainText("Buiten je cloud: Frankfurt · UpCloud"); await expect(rijen.nth(0)).toContainText("Gelukt"); await expect(rijen.nth(1)).toContainText("Leeg");
  await expect(root.locator("details.fold[open]")).toHaveCount(1); expect(await past(page, '.settings-sec[data-sec="backuptests"]')).toEqual([]); await shot(page, "backuptests-buiten");
  await rijen.nth(0).click(); await expect(dlg).toContainText("Test gelukt"); await expect(dlg).toContainText("op een tijdelijke server"); await expect(dlg.getByRole("link", { name: "Verslag op GitHub" })).toHaveAttribute("href", BUITEN.verslag); await expect(dlg).toContainText("78.415 bestanden nagekeken, alles klopt."); await expect(dlg).not.toContainText("Terug te halen"); expect(await past(page, "#backuptestDlg")).toEqual([]); await shot(page, "backuptests-buiten-venster"); await dicht();
  // Leeg terwijl er wel iets in je cloud staat: gewoon mislukt.
  stand.tests = [{ id: 1200, at: Date.now(), uit: "mis", buiten: false, verslag: null, plekken: [goed("Parijs · Scaleway", "FR", { ok: false, reden: "niets", totaal: null, goed: null, inhoud: null, bytes: null })] }, ...stand.tests]; await vensterDicht(page); await page.reload();
  await expect(root.locator(".meer-status.fail")).toContainText("De laatste test mislukte"); await expect(root).toContainText("Deze back-up was leeg, terwijl er wel gegevens in je cloud staan.");
});

test("een test die loopt: per opslagplaats hoe ver, en waarom hij wacht", async ({ page }) => {
  const { root, stand } = await open(page, geschiedenis(3), {}, LOOPT), nu = LOOPT.plekken[1], zet = (plek: object, wacht: object | null = null) => { stand.bezig = { ...LOOPT, wacht, plekken: [LOOPT.plekken[0], { ...nu, ...plek }, LOOPT.plekken[2]] }; };
  const rij = root.locator("details.fold[open] li"); await expect(root.locator("summary", { hasText: "De test die nu loopt" })).toContainText("1 van 3"); await expect(rij).toHaveCount(3);
  await expect(rij.nth(0)).toContainText("Gelukt"); await expect(rij.nth(1)).toContainText("12.345 van 78.415 bestanden nagekeken"); await expect(rij.nth(1)).toContainText("15%"); await expect(rij.nth(1)).toContainText("Bezig sinds"); await expect(rij.nth(2)).toContainText("Komt hierna");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="backuptests"]')).toEqual([]); await shot(page, "backuptests-bezig");
  // Het loopt vanzelf mee.
  const later = { timeout: 15_000 };
  zet({ gedaan: 41000, keer: 2, eerder: 12000 }); await expect(rij.nth(1)).toContainText("52%", later); await expect(rij.nth(1)).toContainText("Hij ging hier verder waar hij was."); await expect(rij.nth(1).locator("progress")).toHaveJSProperty("value", 52); await shot(page, "backuptests-verder");
  zet({ gedaan: 900, keer: 3 }); await expect(rij.nth(1)).toContainText("Dit is poging 3.", later);
  zet({ gedaan: undefined, van: undefined, eerder: undefined, keer: 3 }); await expect(rij.nth(1)).toContainText("Haalt eerst de database terug", later); await expect(rij.nth(1)).not.toContainText("poging");
  zet({}, { om: "rem", tot: Date.now() + 60_000 }); await expect(root).toContainText(/Je cloud stopte onverwacht tijdens deze test\. Hij gaat .* om \d\d:\d\d vanzelf verder\./, later); await expect(rij.nth(1)).toContainText("Wacht"); await expect(rij.nth(1)).not.toContainText("Bezig sinds"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "backuptests-wacht");
  zet({}, { om: "stil", tot: 0 }); await expect(root).toContainText("Je hebt hem stilgezet. Verder laten gaan kan bij Op de achtergrond.", later); await expect(root.getByRole("link", { name: "Op de achtergrond" })).toHaveAttribute("href", "#instellingen/achtergrond");
  // Klaar: de uitslag staat er, en die is open.
  stand.bezig = null; stand.tests = [{ id: 1001, at: Date.now(), uit: "goed", buiten: false, verslag: null, plekken: PLEKKEN }, ...stand.tests]; await expect(root.locator("summary", { hasText: "Per opslagplaats" })).toContainText("3 van 3", later); await expect(root.locator('details.fold[open] > summary')).toContainText("Per opslagplaats"); await expect(root.getByRole("button", { name: "Nu testen" })).toBeEnabled();
});

test("nog nooit getest, een losse server, en de weg erheen", async ({ page }) => {
  const { root } = await open(page, []); await expect(root.locator(".meer-status.warn")).toContainText("Nog niet getest"); await expect(root).toContainText("De volgende test begint binnen een kwartier."); await expect(root.locator("summary")).toHaveCount(1);
  await page.unroute("**/api/backuptests*"); await page.reload(); await expect(root).toContainText("Deze cloud draait op één losse server.");
});

test("op de computer staat alles onder elkaar", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 }); const { root } = await open(page, geschiedenis(9)); await expect(root.locator(".meer-group [data-test]")).toHaveCount(5); await expect(root.getByRole("heading", { name: "Alle tests" })).toBeVisible(); await shot(page, "backuptests-computer");
});
