import { test, expect } from "@playwright/test";
const phone = { width: 390, height: 780 };
let auth: { authorization: string };
test.beforeEach(async ({ request, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "zelfstandige" } });
  await page.setViewportSize(phone);
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("een klant op de telefoon: aanmaken, mail in zijn dossier, contact vastleggen en een taak", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/mail", { data: { subject: "Vraag over <b>brood</b>" } });
  await page.locator('[data-tab="meer"]').click(); await page.locator('#meerList a[href="#werk"]').click();
  await page.locator('[data-deel="klanten"]').click(); await page.locator('[data-doe="nieuweklant"]').click();
  await page.locator("#werkDlg [name=naam]").fill("Bakkerij <i>Jansen</i>"); await page.locator("#werkDlg [name=adressen]").fill("@gmail.com"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator("#werkDlg .error")).toContainText("iedereen een adres"); await page.locator("#werkDlg [name=adressen]").fill("@outside.test"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator("#werkTitel")).toHaveText("Bakkerij <i>Jansen</i>"); await expect(page.locator("#klantTijd")).toContainText("Vraag over <b>brood</b>");
  await page.locator('#werkVak [data-doe="contact"]').click(); await page.locator("#werkDlg [name=tekst]").fill("Wil meer broodjes"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator("#klantTijd .file-row").first()).toContainText("Wil meer broodjes");
  await page.locator('[data-blok="open"]').click(); await page.locator('[data-doe="taakerbij"]').click(); await page.locator("#werkDlg [name=titel]").fill("Offerte sturen"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator("#werkVak [data-taak]")).toContainText("Offerte sturen");
  await page.locator('[data-blok="contact"]').click(); await page.locator("#klantTijd [data-mail]").first().click(); await expect(page.locator("#tab-mail")).toBeVisible();
  expect(fouten).toEqual([]);
});

test("uren: stopwatch, invullen, op een factuur en weer open; de schermen blijven kort", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const k = await (await request.post("/api/klanten", { headers: auth, data: { naam: "Jansen", tarief: 8000 } })).json();
  await page.goto("/#werk"); await page.locator('[data-doe="start"]').click(); await page.locator("#werkDlg [name=klant]").selectOption(k.id); await page.locator("#werkDlg [name=tekst]").fill("Bouwen"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator(".werk-klok.loopt")).toContainText("Jansen"); await expect(page.locator("#werkTeller")).toHaveText(/0:00:0\d/);
  await page.locator('[data-doe="stop"]').click(); await expect(page.locator("#melding")).toContainText("0:05 uur opgeschreven bij Jansen");
  await page.locator('[data-deel="uren"]').click(); await page.locator("#werkNieuw").click(); await page.locator("#werkDlg [name=duur]").fill("1,5"); await page.locator("#werkDlg [name=klant]").selectOption(k.id); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator(".werk-uren [data-uur]")).toHaveCount(2); await expect(page.locator(".werk-uren .taak-kop")).toContainText("1:35");
  await page.locator('[data-deel="overzicht"]').click(); await page.locator('[data-doe="afrekenen"]').click(); await expect(page.locator(".werk-som")).toContainText("1:35 uur"); await page.locator("#werkDlg [data-lijst]").click(); await expect(page.locator("#werkDlg h3")).toHaveText("Klaarzetten voor je factuur"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator(".werk-regels")).toContainText("Bouwen: 0:05 uur"); await page.locator("#werkDlg [data-close]").click();
  await page.locator('[data-deel="uren"]').click(); await page.locator(".werk-uren [data-uur]").first().click(); await page.locator("#werkDlg button.primary").click(); await expect(page.locator("#melding")).toContainText("Alle 2 regels");
  await page.locator('[data-deel="ritten"]').click(); await page.locator("#werkNieuw").click(); await page.locator("#werkDlg [name=van]").fill("Thuis"); await page.locator("#werkDlg [name=naar]").fill("Utrecht"); await page.locator("#werkDlg [name=km]").fill("12,5"); await page.locator("#werkDlg button.primary").click();
  await expect(page.locator("#werkVak")).toContainText("25 km");
  // Veel klanten en uren: geen lange pagina.
  for (let i = 0; i < 25; i++) await request.post("/api/klanten", { headers: auth, data: { naam: `Klant ${i}` } });
  for (const deel of ["overzicht", "klanten", "ritten"]) {
    await page.goto(`/#werk/${deel}`); await page.reload(); await expect(page.locator("#werkVak > *").first()).toBeVisible();
    expect(await page.locator("#tab-werk").evaluate((el) => el.scrollHeight - el.clientHeight), deel).toBeLessThan(60);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), deel).toBeLessThanOrEqual(0);
  }
  await page.goto("/#werk/klanten"); await page.locator("#werkZoek").fill("Klant 24"); await expect(page.locator("#klantLijst [data-klant]")).toHaveCount(1); await expect(page.locator("#werkZoek")).toBeFocused();
  expect(fouten).toEqual([]);
});

test("zonder het onderdeel is er geen Werk in de app", async ({ page, request }) => {
  await request.put("/api/gebruik", { headers: auth, data: { onderdelen: { werk: false } } });
  await page.goto("/#werk"); await page.reload(); await expect(page.locator("#meerApp [data-erbij=werk]")).toBeVisible(); // je kunt hem hier meteen toevoegen
  await page.locator('[data-tab="meer"]').click(); await expect(page.locator('#meerList a[href="#taken"]')).toBeVisible(); await expect(page.locator('#meerList a[href="#werk"]')).toHaveCount(0);
});

test("Jira eerst nakijken en daarna opnemen in de maandstaat", async ({ page, request }) => {
  const klant = await (await request.post("/api/klanten", { headers: auth, data: { naam: "Werkplaats", tarief: 9500 } })).json();
  await page.goto(`/#werk/klant/${klant.id}`);
  await page.locator('#werkVak [data-blok="projecten"]').click();
  await page.locator('[data-doe="jira"]').click();
  const dlg = page.locator("#werkDlg");
  await dlg.locator("input[name=site]").fill("team.atlassian.net");
  const buffer = Buffer.from(JSON.stringify({ worklogs: [{ id: "72", started: "2026-03-04T12:00:00", timeSpentSeconds: 3600, issueId: "123" }] }));
  await dlg.locator("input[type=file]").setInputFiles({ name: "werk.json", mimeType: "application/json", buffer });
  await dlg.locator(".primary").click(); await expect(dlg.locator("[data-proef]")).toContainText("1:00");
  expect((await (await request.get("/api/uren", { headers: auth })).json()).totaal).toBe(0);
  await dlg.locator(".primary").click(); await expect(dlg).toBeHidden();
  await page.locator('[data-doe="maandstaat"]').click();
  await dlg.locator("input[type=month]").fill("2026-03");
  await expect(dlg.locator("[data-cijfers]")).toContainText("95,00");
  await dlg.locator("[name=kosten]").fill("40"); await expect(dlg.locator("[data-cijfers]")).toContainText("55,00");
});
