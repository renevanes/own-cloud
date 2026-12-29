import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";

const URL = ADRES;

test("de app laat zien hoe ver zijn update is, en waar hij op wacht", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json();
  const context = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await context.addCookies([{ name: "session", value: token, url: URL }]);
  await context.addInitScript(() => {
    const w = window as any;
    w.getikt = 0;
    w.EigenPhone = { info: () => JSON.stringify({ version: "1.0", updates: { on: true, status: { available: "2.0", voortgang: { versie: "2.0", fase: "wifi", procent: 42 } } } }), installUpdate: () => { w.getikt++; } };
  });
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const stand = (voortgang: unknown) => page.evaluate((v) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "updateStand", voortgang: v } })), voortgang);
  await page.goto(URL);
  const balk = page.locator("#bijwerkBalk");
  await expect(balk).toContainText("wacht op wifi. 42% is binnen");
  await balk.getByRole("button", { name: "Nu verder" }).click();
  expect(await page.evaluate(() => (window as any).getikt)).toBe(1);
  await stand({ versie: "2.0", fase: "ophalen", procent: 63 });
  await expect(balk).toContainText("Nieuwe versie van de app ophalen: 63%"); await expect(balk.locator("progress")).toHaveAttribute("value", "63");
  await expect(balk.getByRole("button")).toHaveCount(0);
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/app-ophalen.png` });
  await stand({ versie: "2.0", fase: "wacht", procent: 63 }); await expect(balk).toContainText("Even geen verbinding");
  await stand({ versie: "2.0", fase: "installeren", procent: 100 }); await expect(balk).toContainText("wordt geïnstalleerd"); await expect(balk.locator("progress")).not.toHaveAttribute("value");
  await stand(null); await expect(balk).toContainText("Versie 2.0 staat klaar"); await expect(balk.locator("progress")).toHaveCount(0);
  expect(fouten).toEqual([]);
  await context.close();
});

test("de cloud die zichzelf bijwerkt: bezig, even weg, en daarna klaar", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json();
  const context = await browser.newContext({ serviceWorkers: "block" }); await context.addCookies([{ name: "session", value: token, url: URL }]);
  const page = await context.newPage();
  let antwoord: object | null = { multiUser: false, version: "1.0", bijwerken: true };
  await page.route("**/api/login/info", (r) => (antwoord ? r.fulfill({ json: antwoord }) : r.fulfill({ status: 502, body: "weg" })));
  await page.goto(URL);
  const balk = page.locator("#bijwerkBalk");
  await expect(balk).toContainText("Je cloud wordt bijgewerkt");
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/cloud-bezig.png` });
  antwoord = null; await expect(balk).toContainText("antwoordt heel even niet", { timeout: 8000 });
  antwoord = { multiUser: false, version: "1.1" }; await expect(balk).toContainText("Versie 1.1 staat klaar", { timeout: 8000 });
  await expect(balk.getByRole("button", { name: "Bijwerken" })).toBeVisible();
  await context.close();
});

