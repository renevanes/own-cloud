import { test, expect } from "@playwright/test";
const phone = { width: 390, height: 780 };
let auth: { authorization: string };
test.beforeEach(async ({ request, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("taken op de telefoon: toevoegen, datum en herinnering, afvinken en ongedaan maken", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize(phone);
  await page.evaluate(() => { (window as any).wekker = []; (window as any).EigenPhone = { remindersChanged: (ask: boolean) => (window as any).wekker.push(ask) }; });
  await page.locator('[data-tab="meer"]').click(); await page.locator('#meerList a[href="#taken"]').click();
  await expect(page.locator("#taskList")).toContainText("Geen open taken");
  await page.locator("#taskForm input").fill("Melk <b>halen</b>"); await page.keyboard.press("Enter");
  await expect(page.locator("#taskList [data-open]")).toHaveText("Melk <b>halen</b>"); await expect(page.locator("#taskForm input")).toHaveValue("");
  // Met datum en herinnering: de datum vult hij zelf in.
  await page.locator("#taskForm input").fill("Huur betalen"); await page.locator("#taskMore").click();
  await expect(page.locator("#taskDlg input[name=titel]")).toHaveValue("Huur betalen");
  await page.locator("#taskDlg select[name=soort]").selectOption("avond"); await expect(page.locator("#taskDlg input[name=datum]")).not.toHaveValue("");
  await page.locator("#taskDlg select[name=herhaal]").selectOption("week"); await page.locator("#taskDlg button.primary").click();
  const huur = page.locator("#taskList li", { hasText: "Huur betalen" }); await expect(huur).toContainText("elke week");
  expect(await page.evaluate(() => (window as any).wekker)).toEqual([false, true]);
  await huur.locator("[data-check]").click(); await expect(page.locator("#melding")).toContainText("Volgende keer"); await expect(huur).toBeVisible();
  const melk = page.locator("#taskList li", { hasText: "Melk" }); await melk.locator("[data-check]").click(); await expect(melk).toHaveCount(0);
  await page.locator("#melding button").click(); await expect(melk).toBeVisible();
  // Een herinnering in het verleden kan niet.
  await melk.locator("[data-open]").click(); await page.locator("#taskDlg select[name=soort]").selectOption("zelf"); await page.locator("#taskDlg input[name=moment]").fill("2020-01-01T10:00"); await page.locator("#taskDlg button.primary").click();
  await expect(page.locator("#taskDlg .error")).toContainText("al voorbij"); await page.locator("#taskDlg [data-close]").click();
  // Eigen lijst.
  await page.locator("#taskListNew").click(); await page.locator("#taskDlg input[name=naam]").fill("Boodschappen"); await page.locator("#taskDlg button.primary").click();
  await expect(page.locator("#taskList")).toContainText("Geen open taken"); await page.locator("#taskForm input").fill("Kaas"); await page.keyboard.press("Enter"); await expect(page.locator("#taskList")).toContainText("Kaas");
  await expect(page.locator("#taskView option:checked")).toHaveText("Boodschappen (1)");
  expect(errors).toEqual([]);
});

test("veel taken en notities: per bladzijde, dus geen lange pagina; een taak met datum staat in de agenda", async ({ page, request }) => {
  await page.setViewportSize(phone);
  const d = new Date(), vandaag = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  for (let i = 0; i < 20; i++) { await request.post("/api/taken", { headers: auth, data: { titel: `Taak ${i}`, ...(i ? {} : { datum: vandaag }) } }); await request.post("/api/notities", { headers: auth, data: { titel: `Notitie ${i}`, tekst: "tekst ".repeat(80) } }); }
  for (const [hash, list, pager] of [["taken", "#taskList", "#taskPager"], ["notities", "#noteList", "#notePager"]]) {
    await page.goto(`/#${hash}`); await expect(page.locator(`${list} .file-row`).first()).toBeVisible(); await expect(page.locator(pager)).toBeVisible();
    expect(await page.locator(`#tab-${hash}`).evaluate((el) => Math.max(el.scrollHeight - el.clientHeight, ...[...el.children].map((c) => c.scrollHeight - c.clientHeight)))).toBeLessThan(60);
    await page.locator(`${pager} [data-blad="1"]`).click(); await expect(page.locator(`${pager} span`)).toContainText("2 van");
  }
  await page.locator('[data-tab="agenda"]').click(); await page.locator('#dayList a[href^="#taken/"]').click();
  await expect(page.locator("#taskDlg input[name=titel]")).toHaveValue("Taak 0");
});

test("een nieuwe taak die op een later blad komt, zegt waar hij staat; een weggegooide notitie haal je meteen terug", async ({ page, request }) => {
  await page.setViewportSize(phone); const morgen = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  for (let i = 0; i < 14; i++) await request.post("/api/taken", { headers: auth, data: { titel: `Taak ${i}`, datum: morgen } });
  await request.post("/api/notities", { headers: auth, data: { titel: "Wifi gasten", tekst: "op de koelkast" } });
  await page.goto("/#taken"); await expect(page.locator("#taskPager")).toBeVisible();
  await page.locator("#taskForm input").fill("Kaas"); await page.keyboard.press("Enter");
  await expect(page.locator("#melding")).toContainText('De taak staat onder "Zonder datum"'); await expect(page.locator("#taskList")).not.toContainText("Kaas");
  await page.locator("#melding button").click(); await expect.poll(async () => (await (await request.get("/api/taken", { headers: auth })).json()).totaal).toBe(14);
  await page.goto("/#notities"); const rij = page.locator("#noteList [data-id]"); await rij.click(); await page.locator("#noteDelete").click();
  await expect(page.locator("#melding")).toContainText("De notitie is verwijderd"); await expect(rij).toHaveCount(0); await page.locator("#melding button").click(); await expect(rij).toContainText("Wifi gasten");
});

test("notities bewaren vanzelf, en een wijziging op een ander toestel gaat nooit verloren", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  // Zonder open lijn (vanaf het herladen): dan bewaart dit scherm zelf de hele tekst. Met lijn: samen-typen.spec.ts.
  await page.context().route("**/api/lijn*", (r) => r.abort());
  await page.goto("/#notities"); await page.locator("#notesNew").click(); await page.locator("#noteTitle").fill("Vakantie"); await page.keyboard.press("Enter"); await page.keyboard.type("Paspoort mee");
  await expect(page.locator("#noteState")).toHaveText("Opgeslagen"); await expect(page).toHaveURL(/#notities\/\d+$/);
  await page.reload(); await expect(page.locator("#noteText")).toHaveValue("Paspoort mee");
  // Doortypen en meteen weg: ook dat is bewaard.
  await page.locator("#noteText").fill("Paspoort en tickets mee"); await page.locator('[data-tab="mail"]').click(); await page.locator('[data-tab="notities"]').click();
  await expect(page.locator("#noteList")).toContainText("Paspoort en tickets mee"); await page.locator("#noteList [data-id]").click(); await expect(page.locator("#noteText")).toHaveValue("Paspoort en tickets mee");
  const n = (await (await request.get("/api/notities", { headers: auth })).json()).items[0];
  // De telefoon is de computer net voor.
  let telefoon: boolean | undefined;
  await page.context().route(`**/api/notities/${n.id}`, async (r) => {
    if (r.request().method() === "PATCH") telefoon ??= (await request.patch(`/api/notities/${n.id}`, { headers: auth, data: { tekst: "Van de telefoon", basis: n.gewijzigd } })).ok();
    await r.continue();
  });
  await page.locator("#noteText").fill("Van de computer"); await expect(page.locator("#noteState")).toContainText("als kopie bewaard"); expect(telefoon).toBe(true);
  const all = (await (await request.get("/api/notities", { headers: auth })).json()).items; expect(all.map((x: any) => `${x.titel}: ${x.begin}`).sort()).toEqual(["Vakantie (kopie): Van de computer", "Vakantie: Van de telefoon"]);
  // Weggooien en terugzetten.
  await page.locator("#noteDelete").click(); await expect(page.locator("#noteEditor")).toBeHidden(); await expect(page.locator("#noteList [data-id]")).toHaveCount(1);
  await page.locator("#notesTrash").click(); await page.locator("#noteList [data-id]").click(); await page.locator("#noteBack").click(); await expect(page.locator("#noteList [data-id]")).toHaveCount(2);
  expect(errors).toEqual([]);
});

for (const lijn of [true, false]) test(`"Opgeslagen" staat er pas als ook bewaard is wat je tijdens het bewaren typte (${lijn ? "met" : "zonder"} open lijn)`, async ({ page, request }) => {
  if (!lijn) { await page.context().route("**/api/lijn*", (r) => r.abort()); await page.reload(); await expect(page.locator("#app")).toBeVisible(); }
  // De eerste keer bewaren duurt tot je klaar bent met typen.
  let verder!: () => void; const getypt = new Promise<void>((r) => { verder = r; });
  await page.context().route("**/api/notities", async (r) => { if (r.request().method() !== "POST") return r.continue(); const antwoord = await r.fetch(); await getypt; await r.fulfill({ response: antwoord }); });
  await page.goto("/#notities"); await page.locator("#notesNew").click(); await page.locator("#noteTitle").fill("Vakantie"); await page.keyboard.press("Enter"); await page.keyboard.type("Paspoort mee"); verder();
  await expect(page.locator("#noteState")).toHaveText("Opgeslagen"); const items = (await (await request.get("/api/notities", { headers: auth })).json()).items;
  expect(items.map((x: any) => `${x.titel}: ${x.begin}`)).toEqual(["Vakantie: Paspoort mee"]); await page.reload(); await expect(page.locator("#noteText")).toHaveValue("Paspoort mee");
});

test("taken en notities die je opende blijven zonder verbinding leesbaar als je dat aanzet", async ({ page, context, request }) => {
  await request.post("/api/notities", { headers: auth, data: { titel: "Kluiscode", tekst: "links 3, rechts 7" } });
  await page.goto("/#instellingen/offline"); await page.locator("#offlineForm input[name=notes]").check(); await page.locator("#offlineForm button.primary").click(); await expect(page.locator("#offlineMessage")).toContainText("Ingeschakeld");
  await page.goto("/#notities"); await page.locator("#noteList [data-id]").click(); await expect(page.locator("#noteText")).toHaveValue("links 3, rechts 7"); await page.waitForTimeout(500);
  await context.setOffline(true); await page.reload(); await expect(page.locator("#noteText")).toHaveValue("links 3, rechts 7");
});

test("zoeken vindt een taak en een notitie, opent ze, en terug brengt je bij de resultaten", async ({ page, request }) => {
  await page.setViewportSize(phone);
  for (const [url, data] of [["/api/taken", { titel: "Tent lenen voor Texel" }], ["/api/notities", { titel: "Paklijst Texel", tekst: "slaapzak" }]] as const) expect((await request.post(url, { headers: auth, data })).ok()).toBeTruthy();
  await page.locator("#zoekKnop").click(); await page.locator("#zoekQ").fill("texel");
  await page.locator("#zoekLijst [data-soort=taken]").click(); await expect(page.locator("#taskDlg input[name=titel]")).toHaveValue("Tent lenen voor Texel");
  await page.goBack(); await expect(page.locator("#taskDlg")).toBeHidden(); await expect(page.locator("#tab-zoeken")).toBeVisible();
  await page.locator("#zoekLijst [data-soort=notities]").click(); await expect(page.locator("#noteText")).toHaveValue("slaapzak");
  await page.goBack(); await expect(page.locator("#zoekLijst [data-soort=taken]")).toBeVisible();
});
