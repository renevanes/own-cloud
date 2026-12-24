import { test, expect } from "@playwright/test";
import { base32Decode, totpCode } from "../../src/security/totp.js";
let owner: string;
test.beforeEach(async ({ request, page }) => {
  await page.addInitScript(() => {
    (window as any).nativeCalls = [];
    (window as any).EigenPhone = { info: () => "null", set: (...args: any[]) => (window as any).nativeCalls.push(args) };
  });
  const reset = await request.post("/__test/reset"); owner = (await reset.json()).token;
  expect(reset.ok()).toBeTruthy();
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("adversarial headers and mail bodies cannot execute in the application or Android bridge context", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#messages li").first().click(); await expect(page.locator("#reader h2")).toHaveText("Header safety");
  await expect(page.locator("#reader .meta")).toContainText("<img src=x onerror=window.headerXss=1>");
  await expect(page.locator("#reader .meta img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).nativeCalls)).toEqual([]);
  expect(await page.evaluate(() => ({ header: (window as any).headerXss, body: (window as any).bodyXss }))).toEqual({ header: undefined, body: undefined });
  const csp = (await page.request.get("/")).headers()["content-security-policy"]; expect(csp).toContain("script-src 'self'");
  await page.locator("#compose").click(); await page.locator("#composeForm input[name=subject]").fill("A saved draft"); await page.locator("#composeForm textarea").fill("Persistent text"); await page.locator("#saveDraft").click();
  await expect(page.locator("#composeError")).toHaveText("Concept bewaard."); await page.locator("#composeForm button[value=cancel]").click();
  await page.getByRole("button", { name: "Concepten", exact: true }).click(); await expect(page.locator("#mailToolsDialog")).toContainText("A saved draft");
  expect(errors).toEqual([]);
});

test("customer MFA enrollment exposes recovery codes once and login requests a second factor", async ({ page, request }) => {
  await page.goto("/#instellingen/beveiliging"); await expect(page.locator("#mfaForm")).toBeVisible();
  await page.locator("#mfaForm input[name=password]").fill("browser-test-password"); await page.locator("#mfaForm button").click();
  const secret = await page.locator("#mfaPending code").textContent(); await page.locator("#mfaConfirm input").fill(totpCode(base32Decode(secret!))); await page.locator("#mfaConfirm button").click();
  await expect(page.locator("#recoveryCodes")).toBeVisible(); const codes = (await page.locator("#recoveryCodes pre").textContent())!.split("\n"); expect(codes).toHaveLength(10);
  await page.locator("#logout").click(); await expect(page.locator("#login")).toBeVisible(); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await expect(page.locator("#loginFactor")).toBeVisible(); await page.locator("#loginCode").fill(codes[0]); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const reused = await request.post("/api/login", { data: { password: "browser-test-password", code: codes[0] } }); expect(reused.status()).toBe(401);
});

test("selected offline contacts remain readable; edits queue, conflicts preserve server data, and logout clears the cache", async ({ page, context, request }) => {
  await page.goto("/#instellingen/offline"); await expect(page.locator("#offlineForm")).toBeVisible(); await page.locator("#offlineForm input[name=contacts]").check(); await page.locator("#offlineForm input[name=queue]").check(); await page.locator("#offlineForm button.primary").click();
  await expect(page.locator("#offlineMessage")).toContainText("Ingeschakeld");
  await page.locator('[data-tab="contacten"]').click(); await page.locator("#contactForm input[name=name]").fill("Original contact"); await page.locator("#contactForm input[name=email]").fill("friend@outside.test"); await page.locator("#contactForm button.primary").click(); await expect(page.locator("#contactList")).toContainText("Original contact");
  await page.waitForFunction(async () => (await caches.keys()).some((key) => key.startsWith("eigen-private-")));
  await context.setOffline(true); await page.reload(); await expect(page.locator("#app")).toBeVisible(); await page.locator('[data-tab="contacten"]').click(); await expect(page.locator("#contactList")).toContainText("Original contact");
  await page.locator("#contactList [data-edit]").first().click(); await page.locator("#contactForm input[name=name]").fill("Offline edit"); await page.locator("#contactForm button.primary").click(); await expect(page.locator("#contactMessage")).toContainText("wachtrij");
  const contacts = await (await request.get("/api/contacts", { headers: { authorization: `Bearer ${owner}` } })).json();
  await request.put(`/api/contacts/${contacts[0].id}`, { headers: { authorization: `Bearer ${owner}` }, data: { name: "Other device", revision: contacts[0].revision } });
  await context.setOffline(false); await page.goto("/#instellingen/offline"); await expect(page.locator("#syncOffline")).toBeVisible(); await page.locator("#syncOffline").click();
  await expect(page.locator('[data-sec="offline"] .feature-list')).toContainText("Contact is gewijzigd");
  const current = await (await request.get("/api/contacts", { headers: { authorization: `Bearer ${owner}` } })).json(); expect(current[0].name).toBe("Other device");
  await page.locator("#logout").click(); await expect(page.locator("#login")).toBeVisible();
  expect(await page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("eigen-private-")))).toEqual([]);
});

test("a passkey replaces the password: add it under Beveiliging, then log in with only the passkey", async ({ page }) => {
  // WebAuthn wants a domain name: use localhost instead of 127.0.0.1, with a virtual fingerprint reader.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  await page.goto("http://localhost:4137/"); await expect(page.locator("#passkeyLogin")).toBeVisible();
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("http://localhost:4137/#instellingen/beveiliging"); await expect(page.locator("#passkeyForm")).toBeVisible();
  await page.locator("#passkeyForm input[name=label]").fill("Testtelefoon"); await page.locator("#passkeyForm input[name=password]").fill("browser-test-password"); await page.locator("#passkeyForm button").click();
  await expect(page.locator("[data-passkey]")).toHaveCount(1); await expect(page.locator("[data-passkey]").locator("xpath=..")).toContainText("Testtelefoon");
  await page.locator("#logout").click(); await expect(page.locator("#login")).toBeVisible();
  await page.locator("#passkeyLogin").click(); await expect(page.locator("#app")).toBeVisible();
});

test("face recognition: switch it on under Personen, name a group, and find the photos by name", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/faces")).ok()).toBeTruthy();
  await page.locator(".tabs [data-tab=fotos]").click(); await page.locator("#facesButton").click();
  await expect(page.locator("#facesDialog")).toContainText("helemaal op je eigen cloud");
  await page.locator("#facesDialog [data-enable]").click();
  await expect(page.locator("#facesDialog [data-disable]")).toBeAttached();
  expect((await (await request.post("/__test/drain-faces")).json()).done).toBe(3);
  await page.locator("#facesDialog [data-close]").click(); await page.locator("#facesButton").click();
  await expect(page.locator("#facesDialog")).toContainText("Alle 3 foto's zijn bekeken");
  await page.locator("#facesDialog .face-name input").fill("Anna"); await page.locator("#facesDialog .face-name button").click();
  await expect(page.locator("#facesDialog [data-person]")).toHaveText("Anna");
  await page.locator("#facesDialog [data-person]").click();
  await expect(page.locator("#photoPersonFilter")).toBeVisible();
  await expect(page.locator("#photoGrid .ph")).toHaveCount(3);
  await page.locator("#photoGrid .ph").first().click();
  await expect(page.locator("#photoAnnotations .photo-faces")).toContainText("Anna");
  expect(errors).toEqual([]);
});