test("de cloud die zichzelf bijwerkt: hoe ver, hoe lang nog, bereikbaar of niet, en wat je moet doen", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json();
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 360, height: 740 } }); await context.addCookies([{ name: "session", value: token, url: URL }]);
  const page = await context.newPage(), M = 60_000, beeld = async (naam: string) => { if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/${naam}.png` }); };
  const stap = (bezig: number, extra = {}) => ({ multiUser: false, version: "1.0", bijwerken: { versie: "1.1", bezig, meestal: 5 * M, klaar: 1, totaal: 3, procent: 40, nog: 4 * M, reserve: true, ...extra } });
  let antwoord: object | null = stap(2 * M);
  await page.clock.install(); // de pagina loopt gewoon door, maar de tijd kan ook vooruit
  await page.route("**/api/login/info", (r) => (antwoord ? r.fulfill({ json: antwoord }) : r.fulfill({ status: 502, body: "weg" })));
  await page.goto(URL);
  const balk = page.locator("#bijwerkBalk"), details = page.locator("#bijwerkDetails"), knop = balk.locator("[data-details]");
  await expect(balk).toContainText("Je cloud installeert versie 1.1, nog ongeveer 4 minuten. Je kunt gewoon doorwerken."); await expect(balk.locator("progress")).toHaveAttribute("value", "40"); await expect(details).toHaveCount(0);
  await beeld("cloud-dicht"); await knop.click();
  for (const t of ["Ja, gekeken om", "2 minuten bezig", "5 minuten", "1 van 3 klaar", "Niets."]) await expect(details).toContainText(t);
  await expect(balk).toBeInViewport({ ratio: 1 }); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await beeld("cloud-details");
  antwoord = stap(16 * M); await page.clock.runFor(6000); await expect(balk).toContainText("duurt langer dan normaal. Je cloud werkt wel"); await expect(details).toContainText("blijft je cloud op de oude versie");
  antwoord = null; await page.clock.runFor(6000); await expect(balk).toContainText("antwoordt heel even niet"); await expect(details).toContainText("Nu niet, laatste antwoord om");
  await page.clock.runFor(4 * M); await expect(balk).toContainText("Je cloud antwoordt al 4 minuten niet"); await expect(details).toContainText("Controleer eerst je eigen internet"); await beeld("cloud-weg");
  // De eigenaar gaat naar het scherm met elke stap; staat dat open, dan is de strook weg.
  const eigenaar = { servers: [{ naam: "UpCloud Frankfurt", stand: "bezig" }], nu: { fase: "ophalen", naam: "UpCloud Frankfurt", sinds: 1 } };
  antwoord = stap(2 * M, eigenaar); await page.clock.runFor(6000); await expect(balk).toContainText("nog ongeveer 4 minuten. Je kunt gewoon doorwerken."); await expect(knop).toHaveCount(0); await beeld("cloud-eigenaar");
  await balk.getByRole("link", { name: "Voortgang" }).click(); await expect(page.locator('[data-blok="bewaking"]')).toBeVisible(); await expect(balk).toBeHidden();
  await page.evaluate(() => { location.hash = "vandaag"; }); await expect(balk).toContainText("Je cloud installeert versie 1.1");
  // Verbergen geldt tot er iets anders is.
  antwoord = stap(2 * M); await page.clock.runFor(6000); await expect(balk).toContainText("Je kunt gewoon doorwerken");
  await balk.getByRole("button", { name: "Verbergen" }).click(); await expect(balk).toBeHidden(); await page.clock.runFor(6000); await expect(balk).toBeHidden();
  antwoord = null; await page.clock.runFor(6000); await expect(balk).toContainText("antwoordt heel even niet");
  // Gestopt: hij draait nog de oude versie. Dat ziet alleen de eigenaar, ook als hij de strook had weggetikt.
  antwoord = stap(2 * M, eigenaar); await page.clock.runFor(6000); await expect(balk).toBeHidden();
  antwoord = { multiUser: false, version: "1.0" }; await page.clock.runFor(6000); await expect(balk).toContainText("kon versie 1.1 niet installeren. Hij werkt gewoon door op versie 1.0"); await expect(balk.getByRole("link", { name: "Waarom?" })).toBeVisible();
  antwoord = { multiUser: false, version: "1.1" }; await page.clock.runFor(61_000); await expect(balk).toContainText("Versie 1.1 staat klaar"); await expect(balk).not.toContainText("kon versie");
  await context.close();
});

/** De app zoals het toestel hem doorgeeft; `stand` is van buiten te wijzigen. */
const metApp = async (page: Page, version: string, extra = {}) => {
  await page.addInitScript(([v, x]) => {
    const w = window as any; w.gedaan = []; w.stand = { available: null, canInstall: true, ...(x as object) };
    w.EigenPhone = { set: () => {}, info: () => JSON.stringify({ version: v, backup: {}, calendar: {}, contacts: {}, notify: {}, updates: { on: true, status: w.stand } }), checkUpdate: () => w.gedaan.push("kijken"), installUpdate: () => w.gedaan.push("installeren") };
    w.meld = (detail: unknown) => window.dispatchEvent(new CustomEvent("eigenphone", { detail }));
  }, [version, extra] as const);
};
const cloudIs = (page: Page, version: string) => page.route("**/api/login/info", (r) => r.fulfill({ json: { multiUser: false, version } }));
const kijk = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test.describe("één melding voor app en cloud", () => {
  test.use({ serviceWorkers: "block", viewport: { width: 360, height: 740 } });
  let echt = "";
  test.beforeEach(async ({ context, request }) => {
    const { token } = await (await request.post(`${URL}/__test/reset`)).json(); await context.addCookies([{ name: "session", value: token, url: URL }]);
    echt = (await (await request.get(`${URL}/api/login/info`)).json()).version;
  });

  test("is de cloud verder dan de app, dan kijkt de app meteen en is er één knop", async ({ page }) => {
    await metApp(page, "1.40"); await page.goto(`${URL}/#instellingen`);
    const strook = page.locator("#bijwerkBalk"), voet = page.locator(".versie-voet");
    await expect.poll(() => page.evaluate(() => (window as any).gedaan)).toEqual(["kijken"]);
    await expect(strook).toBeHidden(); await expect(voet).toHaveText(`App 1.40 Cloud ${echt}`); await expect(page.locator(".bovenbalk .versie")).toHaveCount(0);
    await kijk(page); expect(await page.evaluate(() => (window as any).gedaan)).toEqual(["kijken"]);
    await page.evaluate((v) => { const w = window as any; w.stand.available = v; w.meld({ type: "update", available: v }); }, echt.replace("-dev", ""));
    await expect(strook).toContainText("staat klaar"); await expect(strook.getByRole("button", { name: "Bijwerken" })).toHaveCount(1);
    if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/klaar.png` });
    await strook.getByRole("button", { name: "Bijwerken" }).click(); await expect(strook.locator("[data-bijwerken]")).toBeDisabled();
    expect(await page.evaluate(() => (window as any).gedaan)).toEqual(["kijken", "installeren"]);
    await page.evaluate(() => (window as any).meld({ type: "update", error: "Geen verbinding" }));
    await expect(page.locator("#melding")).toContainText("Geen verbinding"); await expect(strook.locator("[data-bijwerken]")).toBeEnabled();
    await strook.getByRole("button", { name: "Later" }).click(); await expect(strook).toBeHidden(); await expect(voet.locator(".versie")).toHaveClass(/nieuw/);
    await voet.locator("button").click(); await expect(page.locator("#phoneApp")).toContainText("Versie van de app: 1.40"); await expect(page.locator("#phoneInstall")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });

  test("dezelfde versie is één nummer, en een oude vondst van de app telt niet", async ({ page }) => {
    await cloudIs(page, echt); await metApp(page, echt, { available: "1.2" }); await page.goto(`${URL}/#instellingen`);
    await expect(page.locator(".versie-voet")).toHaveText(`Versie ${echt}`); await expect(page.locator("#bijwerkBalk")).toBeHidden();
    expect(await page.evaluate(() => (window as any).gedaan)).toEqual([]);
  });

  test("in de browser ververst dezelfde knop de pagina; de versie staat onderaan, ook op de computer en bij het inloggen", async ({ page }) => {
    await page.goto(`${URL}/#instellingen`); await expect(page.locator(".versie-voet")).toHaveText(`Versie ${echt}`);
    await cloudIs(page, "99.1"); await kijk(page);
    for (const maat of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(maat); await expect(page.locator("#bijwerkBalk")).toContainText("Versie 99.1 staat klaar"); await expect(page.locator("#bijwerkBalk")).toBeInViewport({ ratio: 1 });
      if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/web-${maat.width}.png` });
    }
    await page.unroute("**/api/login/info");
    await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Bijwerken", exact: true }).click()]);
    await expect(page.locator(".versie-balk")).toHaveText(`Versie ${echt}`); await expect(page.locator("#bijwerkBalk")).toBeHidden(); await expect(page.locator("#logout")).toBeInViewport({ ratio: 1 });
    await page.locator("#logout").click(); await expect(page.locator(".versie-login")).toHaveText(`Versie ${echt}`);
  });
});

test("de kop op de telefoon zegt waar je bent", async ({ page, context, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json(); await context.addCookies([{ name: "session", value: token, url: URL }]);
  await page.setViewportSize({ width: 360, height: 740 }); await page.goto(`${URL}/#mail`);
  const titel = page.locator("#schermTitel");
  for (const [hash, naam] of [["mail", "Mail"], ["vandaag", "Vandaag"], ["agenda", "Agenda"], ["fotos", "Foto's"], ["bestanden", "Bestanden"], ["taken", "Taken"], ["notities", "Notities"], ["contacten", "Contacten"], ["meldingen", "Meldingen"], ["assistent", "Assistent"], ["zoeken", "Zoeken"], ["meer", "Meer"], ["instellingen", "Instellingen"], ["instellingen/gezondheid", "Gezondheid"], ["instellingen/kosten", "Kosten"], ["instellingen/weergave", "Weergave en regio"]]) {
    await page.evaluate((h) => { location.hash = h; }, hash); await expect(titel).toHaveText(naam);
    if (process.env.BEELD) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.BEELD}/kop-${hash.replace("/", "-")}.png` }); }
    expect(await page.evaluate(() => { const b = document.querySelector(".bovenbalk")!; return [document.documentElement.scrollWidth <= innerWidth, b.scrollWidth <= b.clientWidth]; })).toEqual([true, true]);
  }
  await page.locator("#kopTerug").click(); await expect(titel).toHaveText("Kosten"); // terug naar waar je vandaan kwam
  await page.evaluate(() => { location.hash = "instellingen"; }); await expect(titel).toHaveText("Instellingen"); await expect(page.locator("#kopTerug")).toBeHidden();
});

test.describe("de telefoon weigert de nieuwe app", () => {
  test.use({ serviceWorkers: "block", viewport: { width: 360, height: 740 } });
  let echt = "";
  test.beforeEach(async ({ context, request }) => {
    const { token } = await (await request.post(`${URL}/__test/reset`)).json(); await context.addCookies([{ name: "session", value: token, url: URL }]);
    echt = (await (await request.get(`${URL}/api/login/info`)).json()).version.replace("-dev", "");
  });
  const strook = (page: Page) => page.locator("#bijwerkBalk"), venster = (page: Page) => page.locator("#weigeringDlg");
  const uitslag = (page: Page, geweigerd: string | null, error: string) => page.evaluate(([g, e]) => { const w = window as any; w.stand.geweigerd = g; w.stand.error = e; w.meld({ type: "update", error: e, geweigerd: true }); }, [geweigerd, error] as const);

  test("houdt Google hem tegen, dan staat er wat je kunt doen; wegtikken geldt een week", async ({ page }) => {
    await metApp(page, "1.0", { available: echt }); await page.goto(URL);
    await page.evaluate(() => { const w = window as any; w.EigenPhone.telefoonScherm = (s: string) => w.gedaan.push(s); });
    // Je tikt op Bijwerken en de telefoon weigert: meteen het venster, en de strook biedt geen knop meer aan die toch niet helpt.
    await strook(page).getByRole("button", { name: "Bijwerken" }).click(); await uitslag(page, "maker", "Google houdt de nieuwe versie tegen.");
    await expect(venster(page)).toContainText("makers die zich bij Google hebben aangemeld"); await expect(venster(page)).toContainText("Haal de app niet van je telefoon");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/geweigerd.png` });
    await venster(page).locator("summary").click(); await expect(venster(page)).toContainText("tik zeven keer op Buildnummer");
    if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/geweigerd-zelf.png` });
    for (const k of await venster(page).getByRole("button", { name: "Openen" }).all()) await k.click();
    await venster(page).getByRole("button", { name: "Nu proberen" }).click(); await expect(venster(page)).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).gedaan)).toEqual(["installeren", "toestel", "ontwikkelaar", "installeren"]);
    await uitslag(page, "maker", "Google houdt de nieuwe versie tegen."); await venster(page).getByRole("button", { name: "Sluiten" }).click();
    await expect(strook(page)).toContainText(`Google houdt versie ${echt} van de app tegen. Alles blijft gewoon werken.`); await expect(strook(page).getByRole("button", { name: "Bijwerken" })).toHaveCount(0);
    if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/geweigerd-strook.png` });
    await strook(page).getByRole("button", { name: "Wat nu?" }).click(); await expect(venster(page)).toBeVisible(); await page.keyboard.press("Escape"); await expect(venster(page)).toHaveCount(0);
    await strook(page).getByRole("button", { name: "Later" }).click(); await expect(strook(page)).toBeHidden();
    expect(await page.evaluate(() => Number(localStorage.getItem("bijwerken.tegengehouden")) - Date.now())).toBeGreaterThan(6 * 864e5);
    // Ook bij de volgende versie. Je cloud werkt zichzelf wel bij: die ververst de pagina gewoon.
    await page.evaluate(() => { const w = window as any; w.stand.available = "99.1"; w.meld({ type: "update", available: "99.1" }); }); await expect(strook(page)).toBeHidden();
    await cloudIs(page, "99.1"); await kijk(page); await expect(strook(page)).toContainText("Versie 99.1 staat klaar"); await expect(strook(page).getByRole("button", { name: "Bijwerken" })).toBeVisible();
  });

  test("een oudere app geeft alleen de tekst van Android, en ook die wordt gewone taal", async ({ page }) => {
    await metApp(page, "1.0", { available: echt, error: "Installeren mislukt: INSTALL_FAILED_VERIFICATION_FAILURE: Verifier rejected the installation" }); await page.goto(`${URL}/#instellingen/telefoon`);
    await expect(strook(page)).toContainText(`Google houdt versie ${echt} van de app tegen`);
    await page.locator("#phoneApp details.fold", { has: page.locator("summary", { hasText: /^\s*App\b/ }) }).locator("summary").first().click();
    await expect(page.locator("#phoneApp")).toContainText(`Google houdt versie ${echt} van de app tegen`); await expect(page.locator("#phoneApp")).not.toContainText("INSTALL_FAILED");
    await page.locator("#phoneWatNu").click(); await expect(venster(page)).toContainText("De controle van Google op je telefoon liet de nieuwe versie niet door");
  });

  test("kon Google het alleen even niet nakijken, dan kun je het gewoon nog eens proberen", async ({ page }) => {
    await metApp(page, "1.0", { available: echt, geweigerd: "internet", error: "x" }); await page.goto(URL);
    await expect(strook(page)).toContainText("want je telefoon had geen internet"); await strook(page).getByRole("button", { name: "Bijwerken" }).click();
    expect(await page.evaluate(() => (window as any).gedaan)).toEqual(["installeren"]);
  });
});
