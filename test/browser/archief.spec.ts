/** Bestanden archiveren, meer tegelijk kiezen en terughalen (web/features/archief.js en bestandkeuze.js). De opslag buiten de server is nagebootst; test/archief.test.ts doet de echte regels. */
import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };
const map = async (page: Page, naam: string) => (await (await page.request.post("/api/bestanden/map", { data: { naam } })).json()).id as number;
const upload = async (page: Page, naam: string, in_ = 0) => (await (await page.request.post(`/api/bestanden/upload${in_ ? `?map=${in_}` : ""}`, { multipart: { lastModified: String(Date.now() - 864e5), file: { name: naam, mimeType: "text/plain", buffer: Buffer.from(naam) } } })).json())[0].id as number;
const KAN = { archief: true, diep: true, werk: true, waarom: null }, tel = (aantal: number) => ({ aantal, bytes: aantal * 2e9, server: aantal * 2e9, klein: 0, archief: { scheelt: 0.05 }, diep: { scheelt: 0.24, terug: 0.036 } });

test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("op de telefoon: vooraf zien, archiveren, ongedaan maken, en iets uit het diepe archief terughalen", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 });
  await map(page, "Vakantie 2019"); const film = await upload(page, "film.txt"), brief = await upload(page, "brief.txt");
  const gevraagd: any[] = [], merk = new Map<number, object>([[brief, { wijze: "archief", ver: true }]]); let plek: any = { opent: "wachten", komt: null, terugKost: 0.018, mijn: true };
  // De echte lijst, met erbij wat de opslag ervan zou zeggen.
  await page.context().route(/\/api\/bestanden\?/, async (r) => { const a = await r.fetch(), j = await a.json(); for (const f of j.items) if (merk.has(f.id)) f.opslag = merk.get(f.id); await r.fulfill({ response: a, json: j }); });
  await page.context().route(/\/api\/bestanden\/archief\/vooraf$/, (r) => r.fulfill({ json: { kan: KAN, al: 0, gedeeld: 1, zonder: tel(2), met: tel(3) } }));
  await page.context().route(/\/api\/bestanden\/archief$/, (r) => { gevraagd.push(r.request().postDataJSON()); return r.fulfill({ json: { aantal: 2, bytes: 4e9, overgeslagen: 1 } }); });
  await page.context().route(/\/api\/bestanden\/archief\/terug$/, (r) => { gevraagd.push(r.request().postDataJSON()); plek = { ...plek, komt: Date.now() }; return r.fulfill({ json: { klaar: 0, komt: 1 } }); });
  await page.context().route(new RegExp(`/api/bestanden/${film}/opslag$`), (r) => r.fulfill({ json: plek }));
  await page.goto("/#bestanden"); const rij = (naam: string) => page.locator("#fileList li", { hasText: naam }), dlg = page.locator("#archiefDlg"), sel = page.locator(".bestand-balk");
  await expect(rij("brief.txt").getByRole("img")).toHaveAttribute("aria-label", "Archief. Opent iets later"); await expect(rij("brief.txt")).toContainText("archief"); await foto(page, "telefoon-lijst");

  // Eén map archiveren, met eerst wat het oplevert.
  await rij("Vakantie 2019").locator("[data-more]").click(); await foto(page, "telefoon-menu"); await page.getByRole("button", { name: "Archiveren" }).click();
  await expect(dlg).toContainText("2 bestanden, samen 4 GB"); await expect(dlg).toContainText("€ 0,05 per maand"); await foto(page, "telefoon-archiveren");
  await dlg.getByText("Diep archief").click(); await expect(dlg).toContainText("€ 0,24 per maand"); await expect(dlg).toContainText("Alles terughalen kost ongeveer € 0,04");
  await dlg.locator("[name=ook]").check(); await expect(dlg).toContainText("3 bestanden, samen 6 GB"); await foto(page, "telefoon-diep");
  await dlg.locator("button.primary").click(); await expect(page.locator("#melding")).toContainText("2 bestanden staan in het archief"); await vensterDicht(page);
  expect(gevraagd.at(-1)).toMatchObject({ wijze: "diep", ook: true });
  await page.locator("#melding button").click(); await expect.poll(() => gevraagd.at(-1).blijvend).toBe(true);

  // Een bestand dat eerst terug moet: geen lege pagina, maar hoe lang het duurt en wat het kost.
  plek = { ...plek, komt: null }; merk.set(film, { wijze: "diep", ver: true }); await page.reload();
  await rij("film.txt").locator("[data-open]").click(); await expect(dlg).toContainText("Het kost ongeveer € 0,02"); await expect(page.locator("#fileViewer")).toBeHidden(); await foto(page, "telefoon-terughalen");
  await dlg.getByRole("button", { name: "Terughalen" }).click(); await expect(dlg).toContainText("Wordt teruggehaald"); expect(gevraagd.at(-1)).toEqual({ ids: [film] }); await foto(page, "telefoon-onderweg");
  plek = { opent: "meteen", komt: null, mijn: true }; merk.set(film, { wijze: "diep" }); await expect(dlg).toContainText("Staat klaar"); await dlg.getByRole("button", { name: "Openen" }).click(); await expect(page.locator("#fileViewer")).toBeVisible();
  await page.locator("#fileViewer [data-shut]").click(); await vensterDicht(page);

  // Meer tegelijk: beginnen in het menu, alles kiezen, en in één keer naar het archief.
  await rij("film.txt").locator("[data-more]").click(); await page.getByRole("button", { name: "Meer tegelijk kiezen" }).click(); await expect(sel.locator("b")).toHaveText("1"); await vensterDicht(page);
  await rij("Vakantie 2019").locator("[data-open]").click(); await expect(sel.locator("b")).toHaveText("2"); await foto(page, "telefoon-kiezen");
  await sel.getByRole("button", { name: "Archiveren" }).click(); await expect(dlg).toContainText("2 gekozen"); await dlg.locator("button.primary").click(); await vensterDicht(page); await expect(sel).toBeHidden(); expect(gevraagd.at(-1).ids).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); expect(errors).toEqual([]);
  await page.context().unrouteAll({ behavior: "ignoreErrors" }); // na het archiveren ververst de lijst nog een keer; dat antwoord mag de proef niet laten vallen
});

