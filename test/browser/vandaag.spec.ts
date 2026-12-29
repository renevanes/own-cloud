import { test, expect, type Page, type Locator, type APIRequestContext } from "@playwright/test";

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });
let auth: { authorization: string }; const errors: string[] = [];
// Midden op de dag, zodat "vandaag" en "morgen" in de test altijd kloppen.
const nu = new Date(); nu.setHours(10, 30, 0, 0);
const dag = (plus: number) => { const d = new Date(nu); d.setDate(d.getDate() + plus); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const om = (uur: number, plus = 0) => { const d = new Date(nu); d.setDate(d.getDate() + plus); d.setHours(uur, 0, 0, 0); return d.getTime(); };
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };

test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message));
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.clock.setFixedTime(nu);
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#tab-vandaag")).toBeVisible();
  // De balk over de gezondheid en de kaart om je werkomgeving in te stellen komen na het inloggen binnen en schuiven alles omlaag: eerst die, dan pas vegen.
  await expect(page.locator("#healthBanner")).toBeVisible(); await expect(page.locator("#dagInrichten")).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

/** Een echte veeg met één vinger; met `los` false blijft de vinger op het scherm. */
async function veeg(page: Page, regel: Locator, dx: number, los = true, dy = 0) {
  const cdp = await page.context().newCDPSession(page); let x = 0, y = 0;
  // Het scherm kan net verspringen (een lijst die binnenkomt, de balk over de gezondheid): zet de vinger pas neer als de regel stilstaat en daar ook echt ligt.
  await expect(async () => {
    await regel.click({ trial: true, timeout: 1000 });
    const b = await regel.boundingBox(); expect(b).not.toBeNull(); x = b!.x + b!.width / 2; y = b!.y + b!.height / 2;
    expect(await regel.evaluate((li, [x, y]) => li.contains(document.elementFromPoint(x, y)), [x, y])).toBe(true);
  }).toPass({ timeout: 10_000 });
  const raak = (type: string, tx = 0, ty = 0) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: type === "touchEnd" ? [] : [{ x: tx, y: ty }] });
  await raak("touchStart", x, y);
  for (let i = 1; i <= 8; i++) await raak("touchMove", x + (dx * i) / 8, y + (dy * i) / 8);
  if (los) await raak("touchEnd");
  return () => raak("touchEnd");
}
const taak = (request: APIRequestContext, data: object) => request.post("/api/taken", { headers: auth, data });

