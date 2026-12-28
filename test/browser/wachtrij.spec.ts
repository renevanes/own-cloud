/** Wijzigen zonder verbinding: je ziet het meteen, het komt later één keer aan, en bij een botsing kies je zelf. */
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { ADRES } from "./adres.js";
import { klaargezet, staatEr } from "./toestel.js";
let auth: Record<string, string>, errors: string[];
const storing = (page: Page, soort: "" | "fout") => page.request.post("/__test/storing", { data: { soort } });
const morgen = (uur: number) => { const d = new Date(); d.setHours(uur, 0, 0, 0); return d.getTime(); };
const haal = async (r: APIRequestContext, pad: string) => (await r.get(pad, { headers: auth })).json();
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.post("/api/taken", { headers: auth, data: { titel: "Band plakken", notitie: "voorwiel" } });
  await request.post("/api/notities", { headers: auth, data: { titel: "Lijst", tekst: "melk" } });
  await request.post("/api/events", { headers: auth, data: { title: "Tandarts", start: morgen(12), end: morgen(13), location: "Utrecht" } });
  await request.post("/api/contacts", { headers: auth, data: { name: "Anna", email: "anna@outside.test" } });
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); // de offline-werker volgt hier anders de taal van deze computer (taal.spec.ts)
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  // De app zet alles klaar; het laatste is de tekst van je berichten.
  await klaargezet(page);
});
test.afterEach(async ({ page }) => { await storing(page, ""); expect(errors).toEqual([]); });
const weer = async (page: Page) => { await storing(page, ""); await naar(page, "instellingen/offline"); await page.locator("#syncOffline").click(); };
const bijgewerkt = (page: Page) => expect(page.locator("#offlineWacht")).toContainText("Alles is bijgewerkt", { timeout: 20_000 });

test("klaarzetten laat je mail ongelezen", async ({ request }) => {
  expect((await haal(request, "/api/mail/messages?folder=inbox"))[0].is_read).toBe(0);
});