test("op de computer: met Ctrl en Shift kiezen, verplaatsen en weggooien, en dat ongedaan maken", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 1200, height: 860 });
  const doel = await map(page, "Doel"); for (const n of ["a.txt", "b.txt", "c.txt", "d.txt"]) await upload(page, n);
  await page.goto("/#bestanden"); const rij = (naam: string) => page.locator("#fileList li", { hasText: naam }), sel = page.locator(".bestand-balk"), namen = async (m = 0) => (await (await page.request.get(`/api/bestanden${m ? `?map=${m}` : ""}`)).json()).items.map((f: any) => f.naam);
  await rij("a.txt").locator("[data-open]").click({ modifiers: ["Control"] }); await rij("c.txt").locator("[data-open]").click({ modifiers: ["Shift"] }); await expect(sel.locator("b")).toHaveText("3"); await expect(rij("b.txt").locator("[data-open]")).toHaveAttribute("aria-pressed", "true"); await foto(page, "computer-kiezen");
  await sel.getByRole("button", { name: "Verplaatsen" }).click(); await page.locator("dialog:modal [data-map]", { hasText: "Doel" }).click(); await page.locator("dialog:modal [data-klaar]").click();
  await expect(page.locator("#melding")).toContainText("3 bestanden verplaatst naar Doel"); await expect.poll(() => namen(doel)).toEqual(["a.txt", "b.txt", "c.txt"]); await expect(sel).toBeHidden(); await vensterDicht(page);
  await page.locator("#melding button").click(); await expect.poll(() => namen()).toEqual(["Doel", "a.txt", "b.txt", "c.txt", "d.txt"]); await expect(rij("a.txt")).toBeVisible();
  await rij("a.txt").locator("[data-open]").click({ modifiers: ["Control"] }); await sel.getByRole("button", { name: "Alles kiezen" }).click(); await expect(sel.locator("b")).toHaveText("5"); await rij("d.txt").locator("[data-open]").click(); await expect(sel.locator("b")).toHaveText("4");
  await sel.getByRole("button", { name: "Naar de prullenbak" }).click(); await expect(page.locator("#melding")).toContainText("4 bestanden en mappen naar de prullenbak"); await expect.poll(() => namen()).toEqual(["d.txt"]);
  await page.locator("#melding button").click(); await expect.poll(() => namen()).toHaveLength(5);
  await rij("a.txt").locator("[data-open]").click({ modifiers: ["Control"] }); await page.keyboard.press("Escape"); await expect(sel).toBeHidden(); expect(errors).toEqual([]);
});

