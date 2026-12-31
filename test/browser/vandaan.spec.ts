import { test, expect } from "@playwright/test";

test("Waar kom je vandaan: Dropbox koppelen, en contacten uit een lijst van Outlook", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await request.post("/__test/reset"); await request.post("/__test/dropbox"); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/van-${n}.png` }); } };
  await page.goto("/#instellingen/vandaan"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="vandaan"]'), van = page.locator("#vandaanDlg"), opslag = page.locator('[data-blok="opslagdienst"]'), dlg = page.locator("#opslagdienstDlg"), kop = page.locator("#koppelDlg"), lijst = page.locator("#contactlijstDlg");
  await expect(scherm.locator("[data-van]")).toHaveCount(8); await expect.poll(() => page.locator("#schermTitel").evaluate((t) => t.scrollWidth <= t.clientWidth)).toBe(true); await foto("diensten");
  await scherm.locator("[data-van=google]").click(); await expect(van.locator("[data-wat]")).toHaveCount(5); await foto("google"); await page.goBack(); await expect(van).toBeHidden(); await expect(page).toHaveURL(/#instellingen\/vandaan$/);

  // Zolang Eigen Cloud niet bij Microsoft en Dropbox is aangemeld, staat er eerlijk dat het nog niet kan. Wat wel kan staat bovenaan.
  await expect(scherm.locator("[data-van=dropbox]")).toContainText("Kan nog niet"); await expect(scherm.locator("[data-van=microsoft]")).toContainText("Nu alleen agenda's via je telefoon"); await scherm.locator("[data-van=microsoft]").click();
  await expect(van.locator("[data-wat]").filter({ hasText: "Kan nog niet" })).toHaveCount(3); await expect(van.locator("[data-wat]").first()).toContainText("Agenda's zonder inloggen"); await foto("microsoft-nog-niet"); await page.goBack(); await expect(van).toBeHidden();

  // Dropbox: van hier naar het scherm waar je hem koppelt, tot de bestanden binnen zijn.
  await scherm.locator("[data-van=dropbox]").click(); await van.locator("[data-wat]").click(); await expect(page).toHaveURL(/#instellingen\/opslagdienst$/);
  await opslag.locator("[data-koppel]").click(); await dlg.locator("[data-dienst=dropbox]").click(); await expect(kop.locator(".howto li")).toHaveCount(3); await expect(kop.locator("button.primary")).toBeHidden(); await foto("dropbox-stappen"); await kop.locator("[data-app] summary").click(); await foto("dropbox-stappen-open");
  await kop.locator("[name=id]").fill("sleutel-1"); await kop.locator("button.primary").click();
  const { code } = await (await request.post("/__test/dropbox-ja", { data: { adres: await kop.locator("a.btn").getAttribute("href") } })).json(); await foto("dropbox-code");
  await kop.locator("[name=code]").fill(code); await kop.locator("button.primary").click(); await expect(kop).toBeHidden();
  await expect(opslag).toContainText("Er komen 2 bestanden mee", { timeout: 15_000 }); await opslag.locator("[data-aan]").click(); await expect(opslag).toContainText("2 bestanden binnen. Voor", { timeout: 15_000 }); await foto("dropbox-binnen");
  await page.goto("/#instellingen/vandaan"); await expect(scherm.locator("[data-van=dropbox]")).toContainText("Gekoppeld: ");

  // Contacten: eerst kijken, dan pas overnemen. Daarna sta je bij Contacten.
  await scherm.locator("[data-van=microsoft]").click(); await foto("microsoft"); await van.getByRole("button", { name: "Contacten uit een bestand" }).click(); await expect(lijst).toBeVisible(); await foto("lijst");
  const bestand = (tekst: string) => lijst.locator("[name=lijst]").setInputFiles({ name: "contacts.csv", mimeType: "text/csv", buffer: Buffer.from(tekst) });
  await bestand("zomaar wat tekst"); await lijst.locator("button.primary").click(); await expect(lijst.locator(".error")).toContainText("vinden we geen contacten");
  await bestand("First Name,Last Name,E-mail Address,Mobile Phone\r\nAnna,Bakker,anna@voorbeeld.test,0612345678\r\nBram,Visser,bram@voorbeeld.test,\r\n"); await lijst.locator("button.primary").click();
  await expect(lijst.locator("h2")).toHaveText("2 contacten gevonden"); await expect(lijst.locator(".file-row")).toHaveCount(2); await foto("gevonden");
  await lijst.locator("button.primary").click(); await expect(lijst).toBeHidden(); await expect(page).toHaveURL(/#contacten$/); await expect(page.locator("#contactList")).toContainText("Anna Bakker"); await foto("contacten");
  // Nog een keer, nu vanaf Contacten: niemand dubbel.
  await page.locator(".contact-bar button").click(); await page.locator("#contactBestand").click(); await bestand("Naam;E-mailadres\r\nAnna Bakker;anna@voorbeeld.test\r\nCato Smit;cato@voorbeeld.test\r\n"); await lijst.locator("button.primary").click(); await lijst.locator("button.primary").click(); await expect(lijst).toBeHidden();
  await expect(page.locator("#contactList")).toContainText("Cato Smit"); await expect(page.locator("#contactList li").filter({ hasText: "Anna Bakker" })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});

test("Waar kom je vandaan: bij Apple brengt Foto's je bij de uitleg over iCloud", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#instellingen/vandaan"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await page.locator("[data-van=apple]").click(); await page.locator("#vandaanDlg [data-wat]", { hasText: "Foto's" }).click(); await expect(page).toHaveURL(/#instellingen\/importeren$/);
  await expect(page.getByText("Vink alleen iCloud-foto's aan")).toBeInViewport(); await expect(page.getByText("takeout.google.com")).toBeHidden();
  if (process.env.SCHERM) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SCHERM}/apple.png` }); }
  await expect(page.locator("#dropzone")).toContainText("Kies je zip-bestanden"); expect(errors).toEqual([]);
});

test("het overstapcentrum bewaart de controle en maakt een verslag", async ({ page, request }) => {
  await request.post("/__test/reset");
  await page.goto("/#instellingen/vandaan"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const open = page.locator('[data-sec="vandaan"] [data-controle]'), dlg = page.locator("#vandaanDlg");
  await open.click(); await dlg.locator("summary").click(); await dlg.locator("[data-vink]").first().check();
  const download = page.waitForEvent("download"); await dlg.locator("[data-bewaar]").click();
  expect((await download).suggestedFilename()).toBe("overstapverslag.json");
  await dlg.locator("[data-dicht]").click(); await open.click(); await dlg.locator("summary").click();
  await expect(dlg.locator("[data-vink]").first()).toBeChecked();
});
