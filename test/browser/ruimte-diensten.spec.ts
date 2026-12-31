import { expect, test } from "@playwright/test";
import { openOp } from "./toestel.js";

const ruimte = { vrij: 12e9, server: "Praag" }, foto = (n: string) => (process.env.SCHERM ? { path: `${process.env.SCHERM}/${n}.png` } : null);

test("Google Drive noemt de server met de minste ruimte, en zegt waarom het wacht", async ({ page }) => {
  await page.request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  const b = { id: "k1", naam: "Google Drive", wijze: "halen", omgeving: null, aan: false, deelAdres: null, samen: false, elke: 600_000, stil: false, opnieuwAanmelden: false, fout: null as string | null, lezen: false, bezig: false, keuze: { alles: true, mappen: [], soorten: ["documenten", "fotos", "videos", "geluid", "overig"], vanaf: null, max: 0 },
    map: null, mapWeg: false, mapnaam: "Google Drive", mapBestaat: false, gelezen: 40, aantal: 40, bytes: 20e9, binnen: 0, nogBytes: 20e9, lijsten: {}, gekeken: null };
  let extra: object = {}; await page.context().route("**/api/gdrive?*", (r) => r.fulfill({ json: { reden: null, ...ruimte, ...extra, omgevingen: [], diensten: [], gekoppeld: [], bronnen: [b] } }));
  await openOp(page, "instellingen/googledrive"); const scherm = page.locator('[data-blok="googledrive"]');
  await expect(scherm.locator("[role=status]")).toHaveText("Er komen 40 bestanden mee, samen ongeveer 20 GB. Elke server bewaart alles. De minste ruimte is er op Praag: 12 GB vrij."); await expect(scherm).toContainText("Dit past niet in je vrije ruimte.");
  const f = foto("drive-minste-ruimte"); if (f) await page.screenshot(f);
  Object.assign(b, { aan: true, binnen: 12, fout: "Op Praag is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server. Daarna gaat het vanzelf verder." }); extra = { onbekend: ["Helsinki"] };
  await page.reload(); await expect(scherm).toContainText("Daarna gaat het vanzelf verder"); const g = foto("drive-wacht"); if (g) await page.screenshot(g);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Wat mist er nog: alles ophalen kan niet als het op één server niet past", async ({ page }) => {
  await page.request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); let vrij = 12e9, onbekend: string[] = [];
  const s = { id: "m1", address: "rene@voorbeeld.nl", on: true, days: 30, since: 1, periode: "30d", imported: 10, failed: 0, progress: { done: 1, total: 1 }, error: null, complete: true, telt: false, telFout: null, finished: null, telling: { totaal: 90_000, hier: 10, bytes: 11e9, klaar: 1, opgehaald: 10, jaren: [{ jaar: 2026, totaal: 90_000, hier: 10 }] } };
  await page.context().route("**/api/overzetten/stand", (r) => r.fulfill({ json: { owner: true, bronnen: [s], punten: [{ id: "mail:m1", soort: "mail", bron: "m1", zelf: true, af: false }], vrij, server: "Praag", ...(onbekend.length ? { onbekend } : {}) } }));
  await openOp(page, "instellingen/overzetten"); const sec = page.locator('.settings-sec[data-sec="overzetten"]'), dlg = page.locator("#overzettenDlg");
  await sec.locator('.meer-row[data-bron="m1"]').click(); await expect(dlg).toContainText("De minste ruimte is er op Praag: 12 GB vrij. Dat past niet."); await expect(dlg.getByRole("button", { name: "Alles ophalen" })).toHaveCount(0);
  await expect(dlg).toContainText("Alles ophalen kost ongeveer 13,2 GB."); const f = foto("ophalen-past-niet"); if (f) { await dlg.evaluate((d) => Promise.all(d.getAnimations({ subtree: true }).map((x) => x.finished))); await page.screenshot(f); }
  vrij = 90e9; onbekend = ["Helsinki"]; await page.reload(); await sec.locator('.meer-row[data-bron="m1"]').click(); await expect(dlg).toContainText("Helsinki zegt nu niet hoeveel er vrij is"); await expect(dlg.getByRole("button", { name: "Alles ophalen" })).toBeVisible();
});