test("het scherm Archief: wat erin staat, hoe ver het terughalen is en iets eruit halen", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 });
  const nu = Date.now(), items = Array.from({ length: 9 }, (_, i) => ({ id: 100 + i, naam: i ? `Map van ${2010 + i}` : "Scans van oude fotoboeken", isMap: true, map: null, wijze: i % 3 ? "archief" : "diep", sinds: nu - i * 864e5, door: "zelf", aantal: 12 + i, bytes: (i + 1) * 1.4e9 }));
  let klaar = 3; const eruit: any[] = [];
  await page.context().route(/\/api\/bestanden\/archief$/, (r) => r.fulfill({ json: { kan: { ...KAN, werk: false }, terugKost: 0.009, items, terug: [{ gevraagd: nu - 3.6e6, aantal: 8, klaar: klaar, naam: "scan-01.pdf", id: null, map: 100, uiterlijk: nu + 8e7 }] } }));
  await page.context().route(/\/api\/bestanden\/archief\/terug$/, (r) => { eruit.push(r.request().postDataJSON()); items.shift(); return r.fulfill({ json: { klaar: 12, komt: 0 } }); });
  await page.goto("/#instellingen/archief"); const root = page.locator('.settings-sec[data-sec="archief"]'), dlg = page.locator("#archiefDlg");
  await expect(root.locator("[data-ding]")).toHaveCount(6); await expect(root).toContainText("Diep archief. 12 bestanden"); await foto(page, "telefoon-archief");
  await root.getByRole("button", { name: "Volgende bladzijde" }).click(); await expect(root.locator("[data-ding]")).toHaveCount(3); await root.getByRole("button", { name: "Vorige bladzijde" }).click();
  await root.locator("summary", { hasText: "Teruggehaald" }).click(); await expect(root).toContainText("3 van 8 zijn er"); await foto(page, "telefoon-onderweg-lijst"); klaar = 8; await expect(root).toContainText("Staat klaar", { timeout: 20_000 });
  await root.locator("summary", { hasText: "Hoe het werkt" }).click(); await expect(root).toContainText("€ 0,90 per 100 GB"); await foto(page, "telefoon-hoe");
  await root.locator("summary", { hasText: "In het archief" }).click(); await root.locator("[data-ding]").first().click(); await foto(page, "telefoon-ding"); await dlg.getByRole("button", { name: "Uit het archief halen" }).click();
  await expect(page.locator("#melding")).toContainText("Staat niet meer in het archief"); expect(eruit).toEqual([{ ids: [100], blijvend: true }]); await expect(root.locator("[data-ding]").first()).toContainText("Map van 2011"); expect(errors).toEqual([]);
});

test("zonder tweede back-up zegt Archiveren waarom het nog niet kan", async ({ page }) => {
  await upload(page, "brief.txt"); await page.goto("/#bestanden");
  await page.locator("#fileList li", { hasText: "brief.txt" }).locator("[data-more]").click(); await page.getByRole("button", { name: "Archiveren" }).click();
  await expect(page.locator("#archiefDlg")).toContainText("Archiveren kan zodra je er opslag buiten je server bij hebt"); await expect(page.locator("#archiefDlg a")).toHaveAttribute("href", "#instellingen/clouds");
});