test.describe("zonder offline werker, zodat de test antwoorden kan aanpassen", () => {
  test.use({ serviceWorkers: "block" });
  test("face recognition on a phone: short screen, pages, and a half typed name survives while photos are being looked at", async ({ page, request }) => {
    const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 390, height: 780 });
    await request.post("/__test/faces");
    await page.locator(".tabs [data-tab=fotos]").click(); await page.locator("#facesButton").click();
    const dlg = page.locator("#facesDialog");
    await dlg.locator("[data-enable]").click(); await expect(dlg.locator("#faceProgress")).toBeVisible();
    await request.post("/__test/drain-faces"); await request.post("/__test/many-faces");
    // Het scherm denkt dat er nog foto's bekeken worden. Niet echt laten doen: de server vervangt dan de nepgezichten van die foto.
    await page.route("**/api/faces", async (route) => {
      const response = await route.fetch(); await route.fulfill({ response, json: { ...await response.json(), progress: { done: 2, total: 3 } } });
    });
    await dlg.locator("[data-close]").click(); await page.locator("#facesButton").click();
    await expect(dlg.locator(".face-name")).toHaveCount(4);
    await expect(dlg.locator(".face-pager")).toContainText("1 van 3");
    expect(await dlg.evaluate((d) => d.scrollHeight / innerHeight)).toBeLessThanOrEqual(1.3);
    // Bijwerken zonder nieuws laat de knoppen staan.
    await dlg.locator(".face-pager").evaluate((e) => { (e as HTMLElement).dataset.zelfde = "ja"; });
    await page.waitForResponse((r) => r.url().endsWith("/api/faces"), { timeout: 8000 });
    await expect(dlg.locator('.face-pager[data-zelfde="ja"]')).toHaveCount(1);
    await dlg.locator(".face-pager button", { hasText: "Volgende" }).click();
    await expect(dlg.locator(".face-pager")).toContainText("2 van 3");
    await dlg.locator(".face-name input").first().fill("An");
    await page.locator("#facesDialog h2").click(); // het veld is niet meer actief, de tekst staat er nog
    await page.waitForResponse((r) => r.url().endsWith("/api/faces"), { timeout: 8000 });
    await expect(dlg.locator(".face-name input").first()).toHaveValue("An");
    await dlg.locator("[data-check]").first().click();
    await expect(dlg.locator("h2")).toHaveText("Gezichten in deze groep");
    await dlg.locator("[data-remove]").first().click(); await expect(dlg.locator("[data-remove]")).toHaveCount(1);
    await dlg.locator("[data-back]").click(); await expect(dlg.locator("h2")).toHaveText("Personen");
    await dlg.locator("summary", { hasText: "Uitzetten" }).click(); await expect(dlg.locator("[data-disable]")).toBeVisible();
    await expect(dlg.locator(".face-name").first()).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test("Meer: one grouped list on a phone, every part opens with a way back, and the tabs sit at the bottom", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#mail"); await expect(page.locator("#app")).toBeVisible();
  const bar = await page.locator(".topbar").boundingBox(); expect(bar!.y).toBeGreaterThan(700);
  await expect(page.locator('[data-tab="contacten"]')).toBeHidden();
  await page.locator('[data-tab="instellingen"]').click();
  await expect(page.locator("#meerList")).toContainText("Je cloud");
  await expect(page.locator("#settingsNav")).toBeHidden();
  // Ook de lijst zelf is kort: één groep open.
  await expect(page.locator('#meerList a[href="#instellingen/beveiliging"]')).toBeHidden();
  await page.locator("#meerList summary", { hasText: "Instellingen" }).click();
  await page.locator('#meerList a[href="#instellingen/beveiliging"]').click();
  // Op de telefoon is elk onderdeel een uitklapblok; er staat er hooguit één open.
  await expect(page.locator("#mfaForm")).toBeHidden();
  await page.locator("details.fold summary", { hasText: "Tweede inlogstap" }).click();
  await expect(page.locator("#mfaForm")).toBeVisible();
  await page.locator("details.fold summary", { hasText: "Passkeys" }).click();
  await expect(page.locator("#mfaForm")).toBeHidden();
  await page.locator("details.fold summary", { hasText: "Tweede inlogstap" }).click();
  await page.locator("#secBack").click();
  await expect(page.locator("#meerList")).toBeVisible();
  await page.locator("#meerList summary", { hasText: "Je cloud" }).click();
  await expect(page.locator('#meerList a[href$="start.html#keuzes"]')).toBeVisible();
  await page.locator('#meerList a[href="#contacten"]').click();
  await expect(page.locator("#contactForm")).toBeHidden();
  await page.locator("#tab-contacten button", { hasText: "Nieuw" }).click();
  await expect(page.locator("#contactForm")).toBeVisible();
  expect(errors).toEqual([]);
});

test("no long pages on a phone: every screen fits in about one and a quarter phone screens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const lang: string[] = [];
  for (const hash of ["vandaag", "zoeken", "assistent", "nodes", "bestanden", "taken", "notities", "notities/nieuw", "contacten", "instellingen/meer", "instellingen/gezondheid", "instellingen/bewaking", "instellingen/account", "instellingen/beveiliging", "instellingen/mail", "instellingen/gebruikers", "instellingen/delen", "instellingen/opslag", "instellingen/offline", "instellingen/gegevens", "instellingen/mailgemak", "instellingen/mailkopie", "instellingen/mailstart", "instellingen/gmail", "instellingen/assistent", "meldingen", "instellingen/meldingen", "instellingen/indeling"]) {
    await page.goto(`/#${hash}`); await page.waitForTimeout(400);
    const schermen = await page.evaluate(() => document.documentElement.scrollHeight / innerHeight);
    if (schermen > 1.3) lang.push(`${hash}: ${schermen.toFixed(2)}`);
  }
  expect(lang).toEqual([]);
});

