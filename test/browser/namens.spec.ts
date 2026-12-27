import { test, expect, type Page } from "@playwright/test";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
const dicht = (page: Page) => page.waitForFunction(() => !history.state?.venster);

test("iemand laat een collega namens zich mailen, lezen en de agenda bijhouden, en stopt dat weer", async ({ page, context, browser, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  for (const naam of ["Sanne", "Tim"]) await request.post("/api/users", { headers, data: { name: naam, localpart: naam.toLowerCase(), password: `${naam}-password` } });
  await request.post("/api/mail/send", { headers, data: { to: ["tim@browser.test"], subject: "Offerte dak", text: "Hoi Tim, wat kost het?" } });
  await page.setViewportSize({ width: 390, height: 780 }); await login(page, "tim", "Tim-password");
  const root = page.locator('.settings-sec[data-sec="namens"]'), dlg = page.locator("dialog[open]"), form = page.locator("#composeForm"), opnieuw = async (wie: string) => { await dicht(page); await context.clearCookies(); await login(page, wie.toLowerCase(), `${wie}-password`); };
  await page.goto("/#instellingen/namens"); await root.locator("[data-nieuw]").click(); await dlg.locator('[name="wie"]').selectOption({ label: "Sanne" });
  await expect(dlg).toContainText("maar ziet je mail niet"); await expect(dlg).toContainText("Er staat: Sanne namens Tim"); await foto(page, "namens-kiezen");
  await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0); await expect(root.locator("[data-wie]")).toContainText("mail sturen"); await foto(page, "namens-mijn");

  // Sanne mag alleen sturen: geen postvak erbij, wel een keuze bij Van.
  await opnieuw("Sanne"); await page.goto("/#mail"); await expect(page.locator("#postvakBalk")).toBeHidden();
  await page.locator("#composeFab").click(); await form.locator('[name="from"]').selectOption({ label: "Namens Tim (tim@browser.test)" }); await form.locator('[name="to"]').fill("owner@browser.test"); await form.locator('[name="subject"]').fill("De prijs"); await form.locator("textarea").fill("Dat kost 100 euro."); await foto(page, "namens-schrijven");
  await page.locator("#sendBtn").click(); await expect(page.locator("#composeDlg")).toBeHidden();
  await opnieuw("Tim"); await page.goto("/#instellingen/namens"); await root.locator("summary").click(); await expect(root).toContainText("Sanne stuurde een mail namens Tim");
  await root.locator("[data-wie]").click(); await dlg.locator('[name="mail"]').selectOption("lezen"); await expect(dlg).toContainText("ook codes en links"); await dlg.locator('[name="agenda"]').first().check(); await foto(page, "namens-wijzigen"); await dlg.locator("button.primary").click(); await expect(dlg).toHaveCount(0); await expect(root.locator("[data-wie]")).toContainText("de agenda bijhouden");

  // Nu staat Tims postvak erbij, los van dat van Sanne.
  await opnieuw("Sanne"); await page.goto("/#mail"); const balk = page.locator("#postvakBalk"); await expect(balk.locator("button")).toHaveText([/Mijn postvak/, /Mail van Tim/]);
  await expect(balk.locator("button").first()).toHaveAttribute("aria-pressed", "true"); await expect(page.locator("#messages li", { hasText: "Offerte dak" })).toHaveCount(0);
  await balk.getByText("Mail van Tim").click(); await page.locator("#messages li", { hasText: "Offerte dak" }).click(); await expect(page.locator("#reader")).toContainText("in Mail van Tim"); await foto(page, "namens-lezen");
  await expect(page.locator(".side-tools [data-kind=rules]")).toHaveJSProperty("hidden", true);
  await page.locator('#reader [data-act="reply"]').click(); await expect(form.locator('[name="from"] option:checked')).toHaveText("Namens Tim (tim@browser.test)"); await expect(page.locator("#composeDlg")).toBeVisible(); await page.keyboard.press("Escape"); await expect(page.locator("#composeDlg")).toBeHidden(); await dicht(page);
  await page.goto("/#instellingen/namens"); await root.locator("[data-voor]").click(); await expect(dlg).toContainText("Wat je doet staat in het logboek"); await foto(page, "namens-voor"); await dlg.locator("[data-close]").click(); await dicht(page);

  // Tim stopt het terwijl Sanne kijkt: ze gaat vanzelf terug naar haar eigen mail.
  const ander = await browser.newContext({ baseURL: new URL(page.url()).origin }), kijkt = await ander.newPage(); await login(kijkt, "sanne", "Sanne-password"); await kijkt.goto("/#mail"); await kijkt.locator("#postvakKeuze").selectOption({ label: "Mail van Tim" }); await expect(kijkt.locator("#messages li", { hasText: "Offerte dak" })).toBeVisible();
  await opnieuw("Tim"); await page.goto("/#instellingen/namens"); page.once("dialog", (d) => d.accept()); await root.locator("[data-wie]").click(); await dlg.locator("[data-stop]").click(); await expect(root.locator("[data-wie]")).toHaveCount(0);
  await expect(kijkt.locator("#messages li", { hasText: "Offerte dak" })).toHaveCount(0, { timeout: 20_000 }); await expect(kijkt.locator("#postvakKeuze")).toBeHidden(); await ander.close(); expect(errors).toEqual([]);
});
