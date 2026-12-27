import { test, expect } from "@playwright/test";

const foto = async (page: import("@playwright/test").Page, n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/omg-${n}.png` }); } };
const naar = (page: import("@playwright/test").Page, waar: string) => page.evaluate((h) => { location.hash = h; }, waar);
const binnen = async (page: import("@playwright/test").Page, waar: string) => { await page.goto(`/#${waar}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); };

test("omgevingen maken, vullen en wisselen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const thuis = (await (await request.get("/api/calendars", { headers })).json())[0].id, zaak = (await (await request.post("/api/calendars", { headers, data: { name: "Zaak", color: "#2f6db3" } })).json()).id;
  const om = new Date().setHours(34, 0, 0, 0); for (const [calendar_id, title] of [[zaak, "Klant bellen"], [thuis, "Zwemles"]]) expect((await request.post("/api/events", { headers, data: { calendar_id, title, start: om, end: om + 36e5 } })).ok()).toBe(true);
  await request.post("/api/taken", { headers, data: { titel: "Ramen lappen" } });
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "instellingen/omgevingen");
  const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), knop = page.locator(".bovenbalk .omg-knop"), d = page.locator("dialog[open]"), kies = async (naam: string) => { await knop.click(); await d.getByRole("button", { name: naam, exact: true }).click(); };
  await expect(knop).toBeHidden(); await foto(page, "leeg"); await sec.getByRole("button", { name: "Beginnen met Privé en Werk" }).click(); await expect(knop).toBeVisible(); await expect(knop).toHaveText("Alles");
  await sec.getByRole("button", { name: /Werk/ }).first().click(); await foto(page, "werk"); await d.getByRole("button", { name: /Wat hoort erbij/ }).click(); await d.getByLabel(/^Zaak/).check(); await foto(page, "dingen"); await d.getByRole("button", { name: "Opslaan" }).click(); await expect(d).toHaveCount(0);
  await expect(sec.getByRole("button", { name: /Werk/ }).first()).toContainText("Zaak"); await foto(page, "lijst");

  await page.evaluate(() => { location.hash = "vandaag"; }); const dag = page.locator("#dagAgenda"); await expect(dag).toContainText("Zwemles"); await expect(dag).toContainText("Klant bellen"); await expect(dag.locator(".omg-stip")).toHaveCount(2); await foto(page, "alles");
  await knop.click(); await foto(page, "wissel"); await d.getByRole("button", { name: "Werk", exact: true }).click();
  await expect(dag).not.toContainText("Zwemles"); await expect(dag).toContainText("Klant bellen"); await expect(dag.locator(".omg-stip")).toHaveCount(0); await expect(page.locator("#tab-vandaag")).not.toContainText("Ramen lappen"); await expect(knop).toHaveText("Werk"); await foto(page, "vandaag");
  // Een snelle taak komt in de lijst van Werk, die er dan vanzelf komt. De keuze blijft na opnieuw openen.
  await page.evaluate(() => { location.hash = "taken"; }); await expect(page.locator("#tab-taken")).not.toContainText("Ramen lappen"); await page.locator("#taskForm input").first().fill("Offerte maken"); await page.locator("#taskForm input").first().press("Enter"); await expect(page.locator("#tab-taken")).toContainText("Offerte maken"); await foto(page, "taken");
  await kies("Privé"); await expect(page.locator("#tab-taken")).toContainText("Ramen lappen"); await expect(page.locator("#tab-taken")).not.toContainText("Offerte maken");
  await page.reload(); await expect(knop).toHaveText("Privé"); await page.evaluate(() => { location.hash = "agenda"; }); await page.locator("#newEvent").click(); await expect(page.locator("#calSelect")).toHaveValue(String(thuis)); await page.keyboard.press("Escape");
  await kies("Werk"); await page.locator("#newEvent").click(); await expect(page.locator("#calSelect")).toHaveValue(String(zaak)); await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "mail"; }); await foto(page, "mail");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});