test("in the app: the phone remembers the login, logs in again by itself and keeps a changed password", async ({ page }) => {
  await page.addInitScript(() => {
    // Bewaard in sessionStorage: uitloggen herlaadt de pagina.
    const push = (c: any[]) => { const all = JSON.parse(sessionStorage.phoneCalls ?? "[]"); all.push(c); sessionStorage.phoneCalls = JSON.stringify(all); };
    (window as any).EigenPhone = { info: () => "null", set: () => {}, signIn: () => { push(["signIn"]); return false; },
      loggedIn: (...a: any[]) => push(["loggedIn", ...a]), passwordChanged: (...a: any[]) => push(["passwordChanged", ...a]), loggedOut: () => push(["loggedOut"]) };
  });
  const calls = () => page.evaluate(() => JSON.parse(sessionStorage.phoneCalls ?? "[]"));
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
  await page.locator("#logout").click(); await expect(page.locator("#login")).toBeVisible();
  await expect.poll(async () => (await calls()).map((c: any[]) => c[0]).slice(0, 2)).toEqual(["loggedOut", "signIn"]);
  // De andere keuzes (nieuwe cloud, andere cloud, aanbieder) blijven bereikbaar, ook zonder in te loggen.
  await expect(page.locator("#loginKeuzes a")).toHaveAttribute("href", /start\.html#keuzes$/); await expect(page.locator("#loginKeuzes")).toBeVisible();
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await expect.poll(async () => (await calls()).at(-1)).toEqual(["loggedIn", "", "browser-test-password", true]);
  await page.goto("/#instellingen/account"); await expect(page.locator("#pwForm")).toBeVisible();
  await page.locator("#pwForm input[name=current]").fill("browser-test-password"); await page.locator("#pwForm input[name=next]").fill("verse-lakens-op-zondag");
  await page.locator("#pwForm button.primary").click(); await expect(page.locator("#pwMsg")).toHaveText("Wachtwoord gewijzigd.");
  expect((await calls()).at(-1)).toEqual(["passwordChanged", "verse-lakens-op-zondag", true]);
});

test("the error log shows what the phone sent, groups repeats, and reports screen errors through the app", async ({ page, request }) => {
  const auth = { authorization: `Bearer ${owner}` };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (window as any).gemeld = []; const vlaggen: Record<string, boolean> = { fouten: true };
    (window as any).EigenPhone = { info: () => JSON.stringify({ backup: {}, fouten: { on: vlaggen.fouten, wacht: 1 } }), set: (k: string, on: boolean) => { vlaggen[k] = on; (window as any).gezet = [k, on]; }, fout: (t: string) => (window as any).gemeld.push(t) };
  });
  const crash = (at: number, regel: number) => ({ soort: "CRASH", at, versie: "1.45", tekst: `Draad: main\njava.lang.NullPointerException: <img src=x>\n\tat nl.eigencloud.app.MainActivity.open(MainActivity.java:${regel})` });
  const now = Date.now();
  expect((await request.post("/api/fouten", { headers: auth, data: { toestel: "Fairphone 5", android: "14", fouten: [crash(now - 9000, 1), crash(now - 1000, 2)] } })).ok()).toBeTruthy();
  await page.goto("/#instellingen/meer"); await page.reload();
  const row = page.locator('#meerList a[href="#instellingen/fouten"]'); await expect(row).toContainText("2 nieuw"); await row.click();
  const item = page.locator("#foutenLijst details"); await expect(item).toHaveCount(1); await expect(item).toContainText("2 keer");
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(900);
  await item.locator("summary").click(); await expect(item.locator(".fout-titel")).toHaveText("NullPointerException: <img src=x>"); await expect(item.locator("img")).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator("#foutenAan").uncheck(); expect(await page.evaluate(() => (window as any).gezet)).toEqual(["fouten", false]);
  await item.locator("[data-weg]").click(); await expect(page.locator('[data-sec="fouten"].settings-sec')).toContainText("Er ging nog niets mis");
  // Een fout in de code gaat één keer naar de app; een gewone melding of geen verbinding niet.
  await page.evaluate(() => { for (let i = 0; i < 2; i++) setTimeout(() => { (undefined as any).x; }); void Promise.reject(new Error("Je cloud is niet bereikbaar")); void Promise.reject(new TypeError("Failed to fetch")); });
  await expect.poll(() => page.evaluate(() => (window as any).gemeld.length)).toBeGreaterThan(0);
  const gemeld = await page.evaluate(() => (window as any).gemeld); expect(gemeld.every((t: string) => t.startsWith("TypeError: Cannot read") && t.includes("Scherm: #instellingen/fouten"))).toBeTruthy();
});

