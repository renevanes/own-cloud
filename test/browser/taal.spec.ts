import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";

test.use({ viewport: { width: 360, height: 740 } });

test("de taal kiezen: het scherm wordt Engels, hoort bij je account en overleeft offline", async ({ page, request, browser, context }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  // Wat iemand zelf schreef blijft zoals het is, ook als het een woord van de app is.
  await request.post("/__test/mail", { data: { subject: "Instellingen" } });
  const erin = async (p: typeof page) => { await p.goto("/"); await p.locator("#password").fill("browser-test-password"); await p.locator("#loginForm button.primary").click(); await expect(p.locator("#app")).toBeVisible(); };
  // De schermen voor zonder verbinding staan klaar in deze taal, en de browser is klaar met wisselen.
  const bewaard = (taal: string) => expect.poll(() => page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration(), schil = (await caches.keys()).filter((n) => n.startsWith("eigen-shell-"));
    if (!reg?.active || reg.waiting || reg.installing || schil.length !== 1) return "bezig";
    return /<html lang="(..)"/.exec(await (await (await caches.open(schil[0])).match("/index.html", { ignoreVary: true }))!.text())?.[1];
  }), { timeout: 12_000 }).toBe(taal);
  // De offline-werker van een nagebootst toestel vraagt om de taal van deze computer; daarom hier eerst een eigen keuze.
  await context.addCookies([{ name: "taal", value: "nl", url: ADRES }]);
  await erin(page); await expect(page.locator('[data-tab="vandaag"]')).toHaveText("Vandaag");
  await page.goto("/#instellingen/weergave"); await expect(page.locator("select[name=taal]")).toHaveValue("nl"); await bewaard("nl");
  await page.goto("/#instellingen/offline"); await page.locator("#offlineForm input[name=contacts]").check(); await page.locator("#offlineForm button.primary").click(); await expect(page.locator("#offlineMessage")).toContainText("Ingeschakeld");
  await page.goto("/#instellingen/weergave"); await page.locator("select[name=taal]").selectOption("en");
  await expect(page.locator('[data-tab="vandaag"]')).toHaveText("Today"); await expect(page.locator("html")).toHaveAttribute("lang", "en"); await expect(page.locator("select[name=taal]")).toHaveValue("en");
  expect((await (await request.get("/api/me", { headers: auth })).json()).taal).toBe("en");
  await page.locator('[data-tab="vandaag"]').click(); await expect(page.locator("#dagMail")).toContainText("Instellingen");
  await page.locator("#snelForm input").fill("tomorrow 3 pm dentist"); await expect(page.locator("#snelUitleg")).toContainText("Dentist"); await expect(page.locator("#snelUitleg")).toContainText("tomorrow, 15:00");

  // Een ander, Nederlands toestel van dezelfde gebruiker volgt de keuze.
  const ander = await browser.newContext({ locale: "nl-NL", viewport: { width: 1280, height: 720 } }), tweede = await ander.newPage();
  await erin(tweede); await expect(tweede.locator('[data-tab="mail"]')).toBeVisible(); await expect(tweede.locator('[data-tab="vandaag"]')).toHaveText("Today"); await ander.close();

  // Zonder verbinding blijft het Engels.
  await bewaard("en");
  await context.setOffline(true); await page.reload(); await expect(page.locator("html")).toHaveAttribute("lang", "en"); await context.setOffline(false);

  await page.goto("/#instellingen/weergave"); await page.locator("select[name=taal]").selectOption("nl");
  await expect(page.locator('[data-tab="vandaag"]')).toHaveText("Vandaag"); expect(errors).toEqual([]);
});

test("wie nooit koos krijgt de taal van zijn toestel", async ({ request, browser }) => {
  await request.post("/__test/reset");
  const engels = await browser.newContext({ locale: "en-GB" }), page = await engels.newPage();
  await page.goto("/"); await expect(page.locator("#loginForm button.primary")).toHaveText("Sign in"); await engels.close();
});