test("Vandaag is het beginscherm: afspraken, taken en nieuwe mail op één telefoonscherm", async ({ page, request }) => {
  await expect(page.locator('[data-tab="vandaag"]')).toHaveClass(/active/); await expect(page).toHaveURL(/#vandaag$/);
  await expect(page.locator("#dagAgenda")).toContainText("Geen afspraken"); await expect(page.locator("#dagMail")).toContainText("Header safety");
  const afspraak = (title: string, start: number, end: number, all_day = false) => request.post("/api/events", { headers: auth, data: { title, start, end, all_day } });
  await afspraak("Al geweest", om(8), om(9)); await afspraak("Tandarts <img src=x onerror=window.dagXss=1>", om(15), om(16)); await afspraak("Oma", om(11, 1), om(12, 1)); await afspraak("Later deze week", om(11, 3), om(12, 3));
  // Een hele dag loopt niet door naar de dag erna.
  await afspraak("Gisteren vrij", Date.parse(`${dag(-1)}T00:00:00Z`), Date.parse(`${dag(0)}T00:00:00Z`), true);
  for (let i = 0; i < 9; i++) { await taak(request, { titel: `Taak ${i}`, datum: dag(i % 3 - 1) }); await request.post("/__test/mail", { data: { subject: `Bericht ${i}` } }); }
  await page.locator('[data-tab="mail"]').click(); await page.locator('[data-tab="vandaag"]').click();
  await expect(page.locator("#dagAgenda .file-row").first()).toContainText("Tandarts <img"); await expect(page.locator("#dagAgenda")).not.toContainText("Al geweest"); await expect(page.locator("#dagAgenda")).not.toContainText("Gisteren vrij"); await expect(page.locator("#dagAgenda")).not.toContainText("Later deze week");
  await expect(page.locator("#dagTaken [data-open]").first()).toContainText("gisteren"); await expect(page.locator('[data-meer="taken"]')).toHaveText(/^Nog \d$/);
  // Een lang overzicht duwt niets van het scherm: het wordt korter, en een tik erop laat alles lezen.
  const tekst = page.locator("#dagOchtend .ochtend-tekst"), hoog = () => page.evaluate(() => { const e = document.querySelector("#dagOchtend .ochtend-tekst")!; return [e.clientHeight, e.scrollHeight]; }); /* in één keer: het overzicht tekent zichzelf af en toe opnieuw, en een oude tekst meet nul */ await expect(tekst).toContainText("Er zijn 6 taken te doen"); await foto(page, "vandaag");
  expect(await page.locator("#tab-vandaag").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => [...document.querySelectorAll("#app *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 90)))).toEqual([]);
  expect(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, (window as any).dagXss])).toEqual([true, undefined]);
  expect(await page.locator(".tabs").evaluate((n) => [...n.querySelectorAll("button span")].filter((s) => s.getClientRects().length).every((s) => s.scrollWidth <= s.parentElement!.clientWidth))).toBe(true);
  const [kort, heel] = await hoog(); expect(kort).toBeLessThan(heel); await tekst.click(); await expect.poll(async () => (await hoog())[0]).toBeGreaterThanOrEqual(heel); await tekst.click(); await expect.poll(async () => (await hoog())[0]).toBe(kort);
  await page.setViewportSize({ width: 1280, height: 720 }); await expect(page.locator("#kopTandwiel")).toBeInViewport({ ratio: 1 }); await expect(page.locator("#dagMail li")).toHaveCount(8); await foto(page, "vandaag-computer"); await page.setViewportSize({ width: 360, height: 740 });
  // Openen, en met de terugknop weer hier.
  await page.locator("#dagMail [data-mail]").first().click(); await expect(page.locator("#reader h2")).toContainText("Bericht"); await page.goBack(); await expect(page.locator("#tab-vandaag")).toBeVisible();
  await page.locator("#dagAgenda [data-afspraak]").first().click(); await expect(page.locator("#eventForm input[name=title]")).toHaveValue(/^Tandarts/); await page.goBack(); await expect(page.locator("#eventDlg")).toBeHidden(); await expect(page.locator("#tab-vandaag")).toBeVisible();
  await page.locator('[data-meer="taken"]').click(); await expect(page.locator("#tab-taken")).toBeVisible();
});

test("snel toevoegen: een zin wordt een afspraak of taak, je ziet eerst wat, en het kan terug", async ({ page }) => {
  const veld = page.locator("#snelForm input"), uitleg = page.locator("#snelUitleg"), melding = page.locator("#melding");
  await veld.fill("morgen 15 uur tandarts"); await expect(uitleg).toContainText("Afspraak: morgen, 15:00 tot 16:00"); await expect(uitleg).toContainText("Tandarts");
  await foto(page, "snel");
  await page.keyboard.press("Enter"); await expect(melding).toContainText("Afspraak erbij: morgen, 15:00 tot 16:00."); await expect(veld).toHaveValue(""); await expect(uitleg).toBeHidden();
  await expect(page.locator("#dagAgenda")).toContainText("Tandarts"); await expect(page.locator("#dagAgenda")).toContainText("Morgen, 15:00");
  await foto(page, "snel-klaar");
  await melding.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(page.locator("#dagAgenda")).not.toContainText("Tandarts");
  // Toch een taak: met een herinnering op dat moment.
  await veld.fill("vandaag 16 uur pakket ophalen"); await uitleg.locator("[data-wissel]").click(); await expect(uitleg).toContainText("Taak: vandaag, herinnering om 16:00");
  await page.keyboard.press("Enter"); await expect(page.locator("#dagTaken")).toContainText("Pakket ophalen");
  await melding.getByRole("button").click(); await expect(page.locator("#dagTaken")).not.toContainText("Pakket ophalen");
  // Een dag zonder tijd wordt een afspraak voor de hele dag, en alleen op die dag.
  await veld.fill("morgen vrij"); await uitleg.locator("[data-wissel]").click(); await expect(uitleg).toContainText("morgen, hele dag"); await page.keyboard.press("Enter"); await expect(page.locator("#dagAgenda")).toContainText("Morgen, hele dag");
  await page.locator('[data-tab="agenda"]').click(); await expect(page.locator("#calGrid .ev")).toHaveCount(1); await page.locator('[data-tab="vandaag"]').click();
  // Eerst aanpassen: annuleren laat de zin staan, opslaan maakt hem leeg.
  await veld.fill("morgen 9 uur kapper"); await uitleg.locator("[data-aanpassen]").click(); await expect(page.locator("#eventForm input[name=title]")).toHaveValue("Kapper"); await expect(page.locator("#eventForm input[name=start]")).toHaveValue(`${dag(1)}T09:00`);
  await page.locator('#eventDlg button[value="cancel"]').click(); await expect(veld).toHaveValue("morgen 9 uur kapper");
  await uitleg.locator("[data-aanpassen]").click(); await page.locator('#eventDlg button[value="save"]').click(); await expect(page.locator("#eventDlg")).toBeHidden(); await expect(veld).toHaveValue(""); await expect(page.locator("#dagAgenda")).toContainText("Kapper");
  // Alleen een tijd is nog niets.
  await veld.fill("morgen 9 uur"); await page.keyboard.press("Enter"); await expect(uitleg).toContainText("Schrijf er nog bij"); await expect(veld).toHaveValue("morgen 9 uur");
});

test("mail vegen: archiveren en verwijderen, telkens terug te halen op dezelfde plek", async ({ page, request }) => {
  for (const s of ["Een", "Twee", "Drie"]) await request.post("/__test/mail", { data: { subject: s } });
  await page.locator('[data-tab="mail"]').click(); const rij = (s: string) => page.locator("#messages li[data-id]", { hasText: s }), melding = page.locator("#melding");
  await expect(rij("Twee")).toBeVisible(); const volgorde = () => page.locator("#messages .subj").allTextContents(), eerst = await volgorde();
  const mappen = async () => Object.fromEntries((await (await request.get("/api/mail/folders", { headers: auth })).json()).folders.map((f: any) => [f.folder, f.total]));
  // Een klein stukje, of op en neer: er gebeurt niets, en het bericht gaat ook niet open.
  await veeg(page, rij("Twee"), 50); await page.waitForTimeout(250); await veeg(page, rij("Twee"), 10, true, 60); await expect(rij("Twee")).toBeVisible(); await expect(page.locator("#reader h2")).toHaveCount(0); expect(await volgorde()).toEqual(eerst);
  const los = await veeg(page, rij("Twee"), 170, false); await expect(page.locator(".veeg-achter")).toHaveText("Archiveren"); await foto(page, "vegen"); await los();
  await expect(rij("Twee")).toHaveCount(0); await expect(melding).toContainText("Gearchiveerd."); expect((await mappen()).archive).toBe(1); await foto(page, "vegen-klaar");
  await melding.getByRole("button").click(); await expect(rij("Twee")).toBeVisible(); expect(await volgorde()).toEqual(eerst); expect((await mappen()).archive).toBe(0);
  await veeg(page, rij("Drie"), -170); await expect(melding).toContainText("Naar de prullenbak."); await expect(rij("Drie")).toHaveCount(0); expect((await mappen()).trash).toBe(1);
  await melding.getByRole("button").click(); await expect(rij("Drie")).toBeVisible(); expect((await mappen()).trash).toBe(0);
  // Ook met de knop in het bericht zelf.
  await rij("Een").click(); await page.locator('#reader [data-act="delete"]').click(); await expect(rij("Een")).toHaveCount(0); await melding.getByRole("button").click(); await expect(rij("Een")).toBeVisible();
  // Lukt het niet, dan komt het bericht terug.
  await page.evaluate(() => { const echt = window.fetch; window.fetch = (u, o) => (o?.method === "PATCH" ? Promise.resolve(Response.json({ error: "Even niet bereikbaar" }, { status: 503 })) : echt(u, o)); }); await veeg(page, rij("Twee"), 170); await expect(melding).toContainText("Even niet bereikbaar"); await expect(rij("Twee")).toBeVisible();
});

test("taken en mail vegen op Vandaag en bij Taken", async ({ page, request }) => {
  await taak(request, { titel: "Planten", datum: dag(0), herhaal: "week" }); await taak(request, { titel: "Vuilnis", datum: dag(0) });
  await page.locator('[data-tab="mail"]').click(); await page.locator('[data-tab="vandaag"]').click(); const melding = page.locator("#melding"), rij = (l: string, s: string) => page.locator(`${l} li`, { hasText: s });
  await expect(page.locator("#dagOchtend")).toContainText("2 taken"); // het overzicht erboven kan iets later zijn dan de lijst, en schuift hem dan omlaag
  await veeg(page, rij("#dagTaken", "Vuilnis"), 170); await expect(melding).toContainText("Afgevinkt."); await expect(rij("#dagTaken", "Vuilnis")).toHaveCount(0);
  await melding.getByRole("button").click(); await expect(rij("#dagTaken", "Vuilnis")).toBeVisible();
  await expect(page.locator("#dagOchtend")).toContainText("2 taken");
  await veeg(page, rij("#dagTaken", "Planten"), 170); await expect(melding).toContainText("Volgende keer"); await expect(rij("#dagTaken", "Planten")).toHaveCount(0);
  await veeg(page, rij("#dagMail", "Header safety"), 170); await expect(melding).toContainText("Gearchiveerd."); await expect(page.locator("#dagMail")).toContainText("Geen nieuwe mail");
  await melding.getByRole("button").click(); await expect(page.locator("#dagMail")).toContainText("Header safety");
  await page.locator('[data-meer="taken"]').click(); await veeg(page, rij("#taskList", "Vuilnis"), -170); await expect(melding).toContainText("De taak is verwijderd."); await expect(rij("#taskList", "Vuilnis")).toHaveCount(0);
  await melding.getByRole("button").click(); await expect(rij("#taskList", "Vuilnis")).toBeVisible();
});