test("logging out works when the offline worker is active but never took over this page", async ({ page }) => {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.addInitScript(() => Object.defineProperty(ServiceWorkerContainer.prototype, "controller", { get: () => null }));
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
  await page.locator("#logout").click(); await expect(page.locator("#login")).toBeVisible();
});

test("linking the app: a QR code on the computer, a button on an Android phone, and never a secret in the link", async ({ page, browser }) => {
  await page.goto("/#instellingen/telefoon");
  // De app zelf (window.EigenPhone) heeft deze knoppen niet nodig; bekijk het dus als gewone browser.
  const open = async (userAgent?: string) => {
    const context = await browser.newContext({ baseURL: "http://127.0.0.1:4137", ...(userAgent ? { userAgent, viewport: { width: 390, height: 780 } } : {}) });
    return { context, tab: await context.newPage() };
  };
  const login = async (tab: typeof page) => { await tab.locator("#password").fill("browser-test-password"); await tab.locator("#loginForm button.primary").click(); };

  const pc = await open();
  await pc.tab.goto("/?koppelen"); await expect(pc.tab.locator("#login")).toBeVisible();
  await expect(pc.tab.locator("#loginApp")).toBeHidden();
  await login(pc.tab); await expect(pc.tab.locator("#app")).toBeVisible();
  await pc.tab.goto("/#instellingen/telefoon");
  await expect(pc.tab.locator("#appQr svg")).toBeVisible();
  await pc.context.close();

  const tel = await open("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36");
  await tel.tab.goto("/"); await expect(tel.tab.locator("#login")).toBeVisible();
  await expect(tel.tab.locator("#loginApp")).toBeHidden();
  await tel.tab.goto("/?koppelen");
  await expect(tel.tab.locator("#loginApp a")).toBeVisible();
  expect(await tel.tab.locator("#loginApp a").getAttribute("href")).toBe("eigencloud://verbinden?cloud=http%3A%2F%2F127.0.0.1%3A4137");
  await login(tel.tab);
  await expect(tel.tab.locator("#appHere a")).toBeVisible();
  await expect(tel.tab.locator("#appQr")).toBeHidden();
  await tel.context.close();
});

test("een nieuwe afspraak laat op de avond komt op de gekozen dag", async ({ page }) => {
  const laat = new Date(); laat.setHours(23, 30, 0, 0);
  await page.clock.setFixedTime(laat); await page.reload();
  await page.locator('[data-tab="agenda"]').click(); await page.locator("#newEvent").click();
  await page.locator("#eventForm input[name=title]").fill("Late afspraak"); await page.keyboard.press("Enter");
  await expect(page.locator("#eventDlg")).toBeHidden(); await expect(page.locator("#dayList .item")).toContainText("Late afspraak");
  await page.locator("#dayList .item").click(); await page.locator("#deleteEvent").click(); await expect(page.locator("#dayList .item")).toHaveCount(0);
});

test("Afspraak maken werkt ook als je tikt voordat de agenda's binnen zijn", async ({ page }) => {
  let door = () => {}; const wacht = new Promise<void>((r) => (door = r));
  await page.route("**/api/calendars", async (route) => { await wacht; await route.continue(); });
  await page.locator('[data-tab="agenda"]').click(); await page.locator("#newEvent").click(); door();
  await expect(page.locator("#eventForm input[name=title]")).toBeVisible(); await expect(page.locator("#calSelect option")).not.toHaveCount(0);
});

test("Enter slaat een afspraak op en verwijdert hem niet; Enter in een nieuw bericht sluit het venster niet", async ({ page }) => {
  await page.locator('[data-tab="agenda"]').click(); await page.locator("#newEvent").click();
  await page.locator("#eventForm input[name=title]").fill("Tandarts"); await page.keyboard.press("Enter");
  await expect(page.locator("#eventDlg")).toBeHidden(); await expect(page.locator("#dayList .item")).toContainText("Tandarts");
  await page.locator("#dayList .item").click(); await page.locator("#eventForm input[name=title]").fill("Tandarts verzet"); await page.keyboard.press("Enter");
  await expect(page.locator("#eventDlg")).toBeHidden(); await expect(page.locator("#dayList .item")).toContainText("Tandarts verzet");
  await page.locator("#dayList .item").click(); await page.locator("#deleteEvent").click(); await expect(page.locator("#dayList .item")).toHaveCount(0);

  await page.locator('[data-tab="mail"]').click(); await page.locator("#compose").click();
  await page.locator("#composeForm input[name=subject]").fill("Snel gesloten"); await page.keyboard.press("Enter");
  await expect(page.locator("#composeForm textarea")).toBeFocused();
  await page.keyboard.type("Laatste zin"); await page.locator("#composeForm button[value=cancel]").click(); await expect(page.locator("#composeDlg")).toBeHidden();
  await expect(page.locator("#mailToolStatus")).toContainText("Concepten"); await page.locator('[data-kind="drafts"]').click();
  await page.locator("#mailToolsDialog [data-open]").click(); await expect(page.locator("#composeForm textarea")).toHaveValue("Laatste zin");
});

