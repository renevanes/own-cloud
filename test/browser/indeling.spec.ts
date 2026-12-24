import { test, expect, type Page } from "@playwright/test";

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });
let kop: { authorization: string }; const fouten: string[] = [];
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const inloggen = async (page: Page) => { await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
/** De knoppen die je in de balk ziet, op volgorde. */
const balk = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".tabs button")].filter((b) => b.getClientRects().length).map((b) => b.dataset.tab));
const blokken = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#tab-vandaag [data-blok]")].filter((b) => !b.hidden).map((b) => b.dataset.blok));
const bewaard = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/api/settings/indeling") && r.ok());

test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/settings/indeling", { headers: kop, data: { telefoon: null, computer: null, vandaag: null, start: null } });
  await page.goto("/"); await inloggen(page);
});
test.afterEach(() => expect(fouten).toEqual([]));

test("de balk op de telefoon: weghalen, toevoegen, verschuiven en slepen; wat weg is staat onder Meer", async ({ page }) => {
  expect(await balk(page)).toEqual(["vandaag", "mail", "agenda", "fotos", "bestanden", "instellingen"]);
  await page.locator('.tabs [data-tab="mail"]').dispatchEvent("contextmenu"); // lang indrukken
  const lijst = page.locator('.indeling[data-deel="telefoon"]'); await expect(lijst.locator("li")).toHaveCount(5);
  await expect(page.locator('[data-erbij="taken"]')).toHaveCount(0); // vol
  await foto(page, "indeling-balk");
  let klaar = bewaard(page); await lijst.locator('[data-id="fotos"] [data-doe="weg"]').click(); await klaar;
  klaar = bewaard(page); await page.locator('[data-erbij="taken"]').click(); await klaar;
  expect(await balk(page)).toEqual(["vandaag", "mail", "agenda", "bestanden", "taken", "instellingen"]);
  klaar = bewaard(page); await lijst.locator('[data-id="mail"] [data-doe="omhoog"]').click(); await klaar;
  await expect(lijst.locator('[data-id="mail"] [data-doe="weg"]')).toBeFocused();
  // Slepen met een echte vinger: Taken naar boven.
  const van = (await lijst.locator('[data-id="taken"] .greep').boundingBox())!, naar = (await lijst.locator("li").first().boundingBox())!, cdp = await page.context().newCDPSession(page);
  const x = van.x + van.width / 2, y = van.y + van.height / 2, eind = naar.y + naar.height / 2; klaar = bewaard(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 20; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + ((eind - y) * i) / 20 }] });
  await foto(page, "indeling-slepen");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await klaar;
  const nu = ["taken", "mail", "vandaag", "agenda", "bestanden", "instellingen"]; expect(await balk(page)).toEqual(nu);
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); expect(await balk(page)).toEqual(nu);
  await page.locator('.tabs [data-tab="instellingen"]').click(); await page.locator('#meerList a[href="#fotos"]').click(); await expect(page.locator("#tab-fotos")).toBeVisible();
  // De computer heeft een eigen balk.
  await page.setViewportSize({ width: 1280, height: 900 }); await expect.poll(async () => (await balk(page)).slice(0, 5)).toEqual(["zoeken", "meldingen", "vandaag", "mail", "agenda"]);
});

