/** Het voorstel en de regels op het scherm Archief (web/features/archiefregels.js). De opslag buiten de server is nagebootst; test/archiefregels.test.ts doet het echte rekenen. */
import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };
const KAN = { archief: true, diep: true, werk: true, waarom: null }, nu = Date.now(), DAG = 864e5;

test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("een voorstel in één keer goedkeuren, ongedaan maken, en de rest laten staan", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const g = (i: number, naam: string | null, heel: boolean, pad = "") => ({ sleutel: `${heel ? "heel" : "los"}:${i}:archief`, heel, map: i || null, naam, pad, aantal: 10 + i, bytes: (i + 1) * 1e9, laatst: nu - 500 * DAG, wijze: "archief", scheelt: (i + 1) * 0.01 });
  let groepen = [g(3, "Vakantie 2019", true, "Foto's van thuis"), g(2, "Werk", false), g(1, "Scans", true), g(0, null, false), ...[4, 5, 6].map((i) => g(i, `Project ${i}`, true, "Oude projecten"))]; const gevraagd: any[] = [];
  await page.context().route(/\/api\/bestanden\/archief$/, (r) => r.fulfill({ json: { kan: KAN, terugKost: 0.009, items: [], terug: [], klaar: { aantal: 1, bytes: 1e10 }, regels: [{ id: "", soort: "alles", ding: "", dagen: 365, wijze: "archief", hoe: "voorstel", gezet: 0, naam: null, eigen: false }] } }));
  await page.context().route(/\/archief\/voorstel$/, (r) => r.fulfill({ json: { groepen, aantal: 91, bytes: groepen.reduce((a, x) => a + x.bytes, 0) } }));
  await page.context().route(/\/archief\/antwoord$/, (r) => { const b = r.request().postDataJSON(); gevraagd.push(b); const weg = [...(b.ja ?? []), ...(b.nee ?? [])]; groepen = groepen.filter((x) => !weg.includes(x.sleutel)); return r.fulfill({ json: { aantal: 80, bytes: 1, ids: [3, 1], overgeslagen: 0 } }); });
  await page.context().route(/\/archief\/terug$/, (r) => { gevraagd.push(r.request().postDataJSON()); return r.fulfill({ json: { klaar: 2, komt: 0 } }); });
  await page.goto("/#instellingen/archief"); const root = page.locator('.settings-sec[data-sec="archief"]'), vink = root.locator("[data-groep]");
  await expect(vink).toHaveCount(5); await expect(root).toContainText("Er gebeurt niets voordat jij het goedkeurt"); await expect(root.locator("[data-som]")).toHaveText("91 bestanden, samen 28 GB. Het scheelt ongeveer € 0,28 per maand."); await foto(page, "voorstel");
  await root.getByLabel("Los in Werk").uncheck(); await expect(root.locator("[data-som]")).toContainText("79 bestanden, samen 25 GB");
  await root.getByRole("button", { name: "Volgende bladzijde" }).click(); await expect(vink).toHaveCount(2); await root.getByRole("button", { name: "Vorige bladzijde" }).click(); await expect(root.getByLabel("Los in Werk")).not.toBeChecked();
  await root.getByRole("button", { name: "Archiveren", exact: true }).click(); await expect(page.locator("#melding")).toContainText("80 bestanden staan in het archief"); expect(gevraagd[0].ja).toHaveLength(6); expect(gevraagd[0].ja).not.toContain("los:2:archief");
  await expect(vink).toHaveCount(1); await page.locator("#melding button").click(); await expect.poll(() => gevraagd.at(-1)).toEqual({ ids: [3, 1], blijvend: true });
  await root.getByRole("button", { name: "Laten staan" }).click(); await expect(page.locator("#melding")).toContainText("een jaar niets meer over"); expect(gevraagd.at(-1).nee).toEqual(["los:2:archief"]); await expect(root).toContainText("Er is nu niets om te archiveren");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); expect(errors).toEqual([]);
});