test("mail aan jezelf komt in de inbox en gaat uit de lijst van Postvak uit", async ({ page }) => {
  await page.locator("#compose").click(); await page.locator("#composeForm input[name=to]").fill("owner@browser.test"); await page.locator("#composeForm input[name=subject]").fill("Aan mezelf");
  await page.locator("#sendBtn").click(); await expect(page.locator("#composeDlg")).toBeHidden(); await expect(page.locator("#messages")).toContainText("Aan mezelf", { timeout: 15_000 });
  await page.locator('[data-kind="outbox"]').click(); await page.locator("#mailToolsDialog [data-cancel]").click(); await expect(page.locator("#mailToolBody")).toContainText("Geen uitgaande berichten.");
});

test("mail naar buiten staat uit tot de eigenaar het met zijn wachtwoord aanzet", async ({ page }) => {
  await page.goto("/#instellingen/mail"); await expect(page.locator("#mailOutState")).toContainText("Uit.");
  await page.locator("#mailOutBtn").click(); await expect(page.locator("#mailOutMsg")).toContainText("Controleer je wachtwoord");
  await page.locator("#mailOutPassword").fill("browser-test-password"); await page.locator("#mailOutBtn").click();
  await expect(page.locator("#mailOutState")).toContainText("Aan."); await expect(page.locator("#mailOutAsk")).toBeHidden();
  await page.locator("#mailOutBtn").click(); await expect(page.locator("#mailOutState")).toContainText("Uit.");
});

test("the cloud version is visible on login and on every screen; after an update one tap refreshes the page", async ({ page }) => {
  const versie = (await (await page.request.get("/api/login/info")).json()).version; expect(versie).toMatch(/^\d+\.\d+/);
  for (const size of [{ width: 390, height: 780 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    for (const hash of ["mail", "agenda", "fotos", "contacten", "instellingen", "instellingen/beveiliging"]) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await expect(page.locator(".versie:visible")).toHaveCount(1); await expect(page.locator(".versie:visible")).toContainText(versie);
    }
  }
  await page.evaluate(() => { const echt = window.fetch; window.fetch = (u, o) => (u === "/api/login/info" ? Promise.resolve(Response.json({ version: "99.1" })) : echt(u, o)); });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".versie:visible")).toContainText("99.1"); await expect(page.locator(".versie:visible")).toContainText("Vernieuwen");
  await Promise.all([page.waitForEvent("load"), page.locator(".versie:visible").click()]);
  await expect(page.locator(".versie:visible")).toHaveText(`Cloudversie ${versie}`);
  await page.locator("#logout").click(); await expect(page.locator(".versie-login")).toContainText(versie);
});