test("Vandaag: blokken erbij, eraf en in je eigen volgorde, en alles past nog op het scherm", async ({ page, request }) => {
  await request.post("/api/notities", { headers: kop, data: { titel: "Boodschappen <b>", tekst: "Melk en brood" } }); await request.post("/__test/faces");
  await page.locator("#dagAanpassen").click();
  const lijst = page.locator('.indeling[data-deel="vandaag"]'); await expect(lijst).toBeVisible();
  await expect(lijst.locator('[data-id="snel"] [data-doe="weg"]')).toHaveCount(0);
  for (const knop of ['[data-erbij="notities"]', '[data-erbij="fotos"]', '[data-id="taken"] [data-doe="weg"]', '[data-id="mail"] [data-doe="omhoog"]']) { const klaar = bewaard(page); await page.locator(`[data-deel="vandaag"] ${knop}`).click(); await klaar; }
  await foto(page, "indeling-vandaag");
  await page.locator('.tabs [data-tab="vandaag"]').click(); expect(await blokken(page)).toEqual(["snel", "mail", "agenda", "notities", "fotos"]);
  await expect(page.locator("#dagNotities")).toContainText("Boodschappen <b>"); await expect(page.locator("#dagFotos img").first()).toBeVisible();
  expect(await page.locator("#tab-vandaag").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  await foto(page, "vandaag-eigen");
  await page.locator("#dagFotos button").first().click(); await expect(page.locator("#photoDlg")).toBeVisible(); await page.goBack(); await expect(page.locator("#photoDlg")).toBeHidden();
  await page.locator("#dagNotities button").first().click(); await expect(page.locator("#noteTitle")).toHaveValue("Boodschappen <b>");
});

test("openen met een ander scherm, terug naar standaard, en dat weer ongedaan maken", async ({ page }) => {
  await page.goto("/#instellingen/indeling"); await page.locator("details.fold > summary", { hasText: "Openen met" }).click();
  let klaar = bewaard(page); await page.locator("select[name=start]").selectOption("agenda"); await klaar;
  await page.goto("about:blank"); await page.goto("/"); await expect(page.locator("#tab-agenda")).toBeVisible();
  expect(await page.evaluate(() => (window as any).__eigenBack())).toBe(false); // hier begint de app, dus terug gaat eruit
  await page.goto("/#instellingen/indeling"); klaar = bewaard(page); await page.locator("[data-standaard]").click(); await klaar;
  klaar = bewaard(page); await page.locator("#melding button").first().click(); await klaar;
  await page.goto("about:blank"); await page.goto("/"); await expect(page.locator("#tab-agenda")).toBeVisible();
});

test("lukt bewaren niet, dan komt terug wat er stond", async ({ page }) => {
  await page.goto("/#instellingen/indeling"); await expect(page.locator(".indeling").first()).toBeVisible();
  await page.evaluate(() => { const echt = window.fetch; window.fetch = (...a) => (String(a[0]).endsWith("/settings/indeling") ? Promise.resolve(new Response('{"error":"Even geen verbinding"}', { status: 503, headers: { "content-type": "application/json" } })) : echt(...a)); });
  await page.locator('.indeling[data-deel="telefoon"] [data-id="mail"] [data-doe="weg"]').click();
  await expect(page.locator("#melding")).toContainText("Even geen verbinding"); await expect.poll(() => balk(page)).toContain("mail");
});

test("op de computer: een eigen linkerbalk, met de kluis erbij en zoeken eruit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto("/#instellingen/indeling");
  let klaar = bewaard(page); await page.locator('[data-deel="computer"] [data-id="meldingen"] [data-doe="weg"]').click(); await klaar;
  klaar = bewaard(page); await page.locator('[data-erbij="kluis"]').click(); await klaar;
  const nu = await balk(page); expect(nu).not.toContain("meldingen"); expect(nu.slice(-2)).toEqual(["kluis", "instellingen"]);
  await foto(page, "indeling-computer");
  await page.setViewportSize({ width: 1280, height: 600 }); await expect(page.locator('.tabs [data-tab="instellingen"]')).toBeInViewport({ ratio: 0.95 }); // Meer blijft in beeld (op een halve pixel afronding na)
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.tabs [data-tab="instellingen"]').click(); await expect(page.locator('#meerList a[href="#meldingen"]')).toBeVisible();
  await page.locator('.tabs [data-tab="kluis"]').click(); await expect(page).toHaveURL(/\/kluis\/$/);
  await page.setViewportSize({ width: 360, height: 740 }); await page.goto("/"); await expect.poll(() => balk(page)).toEqual(["vandaag", "mail", "agenda", "fotos", "bestanden", "instellingen"]); // de pagina is er eerder dan de balk
});
