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
  antwoord = null; await expect(balk).toContainText("start opnieuw op", { timeout: 8000 });
  antwoord = { multiUser: false, version: "1.1" }; await expect(balk).toContainText("Versie 1.1 staat klaar", { timeout: 8000 });
  await expect(balk.getByRole("button", { name: "Bijwerken" })).toBeVisible();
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
  for (const [hash, naam] of [["mail", "Mail"], ["vandaag", "Vandaag"], ["agenda", "Agenda"], ["fotos", "Foto's"], ["bestanden", "Bestanden"], ["taken", "Taken"], ["notities", "Notities"], ["contacten", "Contacten"], ["meldingen", "Meldingen"], ["assistent", "Assistent"], ["zoeken", "Zoeken"], ["instellingen", "Meer"], ["instellingen/gezondheid", "Gezondheid"], ["instellingen/kosten", "Kosten"], ["instellingen/weergave", "Weergave en regio"]]) {
    await page.evaluate((h) => { location.hash = h; }, hash); await expect(titel).toHaveText(naam);
    if (process.env.BEELD) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.BEELD}/kop-${hash.replace("/", "-")}.png` }); }
    expect(await page.evaluate(() => { const b = document.querySelector(".bovenbalk")!; return [document.documentElement.scrollWidth <= innerWidth, b.scrollWidth <= b.clientWidth]; })).toEqual([true, true]);
  }
  await page.locator("#kopTerug").click(); await expect(titel).toHaveText("Kosten"); // terug naar waar je vandaan kwam
  await page.evaluate(() => { location.hash = "instellingen"; }); await expect(titel).toHaveText("Meer"); await expect(page.locator("#kopTerug")).toBeHidden();
});