test("in de app staan de versie van de app en die van de cloud naast elkaar, ook bij het inloggen", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).EigenPhone = { set: () => {}, info: () => JSON.stringify({ backup: {}, calendar: {}, contacts: {}, notify: {}, version: "1.40", updates: { on: true, status: { available: (window as any).klaar ?? null } } }) };
  });
  const foto = async (naam: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${naam}.png` }); };
  await page.setViewportSize({ width: 360, height: 740 }); await page.goto("/#mail"); await page.reload();
  const cloud = (await (await page.request.get("/api/login/info")).json()).version, balk = page.locator(".versie:visible");
  await expect(balk).toHaveText(["App 1.40", `Cloud ${cloud}`]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await foto("mail");
  await page.evaluate(() => { (window as any).klaar = "1.41"; document.dispatchEvent(new Event("visibilitychange")); });
  await expect(balk.first()).toHaveClass(/nieuw/);
  await balk.first().click();
  await expect(page.locator("#phoneApp")).toContainText("Versie van de app: 1.40"); await expect(page.locator("#phoneApp")).toContainText(`Versie van je cloud: ${cloud}`);
  await expect(page.getByText("Versie 1.41 van de app is beschikbaar")).toBeVisible();
  await foto("app");
  await page.setViewportSize({ width: 1100, height: 800 }); await expect(balk).toHaveCount(2); await foto("breed");
  await expect(page.locator("#logout")).toBeInViewport({ ratio: 1 });
  await page.locator("#logout").click(); await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator(".versie-login")).toHaveText(/App 1\.40\s+Cloud \d/); await foto("login");
});

test("een uitnodiging beantwoorden vanuit de mail zet de afspraak in je agenda, op een smalle telefoon past alles", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 360, height: 740 });
  expect((await request.post("/__test/invite")).ok()).toBeTruthy();
  await page.reload(); await page.locator("#messages li", { hasText: "Uitnodiging" }).click();
  const card = page.locator(".uitnodiging"); await expect(card).toContainText("Overleg <img src=x"); await expect(card).toContainText("Kantoor Utrecht"); await expect(card.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => { const a = document.querySelector("#reader .actions")!; return [document.documentElement.scrollWidth - innerWidth, a.scrollWidth - a.clientWidth, (window as any).inviteXss]; })).toEqual([0, 0, undefined]);
  await card.getByRole("button", { name: "Ja" }).click();
  await expect(card).toContainText("Staat in je agenda. De organisator hoort niets, want mail naar buiten staat uit.");
  await expect(card.getByRole("button", { name: "Ja" })).toHaveAttribute("aria-pressed", "true");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/uitnodiging.png` });
  await page.locator('#reader [data-act="back"]').click(); await page.locator('[data-tab="agenda"]').click(); await expect(page.locator("#calGrid .ev")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("mail op de telefoon: links een smalle balk met icoontjes, te verbergen, en een tik op de open ruimte klapt het menu in zonder een mail te openen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const strook = page.locator("#mapStrook"), menu = page.locator("#tab-mail .side"), bericht = page.locator("#messages li", { hasText: "Header safety" });
  await expect(strook.getByRole("button", { name: "Inbox" })).toHaveAttribute("aria-current", "true");
  // De balk staat links van de berichten.
  expect((await strook.boundingBox())!.x + (await strook.boundingBox())!.width).toBeLessThanOrEqual((await page.locator(".list-pane").boundingBox())!.x);
  // Verborgen, dat blijft zo na opnieuw openen; een tik op het menu haalt de smalle balk terug.
  const knop = page.locator("#mailSearch").getByRole("button", { name: "Mappen" });
  await page.getByRole("button", { name: "Menu verbergen" }).click(); await expect(strook).toBeHidden(); await expect(bericht).toBeVisible();
  await page.reload(); await expect(bericht).toBeVisible(); await expect(strook).toBeHidden();
  await knop.click(); await expect(strook).toBeVisible(); await expect(menu).toBeHidden();
  const open = async () => { await page.locator("#mailSearch").getByRole("button", { name: "Mappen" }).click(); await expect(menu).toBeVisible(); };
  const vak = (await bericht.boundingBox())!;
  await open(); await page.mouse.click(345, vak.y + vak.height / 2); await expect(menu).toBeHidden(); await expect(page.locator("#reader h2")).toHaveCount(0);
  await open(); await page.mouse.click(100, 725); await expect(menu).toBeHidden(); await expect(page.locator("#tab-mail")).toBeVisible();
  await open(); await page.keyboard.press("Escape"); await expect(menu).toBeHidden();
  // Als spam melden en terughalen: ook die knoppen hebben een icoontje.
  await bericht.click(); await page.locator('#reader [data-act="spam"]').click(); await expect(bericht).toHaveCount(0);
  await strook.getByRole("button", { name: "Spam" }).click(); await expect(strook.getByRole("button", { name: "Spam" })).toHaveAttribute("aria-current", "true"); await bericht.click();
  await expect(page.locator("#reader .actions button:not(:has(svg))")).toHaveCount(0);
  await page.getByRole("button", { name: "Geen spam" }).click(); await strook.getByRole("button", { name: "Inbox" }).click(); await expect(bericht).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1200, height: 800 }); await expect(strook).toBeHidden(); await expect(menu).toBeVisible();
});