test("regels: de standaard aanpassen, een map en een soort erbij, en er weer af", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const id = (await (await page.request.post("/api/bestanden/map", { data: { naam: "Filmpjes van vroeger" } })).json()).id as number;
  const alles = { id: "", soort: "alles", ding: "", dagen: 365, wijze: "archief", hoe: "voorstel", gezet: 0, naam: null as string | null, eigen: false }; let regels: any[] = [alles]; const gezet: any[] = [];
  await page.context().route(/\/api\/bestanden\/archief$/, (r) => r.fulfill({ json: { kan: KAN, terugKost: 0.009, items: [], terug: [], klaar: null, regels } }));
  await page.context().route(/\/archief\/voorstel$/, (r) => r.fulfill({ json: { groepen: [], aantal: 0, bytes: 0 } }));
  await page.context().route(/\/archief\/regels(\/.*)?$/, (r) => {
    if (r.request().method() === "DELETE") regels = regels.filter((x) => !r.request().url().endsWith(`/${x.id}`)); else { const b = r.request().postDataJSON(); gezet.push(b); regels = [...regels.filter((x) => x.soort !== b.soort || x.ding !== b.ding), { ...b, id: `r${gezet.length}`, gezet: nu, naam: b.soort === "map" ? "Filmpjes van vroeger" : null, eigen: true }]; }
    if (!regels.some((x) => x.soort === "alles")) regels.unshift(alles); return r.fulfill({ json: { ok: true } });
  });
  await page.goto("/#instellingen/archief"); const root = page.locator('.settings-sec[data-sec="archief"]'), dlg = page.locator("#archiefDlg");
  await root.locator("summary", { hasText: "Wanneer iets naar het archief mag" }).click(); await expect(root.locator("[data-aregel]")).toHaveCount(1); await expect(root.locator("[data-aregel='0']")).toContainText("Standaard, zo hebben wij het gezet"); await foto(page, "regels");
  await root.locator("[data-aregel='0']").click(); await foto(page, "regel-alles"); await dlg.locator("[name=dagen]").selectOption({ label: "twee jaar" }); await dlg.locator("[name=hoe]").selectOption({ label: "Vanzelf archiveren" }); await expect(dlg.locator("[data-uitleg]")).toContainText("Eén keer per dag");
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await vensterDicht(page); await expect(root.locator("[data-aregel='0']")).toContainText("Gaat vanzelf naar het archief na twee jaar niet openen. Zelf gekozen op"); expect(gezet[0]).toEqual({ soort: "alles", ding: "", dagen: 730, wijze: "archief", hoe: "vanzelf" });

  await root.getByRole("button", { name: "Regel voor een map" }).click(); await page.locator("dialog:modal [data-map]", { hasText: "Filmpjes van vroeger" }).click(); await page.locator("dialog:modal [data-klaar]").click();
  await expect(dlg).toContainText("Filmpjes van vroeger"); await dlg.locator("[name=wijze]").selectOption("diep"); await foto(page, "regel-map"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await vensterDicht(page);
  await expect(root.locator("[data-aregel]")).toHaveCount(2); expect(gezet[1]).toEqual({ soort: "map", ding: String(id), dagen: 365, wijze: "diep", hoe: "voorstel" });
  await root.getByRole("button", { name: "Regel voor een soort" }).click(); await dlg.locator("[name=ding]").selectOption({ label: "Documenten" }); await dlg.locator("[name=hoe]").selectOption({ label: "Nooit archiveren" }); await expect(dlg.locator("[name=dagen]")).toBeHidden(); await dlg.getByRole("button", { name: "Opslaan" }).click(); await vensterDicht(page);
  await expect(root).toContainText("Gaat nooit naar het archief"); await foto(page, "regels-drie");
  await root.locator("[data-aregel]", { hasText: "Alles" }).click(); await dlg.getByRole("button", { name: "Terug naar standaard" }).click(); await vensterDicht(page); await expect(root).toContainText("Standaard, zo hebben wij het gezet"); expect(errors).toEqual([]);
});
