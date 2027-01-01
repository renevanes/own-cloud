import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { volgLaden } from "../helpers/kaders.js";
import { mailklaarStand } from "../helpers/mailklaar.js";
// Geen lange pagina's op de telefoon: elk scherm past in ongeveer één scherm en een kwart. Wat langer is krijgt uitklapblokken (features/fold.js) of bladen.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });
const GRENS = 1.3, foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
const ga = async (page: Page, hash: string) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.evaluate("window.stil()"); };
const sec = (page: Page, naam: string) => page.locator(`.settings-sec[data-sec="${naam}"]`);
test.beforeEach(async ({ page, request }) => {
  await request.post("/__test/reset"); await page.addInitScript(volgLaden);
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("elk scherm past op de telefoon, ook een nieuw", async ({ page }) => {
  await page.request.post("/__test/opslag", { data: {} }); // met wat erin, want een leeg scherm is altijd kort
  await page.route("**/api/mailklaar", (r) => r.fulfill({ json: mailklaarStand() }));
  const alle = await page.evaluate(() => [...new Set([...[...document.querySelectorAll('[id^="tab-"]')].map((t) => t.id.slice(4)).filter((t) => !["instellingen", "deel"].includes(t)), "notities/nieuw",
    ...[...document.querySelectorAll<HTMLElement>("#settingsNav [data-sec]")].map((s) => `instellingen/${s.dataset.sec}`)])]);
  expect(alle.length).toBeGreaterThan(80); expect(alle).toEqual(expect.arrayContaining(["nodes", "instellingen/afspraken", "instellingen/telefoon"]));
  const lang: string[] = [];
  for (const hash of alle) { await ga(page, hash); const n = await schermen(page); if (n > GRENS) lang.push(`${hash}: ${n.toFixed(2)}`); }
  expect(lang).toEqual([]);
});

test("Regels: per onderwerp een blok, met erbij hoeveel regels er gelden", async ({ page }) => {
  await ga(page, "instellingen/afspraken"); const root = sec(page, "afspraken"), regel = root.locator('[data-lijst] [data-id="link-duur"]'), delen = root.locator("[data-lijst] > .regel-vak", { has: page.locator('[data-id="link-duur"]') });
  await expect(root.locator("[data-id]").filter({ visible: true })).toHaveCount(0); await foto(page, "regels");
  await delen.locator("> summary").click(); await regel.locator("summary").click();
  await regel.locator("[name=stand]").selectOption("voor"); await regel.locator("[name=waarde]").selectOption("30"); await regel.locator("button").click();
  // Na het opslaan staat hij nog open, met de nieuwe stand erbij.
  await expect(regel.locator("summary")).toContainText("Vooraf ingevuld: 30 dagen"); await expect(regel.locator("form")).toBeVisible(); await expect(delen.locator("> summary .fold-state")).toHaveText("1 regel"); await foto(page, "regels-open");
  // Je eigen keuzes staan in een eigen blok; er is er hooguit één open.
  await root.locator("summary", { hasText: "Voor jezelf" }).click(); await expect(regel).toBeHidden();
  const mijn = root.locator('[data-mij] [data-id="link-duur"]'); await expect(mijn.locator("summary")).toContainText("30 dagen"); await mijn.locator("summary").click();
  await mijn.locator("[name=waarde]").selectOption("1"); await expect(mijn.locator("summary")).toContainText("1 dag"); await expect(mijn.locator("[name=waarde]")).toBeFocused(); await foto(page, "regels-mij");
  // Uitbreidingen staan per pakket bij elkaar.
  await root.locator("summary", { hasText: "Onderdelen" }).click(); await expect(root.locator('[data-id="deel-pdf"]')).toBeHidden();
  await root.locator("summary", { hasText: "Documenten" }).click(); await expect(root.locator('[data-id="deel-pdf"]')).toBeVisible();
});

test("Meer: je apps en een kort blad van de winkel, en de pagina van elke app past ook", async ({ page }) => {
  await ga(page, "meer"); await expect(page.locator(".winkel-wenk")).toBeVisible(); await expect(page.locator(".stijl-rij img").first()).toBeVisible(); expect(await schermen(page)).toBeLessThanOrEqual(GRENS); await foto(page, "meer");
  await ga(page, "meer/winkel"); const rijen = page.locator("#meerList .winkel > li"); await expect(page.locator(".app-carrousel")).toBeVisible(); await expect(rijen).toHaveCount(3); expect(await schermen(page)).toBeLessThanOrEqual(GRENS); await foto(page, "meer-winkel");
  await page.locator('#meerList [data-soort="persoonlijk"]').click(); await expect(rijen).toHaveCount(3); await page.locator('#meerList [data-blad="1"]').click(); await expect(page.locator("#meerList .files-pager")).toContainText("2 van"); expect(await schermen(page)).toBeLessThanOrEqual(GRENS);
  const ids: string[] = await page.evaluate(async () => (await (await fetch("/api/uitbreidingen")).json()).pakketten.flatMap((p: any) => p.delen).map((o: any) => o.id)); expect(ids.length).toBeGreaterThan(20);
  // Ook met alles aan: de telefoon laat eerst twee rijen zien, en met één tik de rest.
  await page.evaluate(async (alle) => { for (const id of alle) await fetch(`/api/uitbreidingen/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ aan: true }) }); }, ids);
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); await ga(page, "meer"); const tegels = page.locator("#meerList .menu-apps > *"); await expect(tegels).toHaveCount(10); expect(await schermen(page)).toBeLessThanOrEqual(GRENS);
  await page.locator("#meerList [data-alles]").click(); expect(await tegels.count()).toBeGreaterThan(20); await expect(page.locator("#meerList [data-alles]")).toHaveCount(0);
  const lang: string[] = []; for (const id of [...ids, "mail", "kluis"]) { await ga(page, `meer/${id}`); await expect(page.locator("#meerApp h2")).toBeVisible(); const n = await schermen(page); if (n > 1.1) lang.push(`${id}: ${n.toFixed(2)}`); }
  expect(lang).toEqual([]);
});

test("Importeren: de uitleg klapt dicht als je begint, en tijdens het importeren zie je alleen de stand", async ({ page }) => {
  let running = true; const n = (added: number) => ({ added, updated: 0, skipped: 3, duplicates: 0, calendars: 2 });
  await ga(page, "instellingen/importeren"); await expect(page.locator("#importUitleg ol")).toBeVisible(); await expect(page.locator("#importMap")).toBeHidden(); await foto(page, "importeren");
  await page.route("**/api/import/status", (r) => r.fulfill({ json: { id: "x", status: running ? "running" : "done", running, error: null, progress: { phase: "mail", file: "takeout-20261226T080000Z-001.zip", mail: n(41250), calendar: n(812), photos: n(9120), contacts: n(312), notes: n(40), tasks: n(12), files: n(2210), mislukt: ["foto.heic"], log: Array.from({ length: 8 }, (_, i) => `Foto's van ${2015 + i}`) } } }));
  await ga(page, "vandaag"); await ga(page, "instellingen/importeren");
  await expect(page.locator("#importProgress")).toContainText("Bezig met mail"); await expect(page.locator("#importUitleg ol")).toBeHidden(); await expect(page.locator("#dropzone")).toBeHidden(); await foto(page, "importeren-loopt");
  expect(await schermen(page)).toBeLessThanOrEqual(GRENS);
  running = false; await expect(page.locator("#importProgress")).toContainText("Klaar met importeren", { timeout: 15_000 }); await expect(page.locator("#dropzone")).toBeVisible();
});

test("Telefoon in de app: alles dicht past op één scherm", async ({ page }) => {
  await page.addInitScript(() => {
    const aan = { on: true, permitted: true, last: 1, count: 214 };
    (window as any).EigenPhone = { openOnPhone() {}, widget() {}, whatsNew() {}, info: () => JSON.stringify({ version: "1.0", backgroundLogin: true, backup: { photos: true, videos: true, mappen: true, pending: 12, failed: 2, last: 1 }, calendar: aan, contacts: aan, notify: { all: true, permitted: true }, push: { on: true, available: true, connected: true, distributor: "ntfy" }, updates: { on: true, status: { auto: true, canInstall: true, available: "9.9" } }, slot: { on: true, kan: true, na: 0 } }) };
  });
  await page.goto("/#instellingen/telefoon"); await page.reload(); await expect(page.locator("#phoneApp summary")).toHaveCount(7); expect(await schermen(page)).toBe(1);
  // Is er al een nieuwe versie, dan hoef je er niet meer naar te zoeken.
  await page.locator("#phoneApp summary").last().click(); await expect(page.locator("#phoneInstall")).toBeVisible(); await expect(page.locator("#phoneCheck")).toHaveCount(0); await foto(page, "telefoon-app");
});

// Dezelfde stappen als op het nagebootste toestel (test/toestel/telefoon.ts), dat er pas laat achter komt.
test("Meldingen: een onderdeel onder Andere onderdelen instellen, en daarna sta je nog op dezelfde plek", async ({ page }) => {
  await ga(page, "#instellingen/meldingen"); const s = sec(page, "meldingen"), rij = s.locator('[data-soort="delen.uitnodiging"]'); await expect(rij).toBeHidden();
  for (const naam of ["Andere onderdelen", "Delen"]) await s.locator(`[data-fold="${naam}"] > summary`).click();
  await rij.click(); await page.locator("#meldingDlg [name=belang]").selectOption("dringend"); await page.locator("#meldingDlg button.primary").click();
  await expect(page.locator("#meldingDlg")).toBeHidden(); await expect(rij).toBeVisible();
});

test("een blok dat je net opent blijft open als het scherm zich op dat moment opnieuw tekent", async ({ page }) => {
  const open = await page.evaluate(async () => {
    const { foldSections } = await import("/features/fold.js" as string), root = document.createElement("div"), keep = {}; document.body.append(root);
    const teken = () => { root.innerHTML = "<h3>Een</h3><p>1</p><h3>Twee</h3><p>2</p>"; foldSections(root, keep); }, tik = (i: number) => root.querySelectorAll("summary")[i].click();
    const stand = async () => { teken(); await new Promise((r) => setTimeout(r, 50)); return [...root.querySelectorAll("details")].map((d) => d.open); };
    teken(); const uit = []; for (const i of [0, 1, 1]) { tik(i); uit.push(await stand()); }
    root.remove(); return uit;
  });
  expect(open).toEqual([[true, false], [false, true], [false, false]]);
});