test("een mail later terugzien: hij gaat uit de inbox, staat onder Later en kan meteen terug", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator("#messages li").first().click(); await page.locator('[data-act="later"]').click();
  await expect(page.locator("#snoozeDlg")).toContainText("Morgen");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/later.png` });
  await page.locator("#snoozeDlg button.primary").click(); await expect(page.locator("#snoozeDlg .error")).toContainText("Kies hierboven");
  await page.locator("#snoozeDlg button", { hasText: "Morgen" }).click();
  await expect(page.locator("#messages")).toContainText("Geen berichten");
  await page.getByRole("button", { name: "Mappen" }).click(); await page.locator('#folders [data-folder="snoozed"]').click();
  await page.locator("#messages li", { hasText: "Header safety" }).click(); await expect(page.locator("#reader .note")).toContainText("Komt terug");
  await page.locator('[data-act="nu"]').click();
  await page.getByRole("button", { name: "Mappen" }).click(); await page.locator('#folders [data-folder="inbox"]').click();
  await expect(page.locator("#messages")).toContainText("Header safety");
});

test("handtekening onder een nieuw bericht en een antwoord, en een afwezigheidsbericht dat vanzelf stopt", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#instellingen/mailgemak");
  await page.locator("#signatureForm textarea").fill("Groeten,\nRene"); await page.locator("#signatureForm button").click();
  await expect(page.locator('[data-sec="mailgemak"] [role=status]')).toHaveText("Handtekening opgeslagen.");
  await page.locator('[data-sec="mailgemak"] summary', { hasText: "Afwezigheidsbericht" }).click();
  await page.locator("#awayForm input[name=until]").fill("2099-01-01"); await page.locator("#awayForm button.primary").click();
  await expect(page.locator("#awayForm .error")).toContainText("hooguit een jaar");
  const until = await page.evaluate(() => { const d = new Date(Date.now() + 3 * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  await page.locator("#awayForm input[name=until]").fill(until);
  await expect(page.locator("#awayForm textarea")).toHaveValue(new RegExp(`tot en met .*${Number(until.slice(8))} .* niet`));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/afwezig.png` });
  expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)).toBeLessThanOrEqual(1.3);
  await page.locator("#awayForm button.primary").click(); await expect(page.locator("#awayOff")).toBeVisible();
  await page.locator('[data-tab="mail"]').click(); await expect(page.locator("#awayBanner")).toContainText("Je afwezigheidsbericht staat aan");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/banner.png` });
  await page.locator("#composeFab").click(); await expect(page.locator("#composeForm textarea")).toHaveValue("\n\n-- \nGroeten,\nRene");
  await page.locator("#composeForm button[value=cancel]").click(); await expect(page.locator("#composeDlg")).toBeHidden();
  await page.locator("#messages li").first().click(); await page.locator('[data-act="reply"]').click();
  await expect(page.locator("#composeForm textarea")).toHaveValue(/^\n\n-- \nGroeten,\nRene\n\nOp .* schreef/);
  expect(await page.evaluate(() => (document.querySelector("#composeForm textarea") as HTMLTextAreaElement).selectionStart)).toBe(0);
});

test("allen beantwoorden, Bcc, adressen aanvullen en doorsturen met bijlagen", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await request.post("/__test/groep");
  await page.reload(); await page.locator("#messages li", { hasText: "Etentje" }).click();
  await expect(page.locator('[data-act="replyAll"]')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/groep.png` });
  expect(await page.evaluate(() => { const a = document.querySelector(".reader .actions")!; return a.scrollWidth - a.clientWidth; })).toBeLessThanOrEqual(0);
  const f = page.locator("#composeForm"), close = async () => { await f.locator("button[value=cancel]").click(); await expect(page.locator("#composeDlg")).toBeHidden(); };
  await page.locator('[data-act="reply"]').click(); await expect(f.locator("[name=to]")).toHaveValue("anna.werk@outside.test"); await expect(f.locator("[name=cc]")).toBeHidden(); await close();
  await page.locator('[data-act="replyAll"]').click();
  await expect(f.locator("[name=to]")).toHaveValue("anna.werk@outside.test, Piet <piet@outside.test>"); await expect(f.locator("[name=cc]")).toHaveValue("Klaas <klaas@outside.test>"); await close();
  await page.locator('[data-act="forward"]').click(); await expect(f.locator("[data-remove]")).toHaveCount(1); await expect(f).toContainText("menu.txt");
  await f.locator("[name=to]").pressSequentially("owner@browser.test, vries");
  await expect(f.locator("#aanvullen-to li")).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/aanvullen.png` });
  await page.keyboard.press("Enter"); await expect(f.locator("[name=to]")).toHaveValue("owner@browser.test, Anna de Vries <anna@outside.test>, ");
  await page.locator("#ccOpen").click(); await expect(f.locator("[name=cc]")).toBeFocused();
  await f.locator("[name=to]").fill(""); await f.locator("[name=to]").fill("owner@browser.test"); await f.locator("[name=bcc]").fill("owner@browser.test");
  await page.locator("#sendBtn").click(); await expect(page.locator("#composeDlg")).toBeHidden();
  await expect(page.locator("#messages")).toContainText("Fwd: Etentje", { timeout: 15_000 }); await page.reload(); await page.locator("#messages li", { hasText: "Fwd: Etentje" }).first().click();
  await expect(page.locator(".atts")).toContainText("menu.txt");
});

test("een mailregel met label maken, labels geven en meerdere berichten tegelijk archiveren met een weg terug", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await request.post("/__test/groep"); await request.post("/__test/mail", { data: { subject: "Tweede" } }); await page.reload();
  const menu = () => page.getByRole("button", { name: "Mappen" }).click();
  await menu(); await page.locator('.side-tools [data-kind="rules"]').click(); await page.locator("[data-new]").click();
  await page.locator("#mailRuleForm [name=from]").fill("anna"); await page.locator("#mailRuleForm [name=attachment]").check();
  await page.locator("#mailRuleForm [name=folder]").selectOption(""); await page.locator("#mailRuleForm [name=label]").fill("Vrienden"); await page.locator("#mailRuleForm [name=existing]").check();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/regel.png` });
  await page.locator("#mailRuleForm button.primary").click();
  await expect(page.locator("#mailToolBody")).toContainText("1 bericht uit je inbox aangepast"); await expect(page.locator("#mailToolBody")).toContainText("Van bevat “anna” en met een bijlage");
  await page.locator("#mailToolsDialog [data-close]").click();
  await expect(page.locator("#labels")).toContainText("Vrienden"); await page.locator('#folders [data-folder="inbox"]').click();
  await page.locator("#messages li", { hasText: "Etentje" }).locator(".from").click(); await expect(page.locator(".chips.labels")).toContainText("Vrienden");
  await page.locator("#reader .lees-kort").click(); await page.locator('[data-act="label"]').click(); await page.locator("#labelDlg [name=name]").fill("Eten"); await page.locator("#labelDlg button.primary").click();
  await expect(page.locator(".chips.labels")).toContainText("Eten"); await page.locator('[data-weg="Vrienden"]').click(); await expect(page.locator(".chips.labels")).not.toContainText("Vrienden");
  await page.locator('[data-act="back"]').click();
  await page.locator("#messages li", { hasText: "Etentje" }).locator(".ava").click(); await page.locator("#messages li", { hasText: "Tweede" }).locator(".from").click();
  await expect(page.locator("#selectieBalk b")).toHaveText("2");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/kiezen.png` });
  await page.locator('[data-doe="archive"]').click(); await expect(page.locator("#messages")).not.toContainText("Tweede"); await expect(page.locator("#selectieBalk")).toBeHidden();
  await page.getByRole("button", { name: /ongedaan/i }).click(); await expect(page.locator("#messages")).toContainText("Tweede"); await expect(page.locator("#messages")).toContainText("Etentje");
});

test("versturen ongedaan maken, en een bericht later versturen en weer aanpassen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const f = page.locator("#composeForm");
  await page.locator("#composeFab").click(); await f.locator("[name=to]").fill("owner@browser.test"); await f.locator("[name=subject]").fill("Te snel"); await f.locator("textarea").fill("Hallo\nwereld");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/versturen.png` });
  await page.locator("#sendBtn").click(); await page.getByRole("button", { name: "Ongedaan maken" }).click();
  await expect(f.locator("[name=subject]")).toHaveValue("Te snel"); await expect(f.locator("textarea")).toHaveValue("Hallo\nwereld"); await expect(f.locator("[name=to]")).toHaveValue("owner@browser.test");
  await page.locator("#sendLater").click(); await page.locator("#snoozeDlg [data-at]").first().click();
  await expect(page.locator("#composeDlg")).toBeHidden(); await expect(page.locator("#melding")).toContainText("Wordt verstuurd op");
  await page.getByRole("button", { name: "Mappen" }).click(); await page.locator('[data-kind="outbox"]').click(); await expect(page.locator("#mailToolBody")).toContainText("Wordt verstuurd op");
  await page.locator("[data-concept]").click(); await expect(page.locator("#composeDlg")).toBeVisible(); await expect(f.locator("[name=subject]")).toHaveValue("Te snel");
  expect((await (await page.request.get("/api/mail/outbox")).json()).length).toBe(0);
});