test("op de computer: een bedrijf erbij, een agenda verplaatsen en weer weghalen", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/api/omgevingen/begin", { headers, data: {} });
  await page.setViewportSize({ width: 1280, height: 800 }); await binnen(page, "instellingen/omgevingen");
  const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), knop = page.locator(".topbar .omg-knop"), d = page.locator("dialog[open]"); await expect(knop).toBeVisible();
  await sec.getByRole("button", { name: "Nieuwe omgeving" }).click(); await d.getByLabel("Naam").fill("Bakkerij de Vroege Vogel"); await foto(page, "nieuw"); await d.getByRole("button", { name: "Maken" }).click(); await expect(d).toContainText("Wat hoort bij"); await d.getByRole("button", { name: "Annuleren" }).click();
  await knop.click(); await d.getByRole("button", { name: "Bakkerij de Vroege Vogel" }).click(); await expect(knop).toHaveText("Bakkerij de Vroege Vogel");
  // Nog geen agenda hier: die komt er bij het opslaan van de eerste afspraak.
  await page.evaluate(() => { location.hash = "agenda"; }); await page.locator("#newEvent").click(); await expect(page.locator("#calSelect")).toHaveValue("nieuw"); await page.locator('#eventForm [name="title"]').fill("Deeg"); await foto(page, "afspraak"); await page.locator("#eventForm button.primary").click();
  await expect.poll(async () => (await (await request.get("/api/calendars", { headers })).json()).map((c: { name: string }) => c.name)).toContain("Bakkerij de Vroege Vogel"); await expect(page.locator("#tab-agenda")).toContainText("Deeg"); await foto(page, "computer");
  await page.evaluate(() => { location.hash = "instellingen/omgevingen"; }); await sec.getByRole("button", { name: /Bakkerij/ }).click(); await d.getByRole("button", { name: /Meldingen/ }).click(); await d.getByText("Alleen op vaste tijden").click(); await d.locator('[data-dag="5"]').click(); await foto(page, "uren"); await d.getByRole("button", { name: "Opslaan" }).click(); await expect(d).toHaveCount(0);
  expect((await (await request.get("/api/omgevingen", { headers })).json()).lijst[2].uren).toEqual({ aan: true, van: "08:00", tot: "18:00", dagen: [1, 2, 3, 4] });
  await sec.getByRole("button", { name: /Bakkerij/ }).click(); await d.getByRole("button", { name: "Weghalen" }).click(); await d.getByLabel("Waar moet het heen").selectOption({ label: "Werk" }); await d.getByRole("button", { name: "Weghalen" }).click(); await expect(d).toHaveCount(0); await expect(knop).toHaveText("Alles");
  await expect(sec.getByRole("button", { name: /Werk/ }).first()).toContainText("Bakkerij de Vroege Vogel"); expect(fouten).toEqual([]);
});

