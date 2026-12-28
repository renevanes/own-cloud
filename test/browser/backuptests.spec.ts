import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const DAG = 864e5, NU = Date.now();
const goed = (naam: string, land: string, o = {}) => ({ naam, land, ok: true, reden: null, melding: null, tot: NU - 2 * DAG, duur: 38 * 60_000, totaal: 78415, goed: 78415, mist: 0, stuk: 0, archief: 0, bytes: 16.13e9, inhoud: { mails: 76720, afspraken: 812, fotos: 1340, bestanden: 355 }, ...o });
const PLEKKEN = [goed("Amsterdam · Scaleway", "NL"), goed("Parijs · Scaleway", "FR", { archief: 12 }), goed("Frankfurt · UpCloud", "DE")];
const MIS = [PLEKKEN[0], goed("Parijs · Scaleway", "FR", { ok: false, reden: "bestanden", goed: 78412, mist: 2, stuk: 1 }), goed("Frankfurt · UpCloud", "DE", { ok: false, reden: "anders", melding: "socket hang up", totaal: null, goed: null, inhoud: null, bytes: null, tot: null, duur: 900 })];
const geschiedenis = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 1000 - i, at: NU - (2 + i * 7) * DAG, ok: i !== 3, plekken: i === 3 ? MIS : i === 24 ? [] : PLEKKEN }));
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
/** Steekt er in dit vak iets uit? */
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

async function open(page: Page, tests: object[], o: object = {}) {
  const stand = { bezig: null as number | null, tests };
  await page.request.post("/__test/reset");
  await page.route("**/api/backuptests*", (r) => {
    const voor = Number(new URL(r.request().url()).searchParams.get("voor") ?? Infinity), l = stand.tests as { id: number; ok: boolean; at: number }[], gelukt = l.find((t) => t.ok)?.at ?? null;
    return r.fulfill({ json: { cluster: true, elkeDagen: 7, aantal: l.length, mislukt: l.filter((t) => !t.ok).length, gelukt, bezig: stand.bezig, volgende: l[0] ? l[0].at + (l[0].ok ? 7 * DAG : 3600e3) : null, tests: l.filter((t) => t.id < voor).slice(0, 20), ...o } });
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
  await page.route("**/api/health/fix", (r) => { gevraagd = r.request().postDataJSON().action; stand.bezig = Date.now(); return r.fulfill({ json: { ok: true, message: "" } }); });
  await root.getByRole("button", { name: "Nu testen" }).click();
  await expect(root.getByRole("button", { name: "Bezig met testen" })).toBeDisabled(); await expect(root.locator('[role="status"]')).toContainText("De test is gestart"); await expect(root).toContainText("Er loopt nu een test, sinds vandaag om"); expect(gevraagd).toBe("drill:run"); await shot(page, "backuptests-loopt");
  stand.bezig = null; stand.tests = [{ id: 1001, at: Date.now(), ok: false, plekken: MIS }, ...stand.tests];
  await expect(root.locator(".meer-status.fail")).toContainText("De laatste test mislukte", { timeout: 15_000 }); await expect(root.getByRole("button", { name: "Nu testen" })).toBeEnabled(); await expect(root).toContainText(/De volgende poging is .* om \d\d:\d\d\. Mislukt die ook, dan wacht je cloud steeds langer\./); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await expect(root.locator("summary", { hasText: "Per opslagplaats" })).toContainText("1 van 3"); await shot(page, "backuptests-net-mislukt");
  await root.locator(".meer-status").click(); await expect(page.locator("#backuptestDlg")).toContainText("Test mislukt");
});

test("nog nooit getest, een losse server, en de weg erheen", async ({ page }) => {
  const { root } = await open(page, []); await expect(root.locator(".meer-status.warn")).toContainText("Nog niet getest"); await expect(root).toContainText("De volgende test begint binnen een kwartier."); await expect(root.locator("summary")).toHaveCount(1);
  await page.unroute("**/api/backuptests*"); await page.reload(); await expect(root).toContainText("Deze cloud draait op één losse server.");
});

test("op de computer staat alles onder elkaar", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 }); const { root } = await open(page, geschiedenis(9)); await expect(root.locator(".meer-group [data-test]")).toHaveCount(5); await expect(root.getByRole("heading", { name: "Alle tests" })).toBeVisible(); await shot(page, "backuptests-computer");
});
