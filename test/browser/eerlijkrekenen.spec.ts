import { test, expect, type Page } from "@playwright/test";
import { inTaal } from "./toestel.js";
// De nagebootste stand komt via de route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const NU = Date.now(), DAG = 864e5, nul = { gewoon: 0, zuinig: 0, archief: 0 }, KEUS = { wijze: "profiel", dagen: 90, geldt: { dagen: 90, backup: "zuinig" }, wacht: { gewoon: 90, groot: 45, soms: 180, vaak: 360 } };
const opslag = (naam: string, bedrijf: string, plek: string, prijs: object, o = {}) => ({ naam, doel: "replica", bedrijf, plek, stap: null, prijs: { gewoon: null, zuinig: null, archief: null, ophalen: null, uitArchief: null, ...prijs }, duurder: false, heeft: { zuinig: true, archief: false, gebouw: false }, proef: null, ...o });
const SOORTEN = { enabled: true, opties: { slim: true, oud: true, inpakken: true, koppelen: true, opslagInpakken: false }, log: [], dagen: [30, 90, 365], profiel: "Goede balans", eenKopie: false, werkopslag: true, gemeten: 0, klein: 0, vast: [], stand: null, vanzelf: { stand: "aan", vanaf: 1, telt: false, kan: true, reden: null },
  soorten: ["fotos", "mail", "bestanden"].map((id) => ({ id, ...KEUS })), wijzen: Object.fromEntries(["profiel", "snel", "goedkoop", "archief"].map((w) => [w, { lagen: [], scheelt: 0 }])),
  opslagen: [opslag("ovh-gra", "OVHcloud", "Gravelines", { gewoon: 0.00661, zuinig: 0.003726, ophalen: 0.003725 }, { duurder: true }), opslag("ovh-eu-west-par", "OVHcloud", "Parijs", { gewoon: 0.01303, zuinig: 0.008845, ophalen: 0.003725 }),
    opslag("scaleway-fr-par", "Scaleway", "Parijs", { gewoon: 0.01606, zuinig: 0.00803, ophalen: 0, archief: 0.00254, uitArchief: 0.009 }, { doel: "backup", heeft: { zuinig: true, archief: true, gebouw: true } }), opslag("aws-eu-central-1", "Amazon", "Frankfurt", {}, { heeft: { zuinig: true, archief: true } })] };
const plek = (naam: string, land: string, o = {}) => ({ naam, land, stand: "goed", gelukt: NU - 3600e3, at: NU - 3600e3, totaal: 900, mist: 0, stuk: 0, deel: 1, ...o });
const DOELEN = ["compleet", "heel", "terug", "ramp", "hack"].map((id) => ({ id, stand: "goed", gelukt: NU - DAG, dagen: 30, standaard: 30, eigen: false, keuzes: [30, 90], volgende: NU + DAG, plek: null, bezig: null,
  plekken: id === "heel" ? [plek("Parijs · OVHcloud", "FR", { later: 1240 }), plek("Parijs · Scaleway", "FR", { archief: 300, archiefproef: { at: NU - 9 * DAG, goed: 5, mis: 0 } }), plek("Warschau · Scaleway", "PL", { stand: "mis", stuk: 1, archiefproef: { at: NU - 9 * DAG, goed: 4, mis: 1 } })] : [plek("Parijs · Scaleway", "FR")] }));
async function nabootsen(page: Page) {
  await page.context().route(/\/api\/cluster\/opslagsoorten$/, (r) => r.fulfill({ json: SOORTEN }));
  await page.context().route(/\/api\/cluster\/opslagsoorten\/servers/, (r) => r.fulfill({ json: { servers: [] } }));
  await page.context().route(/\/api\/backuptests(\?.*)?$/, (r) => r.fulfill({ json: { cluster: true, doelen: DOELEN, aantal: 0, mislukt: 0, leeg: 0, bezig: null, gevuld: true, tests: [] } }));
}
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };

for (const taal of ["nl", "en"] as const) test(`wat eruit halen kost, en wat minder vaak wordt nagekeken (${taal})`, async ({ page: eerste, request }) => {
  await request.post("/__test/reset"); await nabootsen(eerste);
  await eerste.goto("/"); await eerste.locator("#password").fill("browser-test-password"); await eerste.locator("#loginForm button.primary").click(); await expect(eerste.locator("#app")).toBeVisible();
  const page = taal === "en" ? await inTaal(eerste, "en") : eerste; if (page !== eerste) await nabootsen(page);
  const z = (nl: string, en: string) => (taal === "en" ? en : nl), errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/#instellingen/opslagsoorten"); const root = page.locator('.settings-sec[data-sec="opslagsoorten"]'), prijzen = root.locator("dl.pf-gevolg");
  await root.locator("summary", { hasText: z("Prijzen", "Prices") }).click();
  const niet = z("Met het nakijken erbij is dit nu niet goedkoper. Je cloud gebruikt het daarom niet.", "With the checks included, this is not cheaper right now, so your cloud does not use it.");
  await expect(prijzen.nth(0)).toContainText(niet); await expect(prijzen.nth(0)).toContainText(z("Eruit halen kost", "Taking it out costs"));
  await expect(prijzen.nth(1)).toContainText(z("Eruit halen kost", "Taking it out costs")); await expect(prijzen.nth(1)).not.toContainText(niet);
  await expect(prijzen.nth(2)).not.toContainText(z("Eruit halen kost", "Taking it out costs")); await expect(prijzen.nth(2)).toContainText("0,90".replace(",", z(",", ".")));
  await expect(prijzen.nth(3)).toContainText(z("Prijs onbekend", "Price unknown")); await expect(prijzen.nth(3)).not.toContainText(niet);
  await prijzen.nth(0).scrollIntoViewIfNeeded(); expect(await past(page, '.settings-sec[data-sec="opslagsoorten"]')).toEqual([]); await shot(page, `prijzen-${taal}`);

  await page.goto("/#instellingen/backuptests"); await page.locator('[data-doel="heel"]').click(); const li = page.locator("#backupdoelDlg li");
  await expect(li.nth(0)).toContainText(z("Nu overgeslagen omdat ophalen hier geld kost: 1.240.", "Skipped this time because downloading costs money here:"));
  await expect(li.nth(1)).toContainText(z("haalde je cloud 5 bestanden uit het archief. Ze waren heel.", "your cloud took 5 files out of the archive. They were intact."));
  await expect(li.nth(2)).toContainText(z("Beschadigd: 1.", "Damaged: 1.")); expect(await past(page, "#backupdoelDlg")).toEqual([]); await shot(page, `heel-${taal}`);
  expect(errors).toEqual([]);
});