for (const hoe of ["storing", "offline"] as const) test(`taken, notities, agenda en contacten: maken, wijzigen en weggooien (${hoe})`, async ({ page, request, context }) => {
  test.setTimeout(90_000);
  if (hoe === "storing") await storing(page, "fout"); else await context.setOffline(true);
  // Taken: een nieuwe, die ook weer wijzigen, en een bestaande afvinken.
  await naar(page, "taken"); await page.locator("#taskForm input[name=titel]").fill("Melk halen"); await page.locator("#taskForm input[name=titel]").press("Enter");
  await expect(page.locator("#taskList")).toContainText("Melk halen");
  await page.locator("#taskList [data-open]", { hasText: "Melk halen" }).click(); await page.locator("#taskDlg [name=titel]").fill("Havermelk halen"); await page.locator("#taskDlg button.primary").click();
  await expect(page.locator("#taskList")).toContainText("Havermelk halen");
  await page.getByRole("checkbox", { name: "Band plakken" }).click(); await expect(page.locator("#taskList")).not.toContainText("Band plakken");
  // Notities: een bestaande wijzigen en een nieuwe, met een tweede keer typen.
  await naar(page, "notities"); await page.locator("#noteList [data-id]").click(); await page.locator("#noteText").fill("melk en brood"); await expect(page.locator("#noteState")).toContainText("Opgeslagen");
  await naar(page, "notities/nieuw"); await page.locator("#noteTitle").fill("Idee"); await page.locator("#noteText").fill("een"); await expect(page.locator("#noteState")).toContainText("Opgeslagen");
  await page.locator("#noteText").fill("een twee"); await expect(page.locator("#noteState")).toContainText("Opgeslagen"); await expect(page.locator("#noteList [data-id]")).toHaveCount(2);
  // Agenda: wijzigen en een nieuwe.
  await naar(page, "agenda"); await page.locator("#dayList .item", { hasText: "Tandarts" }).click(); await page.locator("#eventForm [name=title]").fill("Mondhygiënist"); await page.locator("#eventForm button.primary").last().click();
  await expect(page.locator("#dayList")).toContainText("Mondhygiënist"); await expect(page.locator("#dayList")).not.toContainText("Tandarts");
  await page.locator("#newEvent").click(); await page.locator("#eventForm [name=title]").fill("Borrel"); await page.locator("#eventForm button.primary").last().click(); await expect(page.locator("#tab-agenda")).toContainText("Borrel");
  // Contacten: een nieuwe en een weg.
  await naar(page, "contacten"); await page.locator("#contactForm [name=name]").fill("Bram"); await page.locator("#contactForm button.primary").click(); await expect(page.locator("#contactList")).toContainText("Bram");
  await page.locator("#contactList [data-edit]", { hasText: "Anna" }).click(); await page.locator("#contactForm").getByRole("button", { name: "Verwijderen" }).click(); await expect(page.locator("#contactList")).not.toContainText("Anna");
  await expect(page.locator("#offlineBanner")).toContainText("wachten op verbinding");
  // De app opnieuw openen: alles staat er nog.
  await page.reload(); await naar(page, "taken"); await expect(page.locator("#taskList")).toContainText("Havermelk halen", { timeout: 15_000 }); await expect(page.locator("#taskList")).not.toContainText("Band plakken");

  if (hoe === "offline") await context.setOffline(false); await weer(page); await bijgewerkt(page);
  expect((await haal(request, "/api/taken")).items.map((t: any) => t.titel)).toEqual(["Havermelk halen"]); expect((await haal(request, "/api/taken?klaar=1")).items.map((t: any) => t.titel)).toEqual(["Band plakken"]);
  const notes = (await haal(request, "/api/notities")).items; expect(notes.map((n: any) => `${n.titel}: ${n.begin}`).sort()).toEqual(["Idee: een twee", "Lijst: melk en brood"]);
  const ev = await haal(request, `/api/events?from=${morgen(0)}&to=${morgen(0) + 3 * 864e5}`); expect(ev.map((e: any) => e.title).sort()).toEqual(["Borrel", "Mondhygiënist"]); expect(ev.find((e: any) => e.title !== "Borrel").location).toBe("Utrecht");
  expect((await haal(request, "/api/contacts")).map((c: any) => c.name)).toEqual(["Bram"]);
});

test("een nieuwe notitie blijft gewoon open en één notitie als de verbinding terugkomt terwijl je schrijft", async ({ page, request }) => {
  await storing(page, "fout"); await naar(page, "notities/nieuw"); await page.locator("#noteText").fill("begin"); await expect(page.locator("#noteState")).toContainText("Opgeslagen");
  await storing(page, ""); await expect.poll(async () => (await haal(request, "/api/notities")).totaal, { timeout: 25_000 }).toBe(2);
  await page.locator("#noteText").fill("begin en eind"); await expect(page.locator("#noteState")).toContainText("Opgeslagen");
  await expect.poll(async () => (await haal(request, "/api/notities")).items.map((n: any) => n.begin).sort()).toEqual(["begin en eind", "melk"]);
});

test("schreef er intussen iemand anders in dezelfde notitie, dan komen beide teksten erin; alleen bij dezelfde woorden kies je", async ({ page, request }) => {
  const id = (await haal(request, "/api/notities")).items[0].id, elders = async (tekst: string) => { const { gewijzigd } = await haal(request, `/api/notities/${id}`); expect((await request.patch(`/api/notities/${id}`, { headers: auth, data: { tekst, basis: gewijzigd } })).ok()).toBeTruthy(); };
  const schrijf = async (tekst: string) => { await naar(page, `notities/${id}`); await page.locator("#noteText").fill(tekst); await expect(page.locator("#noteState")).toHaveText("Opgeslagen"); };
  await elders("melk\nbrood\nkaas"); await naar(page, `notities/${id}`); await expect(page.locator("#noteText")).toHaveValue("melk\nbrood\nkaas"); await klaargezet(page);
  await page.context().setOffline(true); await schrijf("melk halfvol\nbrood\nkaas"); await elders("melk\nbrood\nkaas\neieren"); await page.context().setOffline(false); await weer(page); await bijgewerkt(page);
  await expect.poll(async () => (await haal(request, `/api/notities/${id}`)).tekst).toBe("melk halfvol\nbrood\nkaas\neieren");
  await naar(page, `notities/${id}`); await expect(page.locator("#noteText")).toHaveValue("melk halfvol\nbrood\nkaas\neieren"); await klaargezet(page);
  await page.context().setOffline(true); await schrijf("melk vol\nbrood\nkaas\neieren"); await elders("melk mager\nbrood\nkaas\neieren"); await page.context().setOffline(false); await weer(page);
  await expect(page.locator("#offlineWacht")).toContainText("Lijst"); await expect(page.locator("#offlineWacht")).toContainText("melk mager"); expect((await haal(request, `/api/notities/${id}`)).tekst).toBe("melk mager\nbrood\nkaas\neieren");
});