test("bestanden, notities, contacten en foto's per omgeving", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/api/omgevingen/begin", { headers, data: {} });
  await request.post("/api/bestanden/map", { headers, data: { naam: "Recepten" } }); await request.post("/api/notities", { headers, data: { titel: "Boodschappen" } }); await request.post("/api/contacts", { headers, data: { name: "Oma" } }); await request.post("/api/albums", { headers, data: { name: "Vakantie" } });
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "bestanden");
  const knop = page.locator(".bovenbalk .omg-knop"), d = page.locator("dialog[open]"), kies = async (naam: string) => { await knop.click(); await d.getByRole("button", { name: naam, exact: true }).click(); await expect(knop).toHaveText(naam); }, naar = (h: string) => page.evaluate((x) => { location.hash = x; }, h);
  const lijst = page.locator("#fileList"); await expect(lijst).toContainText("Recepten"); await expect(lijst.locator(".omg-stip")).toHaveCount(1); await foto(page, "bestanden");
  await kies("Werk"); await expect(lijst).not.toContainText("Recepten");
  await page.locator("#filesInput").setInputFiles({ name: "offerte.txt", mimeType: "text/plain", buffer: Buffer.from("Beste klant") }); await expect(lijst).toContainText("offerte.txt");
  await naar("notities"); await expect(page.locator("#noteList")).not.toContainText("Boodschappen"); await naar("notities/nieuw"); await page.locator("#noteTitle").fill("Overleg"); await page.locator("#noteText").click(); await expect(page).toHaveURL(/#notities\/\d+/); await naar("notities"); await expect(page.locator("#noteList")).toContainText("Overleg");
  await naar("contacten"); await expect(page.locator("#contactList")).not.toContainText("Oma"); await page.locator(".contact-bar button").click(); await page.locator("#contactForm [name=name]").fill("Bakker Jansen"); await expect(page.locator("#contactForm [name=boek]")).toHaveValue("nieuw"); await foto(page, "contact"); await page.locator("#contactForm button.primary").click(); await expect(page.locator("#contactList")).toContainText("Bakker Jansen"); await foto(page, "contacten");
  await kies("Alles"); await expect(page.locator("#contactList")).toContainText("Oma"); await expect(page.locator("#contactList .omg-stip")).toHaveCount(2); await foto(page, "contacten-alles");
  // Een map van Privé naar Werk zetten.
  await naar("bestanden"); await expect(lijst).toContainText("offerte.txt"); await lijst.getByRole("button", { name: "Meer voor Recepten" }).click(); await foto(page, "map-menu"); await d.getByRole("button", { name: "Omgeving: Privé" }).click(); await foto(page, "map-kies"); await d.getByRole("button", { name: "Werk", exact: true }).click(); await expect(d).toHaveCount(0);
  await kies("Werk"); await expect(lijst).toContainText("Recepten"); await naar("notities"); await expect(page.locator("#noteList")).not.toContainText("Boodschappen");
  await naar("instellingen/omgevingen"); await page.locator('.settings-sec[data-sec="omgevingen"]').getByRole("button", { name: /Werk/ }).first().click(); await d.getByRole("button", { name: /Wat hoort erbij/ }).click(); await expect(d.getByLabel(/^Recepten/)).toBeChecked(); await foto(page, "alles-erbij"); expect(fouten).toEqual([]);
});

