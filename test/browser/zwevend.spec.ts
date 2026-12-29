import { test, expect, type Page } from "@playwright/test";

let hoofd: Record<string, string>;
test.beforeEach(async ({ request }) => { hoofd = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/__test/assistent"); });
async function open(page: Page, hash: string) {
  await page.goto(`/#${hash}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const stel = async (page: Page, vraag: string) => { await page.locator("#aiForm textarea").fill(vraag); await page.keyboard.press("Enter"); };
/** Het zwevende icoon staat uit tot iemand het aanzet; de knop rechtsboven is er altijd (die meet vasteplek.spec.ts). */
const knop = (page: Page) => page.getByRole("button", { name: "Assistent openen" });
test.beforeEach(({ page }) => page.addInitScript(() => { if (self !== top) return; if (!sessionStorage.zweeft) { sessionStorage.zweeft = "1"; localStorage.setItem("assistentZwevend", "aan"); } }));

test("telefoon: het icoon staat op elk scherm, vrij van andere knoppen", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  for (let i = 0; i < 14; i++) { await request.post("/__test/mail", { data: { subject: `Bericht ${i}` } }); await request.post("/api/taken", { headers: hoofd, data: { titel: `Taak ${i}` } }); await request.post("/api/notities", { headers: hoofd, data: { titel: `Notitie ${i}`, tekst: "x" } }); await request.post("/api/contacts", { headers: hoofd, data: { name: `Naam ${i}`, email: `n${i}@x.test` } }); await request.post("/api/bestanden/map", { headers: hoofd, data: { naam: `Map ${i}` } }); }
  await open(page, "vandaag");
  const mis: string[] = [];
  for (const hash of ["vandaag", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "contacten", "meldingen", "zoeken", "meer", "instellingen", "instellingen/assistent", "instellingen/beveiliging"]) {
    await page.evaluate((h) => { location.hash = `#${h}`; }, hash); await page.waitForTimeout(350);
    if (hash === "zoeken") await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(knop(page), hash).toBeVisible(); await foto(page, `z-${hash.replace("/", "-")}`);
    // Helemaal naar beneden geschoven ligt er niets onder waar je op moet tikken.
    mis.push(...await page.evaluate((h) => {
      for (const el of document.querySelectorAll<HTMLElement>("#app .tab:not([hidden]), #app .tab:not([hidden]) *")) if (el.scrollHeight > el.clientHeight + 2) el.scrollTop = 1e6;
      const k = document.querySelector("#aiZweef")!.getBoundingClientRect(), balk = document.querySelector(".topbar")!.getBoundingClientRect();
      const raak = (r: DOMRect) => r.width > 0 && r.left < k.right && r.right > k.left && r.top < k.bottom && r.bottom > k.top;
      return [...(raak(balk) ? [`${h}: balk`] : []), ...[...document.querySelectorAll<HTMLElement>("#app .tab:not([hidden]) :is(button, a, input, summary, li, .day)")].filter((e) => e.checkVisibility() && raak(e.getBoundingClientRect())).map((e) => `${h}: ${e.tagName} ${e.id || e.className} ${e.textContent!.trim().slice(0, 20)}`)];
    }, hash));
  }
  expect(mis).toEqual([]);
});

test("telefoon: het gesprek opent over het scherm en de terugknop sluit het", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  const morgen = new Date(); morgen.setDate(morgen.getDate() + 1); morgen.setHours(15, 0, 0, 0);
  await request.post("/api/events", { headers: hoofd, data: { title: "Tandarts", start: morgen.getTime(), end: morgen.getTime() + 36e5 } });
  await open(page, "mail"); await page.locator("#messages li").first().click(); await expect(page.locator("#reader h2")).toBeVisible();
  await knop(page).click(); const paneel = page.getByRole("dialog", { name: "Assistent" }); await expect(paneel).toBeVisible(); await expect(knop(page)).toBeHidden();
  await stel(page, "Wat staat er morgen in mijn agenda?"); await expect(paneel.locator("[data-bron]").first()).toContainText("Tandarts"); await foto(page, "z-paneel");
  // Terug: het gesprek is weg, het bericht staat er nog. Opnieuw openen toont hetzelfde gesprek.
  await page.goBack(); await expect(paneel).toBeHidden(); await expect(page.locator("#reader h2")).toBeVisible();
  await knop(page).click(); await expect(paneel.locator(".ai-ik")).toHaveCount(1);
  // Een opdracht aanpassen opent erboven; terug brengt je bij het gesprek.
  await stel(page, "Zet morgen 11 uur kapper in mijn agenda"); await paneel.locator("[data-pas]").click(); await expect(page.locator("#eventForm input[name=title]")).toHaveValue("Kapper");
  await page.goBack(); await expect(page.locator("#eventDlg")).toBeHidden(); await expect(paneel).toBeVisible();
  // Een bron sluit het gesprek en opent de afspraak.
  await paneel.locator("[data-bron]").first().click(); await expect(paneel).toBeHidden(); await expect(page.locator("#eventForm input[name=title]")).toHaveValue("Tandarts");
  await page.goBack(); await expect(page.locator("#eventDlg")).toBeHidden();
  // Instellingen: het icoon uitzetten.
  await knop(page).click(); await paneel.locator('a[href="#instellingen/assistent"]').click(); await expect(paneel).toBeHidden();
  await page.locator("details.fold summary", { hasText: "Zwevend icoon" }).click(); await page.locator("#aiZwevend").uncheck({ force: true }); await expect(knop(page)).toBeHidden(); await expect(page.locator("#assistentKnop")).toBeVisible();
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); await expect(knop(page)).toBeHidden();
  await page.locator("#assistentKnop").click(); await expect(paneel.locator(".ai-begin, .ai-ik").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("computer: het gesprek staat naast je werk en gaat mee naar een ander scherm", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 }); await open(page, "mail");
  await knop(page).click(); const paneel = page.getByRole("dialog", { name: "Assistent" }); await stel(page, "Hallo"); await expect(paneel.locator(".ai-hij .tekst")).toContainText("niet vinden"); await foto(page, "z-computer");
  await page.locator('[data-tab="agenda"]').click(); await expect(paneel).toBeVisible(); await expect(page.locator("#tab-agenda")).toBeVisible();
  await page.evaluate(() => { location.hash = "assistent"; }); await expect(paneel).toBeHidden(); await expect(page.locator("#tab-assistent .ai-ik")).toHaveCount(1); await expect(knop(page)).toBeHidden();
  await page.locator('[data-tab="vandaag"]').click(); await knop(page).click(); await page.keyboard.press("Escape"); await expect(paneel).toBeHidden(); await expect(knop(page)).toBeFocused();
});