test("andere velden gaan vanzelf samen, hetzelfde veld vraagt om je keuze", async ({ page, request }) => {
  const [taak] = (await haal(request, "/api/taken")).items, wijzig = async (titel: string, notitie: string) => {
    await naar(page, "taken"); await page.locator("#taskList [data-open]").first().click(); await page.locator("#taskDlg [name=titel]").fill(titel); if (notitie) await page.locator("#taskDlg [name=notitie]").fill(notitie); await page.locator("#taskDlg button.primary").click(); await expect(page.locator("#taskList")).toContainText(titel);
  };
  const elders = (data: object) => page.request.post("/__test/binnen", { data: { method: "PATCH", url: `/api/taken/${taak.id}`, payload: data, auth } });
  await storing(page, "fout"); await wijzig("Band vervangen", ""); await elders({ notitie: "achterwiel" }); await weer(page); await bijgewerkt(page);
  expect(await haal(request, `/api/taken/${taak.id}`)).toMatchObject({ titel: "Band vervangen", notitie: "achterwiel" });
  // Nu hetzelfde veld, op beide plekken.
  await expect.poll(async () => page.evaluate(async (id) => (await (await fetch(`/api/taken/${id}`)).json()).notitie, taak.id)).toBe("achterwiel");
  await storing(page, "fout"); await wijzig("Hier gekozen", ""); await elders({ titel: "Elders gekozen" }); await weer(page);
  const rij = page.locator("#offlineWacht li"); await expect(rij).toContainText("Welke versie wil je houden?", { timeout: 20_000 }); await expect(rij).toContainText("Hier gekozen"); await expect(rij).toContainText("Elders gekozen");
  await expect(page.locator("#offlineBanner")).toContainText("vraagt je keuze"); expect((await haal(request, `/api/taken/${taak.id}`)).titel).toBe("Elders gekozen");
  if (process.env.SCHERM) { await page.setViewportSize({ width: 390, height: 800 }); await page.screenshot({ path: process.env.SCHERM }); }
  await rij.getByRole("button", { name: "Allebei houden" }).click(); await bijgewerkt(page);
  expect((await haal(request, "/api/taken")).items.map((t: any) => t.titel).sort()).toEqual(["Elders gekozen", "Hier gekozen (kopie)"]);
});