test("opmaak en vaste antwoorden: vet en links gaan mee, plakken en concepten blijven veilig", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const f = page.locator("#composeForm"), vak = page.locator(".opmaak-vak");
  await page.locator("#composeFab").click(); await f.locator("[name=to]").fill("owner@browser.test"); await f.locator("[name=subject]").fill("Opgemaakt"); await f.locator("textarea").fill("Dag allemaal");
  await page.getByRole("button", { name: "Vaste antwoorden" }).click(); await page.locator("#sjabloonDlg [name=name]").fill("Groet"); await page.locator("#sjabloonDlg button.primary").click(); await expect(page.locator("#sjabloonDlg")).toBeHidden();
  await f.locator("textarea").fill(""); await page.getByRole("button", { name: "Vaste antwoorden" }).click(); await page.locator("#sjabloonDlg [data-use]").click(); await expect(f.locator("textarea")).toHaveValue("Dag allemaal");
  await page.getByRole("button", { name: "Opmaak", exact: true }).click(); await expect(vak).toHaveText("Dag allemaal");
  await vak.press("ControlOrMeta+a"); await page.getByRole("button", { name: "Vet" }).click(); await expect(vak.locator("b")).toHaveText("Dag allemaal");
  if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/opmaak.png` }); }
  await vak.press("End"); await page.keyboard.press("Enter");
  // Plakken geeft gewone tekst, ook als er opmaak op het klembord staat.
  await vak.evaluate((el) => { const d = new DataTransfer(); d.setData("text/html", '<img src=x onerror="window.plakXss=1"><b>fout</b>'); d.setData("text/plain", "<i>geplakt</i>"); el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); });
  await expect(vak).toContainText("<i>geplakt</i>"); await expect(vak.locator("img, i")).toHaveCount(0);
  // Een concept of vast antwoord met vreemde HTML: alleen de toegestane opmaak blijft over.
  expect(await page.evaluate(async () => {
    const { clean } = await import("/features/opmaak.js" as string), d = document.createElement("div");
    d.append(clean('<img src=x onerror="window.plakXss=1"><script>window.plakXss=1</script><a href="javascript:alert(1)" onclick="window.plakXss=1">fout</a> <a href="https://goed.test/" style="color:red">goed</a>'));
    return d.innerHTML;
  })).toBe('fout <a href="https://goed.test/" target="_blank" rel="noopener noreferrer">goed</a>');
  await page.locator("#saveDraft").click(); await expect(page.locator("#composeError")).toHaveText("Concept bewaard.");
  const draft = (await (await page.request.get("/api/mail/drafts")).json())[0].mail;
  expect(draft.text).toMatch(/^Dag allemaal\n<i>geplakt<\/i>\s*$/); expect(draft.html).toContain("<b>Dag allemaal</b>"); expect(draft.html).not.toMatch(/javascript|onerror|style=/);
  await page.locator("#sendBtn").click(); await page.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(vak.locator("b").first()).toHaveText("Dag allemaal");
  expect(await page.evaluate(() => (window as any).plakXss)).toBeUndefined();
});

test("weekweergave met uren, en een gast uitnodigen bij een afspraak", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator('[data-tab="agenda"]').click(); await page.locator("#calMode").click();
  await expect(page.locator("#calWeek .week-kolom")).toHaveCount(7); await expect(page.locator("#calGrid")).toBeHidden();
  await page.locator("#calWeek .week-kolom").nth(2).click({ position: { x: 20, y: 10 * 44 + 5 } });
  const f = page.locator("#eventForm"); await expect(f.locator("[name=start]")).toHaveValue(/T10:00$/);
  await f.locator("[name=title]").fill("Overleg"); await f.locator("[name=guests]").fill("piet@outside.test");
  if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/gast.png` }); }
  await f.locator("button[value=save]").click(); await expect(page.locator("#eventDlg")).toBeHidden();
  await expect(page.locator("#melding")).toContainText("Niet verstuurd naar piet@outside.test, want mail naar buiten staat uit.");
  await expect(page.locator(".week-ev")).toHaveText("Overleg");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/week.png` });
  expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight / innerHeight])).toEqual([0, expect.any(Number)]);
  expect(await page.evaluate(() => { const h = document.querySelector(".cal-head")!; return h.scrollWidth - h.clientWidth; })).toBeLessThanOrEqual(0);
  await page.locator(".week-ev").click(); await expect(page.locator("#guestState")).toHaveText("piet@outside.test: niet uitgenodigd"); await f.locator("button[value=cancel]").click();
  await page.locator("#calNext").click(); await expect(page.locator(".week-ev")).toHaveCount(0); await page.locator("#calPrev").click(); await expect(page.locator(".week-ev")).toHaveCount(1);
  await page.locator("#calMode").click(); await expect(page.locator("#calGrid")).toBeVisible(); await expect(page.locator("#calWeek")).toBeHidden();
});