test("zoeken in de open omgeving en de vraag over de afzender", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, post = async (url: string, data: object) => { const r = await request.post(url, { headers, data }); expect(r.ok(), url).toBe(true); return r.json(); };
  await post("/api/omgevingen/begin", {}); const [prive, werk] = (await (await request.get("/api/omgevingen", { headers })).json()).lijst;
  const vak = (await post("/api/postvakken", { name: "Bakkerij", localpart: "bakkerij", members: [1] })).id, boek = (await post(`/api/omgevingen/${werk.id}/thuis`, { soort: "adresboek" })).id;
  expect((await request.put(`/api/omgevingen/${werk.id}/dingen`, { headers, data: { soort: "postvak", ids: [vak] } })).ok()).toBe(true);
  await post("/api/contacts", { name: "Molen Jansen", email: "owner@browser.test", boek }); await post("/api/contacts", { name: "Molen Oma", email: "oma@thuis.test" });
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "zoeken");
  const knop = page.locator(".bovenbalk .omg-knop"), d = page.locator("dialog[open]"), lijst = page.locator("#zoekLijst"), waar = page.locator(".zoek-waar");
  await page.locator("#zoekQ").fill("molen"); await expect(lijst).toContainText("Molen Oma"); await expect(lijst).toContainText("Molen Jansen"); await expect(lijst.locator(".omg-stip")).toHaveCount(2); await expect(waar).toBeHidden(); await foto(page, "zoek-alles");
  await knop.click(); await d.getByRole("button", { name: "Werk", exact: true }).click(); await expect(lijst).not.toContainText("Molen Oma"); await expect(lijst).toContainText("Molen Jansen"); await expect(waar).toContainText("Je zoekt in Werk."); await foto(page, "zoek-werk");
  await waar.getByRole("button", { name: "Overal zoeken" }).click(); await expect(lijst).toContainText("Molen Oma"); await waar.getByRole("button", { name: "Alleen in Werk" }).click(); await expect(lijst).not.toContainText("Molen Oma");

  const schrijf = async () => { await page.goto("/#mail"); await page.getByRole("button", { name: "Nieuw bericht" }).first().click(); }, van = page.locator("#composeForm [name=from]");
  await schrijf(); await expect(van).toHaveValue(String(vak)); await page.locator("#composeForm").getByRole("button", { name: "Sluiten" }).click();
  await knop.click(); await d.getByRole("button", { name: "Privé", exact: true }).click(); await schrijf(); await expect(van).not.toHaveValue(String(vak));
  await page.locator("#composeForm [name=to]").fill("owner@browser.test"); await page.locator("#composeForm [name=subject]").fill("Meel"); await page.locator("#sendBtn").click();
  const vraag = page.locator("dialog[open]").last(); await expect(vraag).toContainText("owner@browser.test hoort bij Werk, maar je schrijft vanuit Privé."); await foto(page, "afzender");
  await page.keyboard.press("Escape"); await expect(page.locator("#composeForm")).toContainText("Nog niet verstuurd."); await page.locator("#sendBtn").click(); await vraag.getByRole("button", { name: /^Versturen als bakkerij@/ }).click();
  await expect(page.locator("#composeForm")).toBeHidden(); expect((await (await request.get(`/api/mail/outbox?postvak=${vak}`, { headers })).json())[0].mail.subject).toBe("Meel"); expect(prive.soort).toBe("prive");
  // Elk adres heeft een eigen handtekening; het scherm begint met het adres van de open omgeving.
  await knop.click(); await d.getByRole("button", { name: "Werk", exact: true }).click(); await naar(page, "instellingen/mailgemak"); await expect(page.locator("#gemakVak option:checked")).toHaveText(/^bakkerij@/); await page.locator("#signatureForm textarea").fill("De bakker"); await page.locator("#signatureForm button.primary").click();
  await expect(page.locator("#gemakVak")).toBeVisible(); await foto(page, "handtekening"); await expect.poll(async () => (await (await request.get(`/api/mail/prefs?postvak=${vak}`, { headers })).json()).signature).toBe("De bakker"); expect((await (await request.get("/api/mail/prefs", { headers })).json()).signature).toBe(""); expect(fouten).toEqual([]);
});

test("alles in één keer van Privé naar Werk, en weer terug", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/api/omgevingen/begin", { headers, data: {} }); await request.post("/api/taken", { headers, data: { titel: "Offerte maken" } });
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "instellingen/omgevingen");
  const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), knop = page.locator(".bovenbalk .omg-knop"), d = page.locator("dialog[open]"), kies = async (naam: string) => { await knop.click(); await d.getByRole("button", { name: naam, exact: true }).click(); await expect(knop).toHaveText(naam); };
  await sec.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await d.getByRole("button", { name: "Een hele omgeving verplaatsen" }).click(); await expect(d.locator("[data-wat]")).toContainText("Postvakken: 1"); await expect(d.locator("[name=van]").locator("option:checked")).toHaveText("Privé"); await expect(d.locator("[name=naar]").locator("option:checked")).toHaveText("Werk");
  await foto(page, "verhuis"); await d.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await expect(d).toHaveCount(0); await expect(sec).toContainText("Alles uit Privé staat nu in Werk."); await foto(page, "verhuisd");
  await kies("Werk"); await naar(page, "taken"); await expect(page.locator("#tab-taken")).toContainText("Offerte maken"); await kies("Privé"); await expect(page.locator("#tab-taken")).not.toContainText("Offerte maken");
  await naar(page, "instellingen/omgevingen"); await sec.getByRole("button", { name: "Terugzetten" }).click(); await expect(sec).not.toContainText("staat nu in"); await naar(page, "taken"); await expect(page.locator("#tab-taken")).toContainText("Offerte maken");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