test("mail: archiveren, een ster en versturen zonder verbinding; terughalen kan tot hij weg is", async ({ page, request }) => {
  await storing(page, "fout"); await naar(page, "mail"); await page.locator("#messages li").first().click(); await expect(page.locator("#reader")).toContainText("Header safety");
  await page.locator('#reader [data-act="star"]').click(); await expect(page.locator('#reader [data-act="star"]')).toHaveAttribute("aria-label", "Ster weghalen");
  await page.locator('#reader [data-act="archive"]').click(); await expect(page.locator("#messages")).not.toContainText("Header safety");
  const schrijf = async (onderwerp: string) => { await page.locator("#compose").click(); await page.locator("#composeForm [name=to]").fill("owner@browser.test"); await page.locator("#composeForm [name=subject]").fill(onderwerp); await page.locator("#composeForm textarea").fill("Hallo"); await page.locator("#sendBtn").click(); await expect(page.locator("#composeDlg")).toBeHidden(); };
  await schrijf("Toch niet"); await page.getByRole("button", { name: "Postvak uit" }).click(); await expect(page.locator("#mailToolsDialog")).toContainText("Gaat weg zodra er verbinding is");
  await page.locator("#mailToolsDialog [data-cancel]").click(); await expect(page.locator("#mailToolsDialog")).toContainText("Geen uitgaande berichten"); await page.locator("#mailToolsDialog [data-close]").click();
  await schrijf("Uit de trein"); await weer(page); await bijgewerkt(page);
  expect((await haal(request, "/api/mail/messages?folder=archive"))[0]).toMatchObject({ subject: "Header safety", is_starred: 1, is_read: 1 });
  // Hij staat één keer in de verzendrij van je cloud, zonder dat je nog iets hoeft te doen.
  const uit = await haal(request, "/api/mail/outbox"); expect(uit.map((o: any) => o.mail.subject)).toEqual(["Uit de trein"]); expect(uit[0].sendAt ?? 0).toBeLessThanOrEqual(Date.now() + 30_000);
  expect(await haal(request, "/api/mail/drafts")).toEqual([]);
});

test("kwam een wijziging wel aan maar het antwoord niet, dan komt hij niet dubbel", async ({ page, request }) => {
  await page.request.post("/__test/storing", { data: { soort: "antwoordkwijt" } });
  await naar(page, "taken"); await page.locator("#taskForm input[name=titel]").fill("Maar één keer"); await page.locator("#taskForm input[name=titel]").press("Enter"); await expect(page.locator("#taskList")).toContainText("Maar één keer", { timeout: 20_000 });
  await weer(page); await bijgewerkt(page);
  expect((await haal(request, "/api/taken")).items.map((t: any) => t.titel).sort()).toEqual(["Band plakken", "Maar één keer"]);
});

test("een afspraak die zich herhaalt: één keer, alles vanaf een keer, en de hele reeks", async ({ page, request }) => {
  test.setTimeout(60_000); const dag = 864e5, van = morgen(0), titels = async () => (await haal(request, `/api/events?from=${van}&to=${van + 7 * dag}`)).map((e: any) => [e.title, new Date(e.occurrence_start).getHours(), Math.floor((e.occurrence_start - van) / dag)]);
  const { id } = await (await request.post("/api/events", { headers: auth, data: { title: "Zwemles", start: morgen(9), end: morgen(10), rrule: "FREQ=DAILY;COUNT=6", tz: Intl.DateTimeFormat().resolvedOptions().timeZone } })).json();
  const agenda = (await haal(request, `/api/events/${id}`)).calendar_id;
  await page.evaluate(async ([a, b]) => { await fetch(`/api/events?from=${a}&to=${b}`); await new Promise((r) => setTimeout(r, 500)); }, [van - 45 * dag, van + 60 * dag]); await storing(page, "fout");
  const zie = () => page.evaluate(async ([a, b]) => (await (await fetch(`/api/events?from=${a}&to=${b}`)).json()).map((e: any) => [e.title, new Date(e.occurrence_start).getHours(), Math.floor((e.occurrence_start - a) / 864e5)]), [van, van + 7 * dag]);
  const doe = (pad: string, method: string, body?: object) => page.evaluate(async ([pad, method, body]) => { const r = await fetch(pad as string, { method: method as string, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return [r.status, await r.json()]; }, [pad, method, body] as const);
  // In het scherm: alleen deze keer.
  await naar(page, "agenda"); await page.locator("#dayList .item", { hasText: "Zwemles" }).click(); await page.locator("#eventForm [name=title]").fill("Zwemles in Oost"); await page.locator("#eventForm button.primary").last().click();
  await page.locator("#reeksDlg").getByRole("button", { name: "Alleen deze keer" }).click(); await expect(page.locator("#dayList")).toContainText("Zwemles in Oost");
  // Nog een keer openen en wijzigen: het blijft één losse keer.
  await page.locator("#dayList .item", { hasText: "Zwemles in Oost" }).click(); await page.locator("#eventForm [name=location]").fill("Oosterbad"); await page.locator("#eventForm button.primary").last().click(); await expect(page.locator("#eventDlg")).toBeHidden();
  const basis = { title: "Zwemles", location: null, description: null, calendar_id: agenda, reminder_min: null, all_day: false, rrule: "FREQ=DAILY;COUNT=6" }, keer = (n: number, uur: number) => ({ start: morgen(uur) + n * dag, end: morgen(uur + 1) + n * dag });
  // De hele reeks een uur later, vanaf de vierde keer nog een naam erbij, de derde keer weg.
  expect((await doe(`/api/events/${id}/reeks`, "POST", { ...basis, ...keer(1, 10), occurrence: keer(1, 9).start, deel: "alles" }))[0]).toBe(202);
  expect((await doe(`/api/events/${id}/reeks`, "POST", { ...basis, title: "Zwemles B", ...keer(3, 10), occurrence: keer(3, 10).start, deel: "volgend" }))[0]).toBe(202);
  expect((await doe(`/api/events/${id}?occurrence=${keer(2, 10).start}`, "DELETE"))[0]).toBe(202);
  const goed = [["Zwemles in Oost", 9, 0], ["Tandarts", 12, 0], ["Zwemles", 10, 1], ["Zwemles B", 10, 3], ["Zwemles B", 10, 4], ["Zwemles B", 10, 5]];
  expect(await zie()).toEqual(goed); await weer(page); await bijgewerkt(page); expect(await titels()).toEqual(goed);
  expect((await haal(request, `/api/events?from=${van}&to=${van + dag}`)).find((e: any) => e.title === "Zwemles in Oost").location).toBe("Oosterbad");
});

test("een gewijzigde keer weer weghalen, en de reeks is intussen ergens anders weg", async ({ page, request }) => {
  const maak = async (title: string, uur: number) => (await (await request.post("/api/events", { headers: auth, data: { title, start: morgen(uur), end: morgen(uur + 1), rrule: "FREQ=DAILY;COUNT=2" } })).json()).id;
  const a = await maak("Lopen", 7), b = await maak("Koor", 20), van = morgen(0), tot = van + 3 * 864e5;
  const uit = await page.evaluate(async ([a, b, van, tot]) => {
    await fetch(`/api/events?from=${van}&to=${tot}`); await new Promise((r) => setTimeout(r, 500)); await fetch("/__test/storing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ soort: "fout" }) });
    const lijst = async () => (await (await fetch(`/api/events?from=${van}&to=${tot}`)).json()), los = async (id: number, title: string) => { const e = (await lijst()).find((x: any) => x.id === id); return (await (await fetch(`/api/events/${id}/reeks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, calendar_id: e.calendar_id, start: e.start, end: e.end, all_day: false, occurrence: e.occurrence_start, deel: "een" }) })).json()).id; };
    const x = await los(a, "Hardlopen"); await fetch(`/api/events/${x}`, { method: "DELETE" }); await los(b, "Koor met taart"); return (await lijst()).map((e: any) => e.title);
  }, [a, b, van, tot]);
  expect(uit.sort()).toEqual(["Koor", "Koor met taart", "Lopen", "Tandarts"]);
  await page.request.post("/__test/binnen", { data: { method: "DELETE", url: `/api/events/${b}`, payload: {}, auth } }); await weer(page);
  await page.locator("#offlineWacht li").getByRole("button", { name: "Mijn versie terugzetten" }).click(); await bijgewerkt(page);
  expect((await haal(request, `/api/events?from=${van}&to=${tot}`)).map((e: any) => e.title).sort()).toEqual(["Koor met taart", "Lopen", "Tandarts"]);
});

test("uren schrijven, wijzigen en de stopwatch zonder verbinding", async ({ page, request }) => {
  test.setTimeout(60_000); await request.put("/api/gebruik", { headers: auth, data: { soort: "zelfstandige" } });
  const k = await (await request.post("/api/klanten", { headers: auth, data: { naam: "Jansen", tarief: 8000 } })).json(), nu = new Date(), dag = `${nu.getFullYear()}-${String(nu.getMonth() + 1).padStart(2, "0")}-${String(nu.getDate()).padStart(2, "0")}`;
  for (const [tekst, minuten] of [["Bouwen", 60], ["Weg ermee", 30]] as const) await request.post("/api/uren", { headers: auth, data: { klant: k.id, dag, minuten, tekst } });
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
  // Klaar kan nog van de ronde van vóór het inschakelen van Werk zijn: wacht dus op wat Werk zelf nodig heeft.
  await klaargezet(page); for (const wat of [/\/api\/uren\/klok/, /\/api\/uren\/voorstellen/]) await expect.poll(() => staatEr(page, wat), { timeout: 30_000 }).toBe(true);
  await storing(page, "fout"); await naar(page, "werk"); const dlg = page.locator("#werkDlg"), rijen = page.locator(".werk-uren [data-uur]");
  // Stopwatch: hier gestart en gestopt.
  await page.locator('[data-doe="start"]').click(); await dlg.locator("[name=klant]").selectOption(k.id); await dlg.locator("[name=tekst]").fill("Onderweg"); await dlg.locator("button.primary").click();
  await expect(page.locator(".werk-klok.loopt")).toContainText("Jansen"); await page.locator('[data-doe="stop"]').click(); await expect(page.locator("#melding")).toContainText("0:05 uur opgeschreven bij Jansen");
  await page.locator('[data-deel="uren"]').click(); await expect(rijen).toHaveCount(3); await expect(page.locator(".werk-uren .taak-kop")).toContainText("1:35");
  await rijen.filter({ hasText: "Bouwen" }).click(); await dlg.locator("[name=duur]").fill("2"); await dlg.locator("button.primary").click(); await expect(page.locator(".werk-uren .taak-kop")).toContainText("2:35");
  await rijen.filter({ hasText: "Weg ermee" }).click(); await dlg.getByRole("button", { name: "Verwijderen" }).click(); await expect(rijen).toHaveCount(2);
  await page.locator("#werkNieuw").click(); await dlg.locator("[name=duur]").fill("0:45"); await dlg.locator("[name=klant]").selectOption(k.id); await dlg.locator("[name=tekst]").fill("Bellen"); await dlg.locator("button.primary").click(); await expect(rijen).toHaveCount(3);
  await weer(page); await bijgewerkt(page);
  const uren = await haal(request, "/api/uren"); expect(uren.items.map((u: any) => [u.tekst, u.minuten, u.klant === k.id, u.declarabel, u.tarief]).sort()).toEqual([["Bellen", 45, true, true, 8000], ["Bouwen", 120, true, true, 8000], ["Onderweg", 5, true, true, 8000]]);
  expect((await haal(request, "/api/uren/klok")).loopt).toBeNull();
});

test("de stopwatch liep al, en is ergens anders ook gestopt", async ({ page, request }) => {
  await request.put("/api/gebruik", { headers: auth, data: { soort: "zelfstandige" } }); await request.post("/api/uren/klok", { headers: auth, data: { tekst: "Schilderen" } });
  const stop = () => page.evaluate(async () => { const r = await fetch("/api/uren/klok/stop", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); return [r.status, (await r.json()).uren?.tekst, (await (await fetch("/api/uren/klok")).json()).loopt]; });
  await page.evaluate(async () => { await fetch("/api/uren/klok"); await new Promise((r) => setTimeout(r, 300)); }); await storing(page, "fout"); await page.evaluate(() => fetch("/api/uren/klok"));
  expect(await stop()).toEqual([202, "Schilderen", null]); await page.request.post("/__test/binnen", { data: { method: "POST", url: "/api/uren/klok/stop", payload: {}, auth } }); await weer(page);
  await expect(page.locator("#offlineWacht")).toContainText("Kijk of deze uren er al staan", { timeout: 20_000 }); expect((await haal(request, "/api/uren")).items).toHaveLength(1);
});
