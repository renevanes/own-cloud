/** Zoeken zonder verbinding: in alles wat op dit toestel staat, met wat je net wijzigde erbij, en in de instellingen. */
import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
let auth: Record<string, string>, errors: string[];
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const regel = (page: Page, soort: string, tekst: string) => page.locator(`#zoekLijst [data-soort="${soort}"]`, { hasText: tekst });
const zoek = async (page: Page, q: string) => { await naar(page, "zoeken"); await page.locator("#zoekQ").fill(q); };
/** Een pad dat op dit toestel klaarstaat. */
const staatKlaar = (page: Page, pad: string) => expect.poll(() => page.evaluate(async (p) => { for (const n of await caches.keys()) if (n.startsWith("eigen-private-") && (await (await caches.open(n)).keys()).some((k) => new RegExp(p).test(k.url))) return true; return false; }, pad), { timeout: 30_000 }).toBe(true);
async function begin(page: Page, taal = "nl") {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); if (process.env.LOG) page.on("response", (r) => { if (r.status() === 503) console.log("503", r.url()); }); page.on("dialog", (d) => d.accept());
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
  await page.context().addCookies([{ name: "taal", value: taal, url: ADRES }]); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await staatKlaar(page, "/api/photos\\?"); await staatKlaar(page, "/api/photos/\\d+/thumb");
}
test.beforeEach(async ({ request }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const post = async (url: string, data: unknown) => { const r = await request.post(url, { headers: auth, data: data as object }); expect(r.ok(), url).toBeTruthy(); return r.json(); };
  await request.post("/__test/faces");
  await post("/__test/mail", { subject: "Reis plannen", tekst: `${"Beste reiziger. ".repeat(40)} We vertrekken naar Lissabon.` });
  const start = Date.now() + 200 * 864e5; await post("/api/events", { title: "Lissabon dag", start, end: start + 36e5, location: "Portugal" });
  await post("/api/contacts", { name: "Hotel Lissabon <img src=x onerror=window.xss=1>", email: "hotel@lissabon.test", phone: "010-123 45 67" });
  const map = await post("/api/bestanden/map", { naam: "Reizen" }), onder = await post("/api/bestanden/map", { naam: "Portugal", map: map.id });
  await request.post(`/api/bestanden/upload?map=${onder.id}`, { headers: auth, multipart: { file: { name: "lissabon-tickets.txt", mimeType: "text/plain", buffer: Buffer.from("stoel 12A") } } });
  await post("/api/taken", { titel: "Koffer pakken", notitie: "voor Lissabón" }); await post("/api/notities", { titel: "Inpakken", tekst: `${"zonnebrand\n".repeat(60)}reisgids lissabon` });
  for (const p of await (await request.get("/api/photos", { headers: auth })).json()) await request.patch(`/api/photos/${p.id}`, { headers: auth, data: { description: "Lissabon strand" } });
});
test.afterEach(async ({ page }) => { expect(await page.evaluate(() => (window as any).xss)).toBeUndefined(); expect(errors).toEqual([]); });

test("alles wat op je telefoon staat is te vinden en te openen, en met verbinding zoekt hij weer in je cloud", async ({ page, context }) => {
  await begin(page); await context.setOffline(true); await zoek(page, "lissabon");
  for (const kop of ["Contacten", "Mail", "Agenda", "Taken", "Notities", "Bestanden", "Foto's"]) await expect(page.locator("#zoekLijst h3", { hasText: kop })).toBeVisible();
  const zonder = page.getByText("Zonder verbinding zoek je in wat op dit apparaat staat."); await expect(zonder).toBeVisible();
  await expect(regel(page, "mail", "Reis plannen")).toContainText("We vertrekken naar Lissabon"); await expect(regel(page, "notities", "Inpakken")).toContainText("reisgids lissabon"); await expect(regel(page, "bestanden", "lissabon-tickets.txt")).toContainText("in Reizen / Portugal");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect.poll(() => page.locator(".zoek-foto img").first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/zoek-offline.png` });

  // Elk resultaat opent, en met terug sta je weer bij de resultaten.
  const terug = async () => { await page.goBack(); await expect(page.locator("#tab-zoeken")).toBeVisible(); await expect(page.locator("#zoekQ")).toHaveValue("lissabon"); };
  await regel(page, "mail", "Reis plannen").click(); await expect(page.locator("#reader h2")).toHaveText("Reis plannen"); await page.locator("#reader [data-act=back]").click(); await expect(page.locator("#tab-zoeken")).toBeVisible();
  await regel(page, "agenda", "Lissabon dag").click(); await expect(page.locator("#eventForm input[name=title]")).toHaveValue("Lissabon dag"); await page.goBack(); await expect(page.locator("#eventDlg")).toBeHidden(); await terug();
  await regel(page, "contacten", "Hotel Lissabon").click(); await expect(page.locator("#contactForm input[name=email]")).toHaveValue("hotel@lissabon.test"); await terug();
  await regel(page, "taken", "Koffer pakken").click(); await expect(page.locator("#taskDlg [name=titel]")).toHaveValue("Koffer pakken"); await page.locator("#taskDlg [data-close]").first().click(); await expect(page.locator("#taskDlg")).toBeHidden();
  await zoek(page, "lissabon"); await regel(page, "notities", "Inpakken").click(); await expect(page.locator("#noteTitle")).toHaveValue("Inpakken");
  await zoek(page, "lissabon"); await page.locator(".zoek-foto").first().click(); await expect(page.locator("#photoDlg")).toBeVisible(); await page.locator("#pvClose").click(); await expect(page.locator("#tab-zoeken")).toBeVisible();

  // Een los nummer, en een nummer zonder streepjes.
  await zoek(page, "0101234567"); await expect(regel(page, "contacten", "Hotel Lissabon")).toBeVisible();
  await page.locator("#zoekQ").fill("bestaatniet"); await expect(page.locator("#zoekStatus")).toContainText("Niets gevonden");

  // De verbinding komt terug: dezelfde vraag gaat vanzelf naar je cloud.
  await page.locator("#zoekQ").fill("lissabon"); await expect(regel(page, "mail", "Reis plannen")).toBeVisible(); await context.setOffline(false);
  await expect(zonder).toBeHidden({ timeout: 20_000 }); await expect(regel(page, "mail", "Reis plannen")).toBeVisible();
});

test("instellingen vinden zonder verbinding, en wat je net maakte, wijzigde of weggooide", async ({ page, context }) => {
  await begin(page); await context.setOffline(true);
  await zoek(page, "donker"); await expect(page.locator("#zoekLijst h3").first()).toHaveText(/In de app/); await regel(page, "instellingen", "Donker").first().click(); await expect(page.locator("#tab-instellingen")).toBeVisible();
  await zoek(page, "waar zet ik handtekening"); await expect(regel(page, "instellingen", "Handtekening").first()).toBeVisible();

  await naar(page, "taken"); await page.locator("#taskForm input[name=titel]").fill("Paraplu kopen"); await page.locator("#taskForm input[name=titel]").press("Enter"); await expect(page.locator("#taskList")).toContainText("Paraplu kopen");
  await page.locator("#taskList [data-open]", { hasText: "Koffer pakken" }).click(); await page.locator("#taskDlg [name=titel]").fill("Rugzak pakken"); await page.locator("#taskDlg button.primary").click(); await expect(page.locator("#taskList")).toContainText("Rugzak pakken");
  await naar(page, "contacten"); await page.locator("#contactList li", { hasText: "Hotel" }).locator("[data-delete]").click(); await expect(page.locator("#contactList")).not.toContainText("Hotel");
  await zoek(page, "paraplu"); await regel(page, "taken", "Paraplu kopen").click(); await expect(page.locator("#taskDlg [name=titel]")).toHaveValue("Paraplu kopen"); await page.locator("#taskDlg [data-close]").first().click();
  await zoek(page, "pakken"); await expect(regel(page, "taken", "Rugzak pakken")).toBeVisible(); await expect(page.locator("#zoekLijst")).not.toContainText("Koffer");
  await zoek(page, "lissabon"); await expect(regel(page, "mail", "Reis plannen")).toBeVisible(); await expect(page.locator("#zoekLijst")).not.toContainText("Hotel");
});

test("per omgeving, en in het Engels", async ({ page, context, request }) => {
  const stuur = async (pad: string, data: unknown) => (await request.post(pad, { headers: auth, data: data as object })).json(), [prive, werk] = (await stuur("/api/omgevingen/begin", {})).lijst, lijst = await stuur(`/api/omgevingen/${werk.id}/thuis`, { soort: "takenlijst" });
  await stuur("/api/taken", { titel: "Offerte Lissabon", lijst: lijst.id });
  await begin(page, "en"); await staatKlaar(page, "/api/zoeken/wijzer"); await context.setOffline(true);
  const kies = async (naam: string) => { await page.locator("[data-omgeving-knop]:visible").click(); await page.locator("dialog[open]").getByRole("button", { name: naam, exact: true }).click(); };
  await kies(werk.naam); await zoek(page, "lissabon"); await expect(regel(page, "taken", "Offerte Lissabon")).toBeVisible(); await expect(page.locator("#zoekLijst")).not.toContainText("Koffer"); await expect(page.locator("#zoekLijst")).not.toContainText("Hotel"); await expect(page.locator("#zoekLijst")).not.toContainText("Inpakken");
  await expect(page.getByText("Without a connection you search what is on this device.")).toBeVisible(); await expect(page.locator("#zoekLijst h3").first()).toHaveText(/Tasks/);
  await page.getByRole("button", { name: "Search everywhere" }).click(); await expect(page.locator("#zoekLijst")).toContainText("Hotel Lissabon"); await expect(regel(page, "bestanden", "lissabon-tickets.txt")).toContainText("in Reizen / Portugal");
  await kies(prive.naam); await zoek(page, "lissabon"); await expect(regel(page, "taken", "Koffer pakken")).toBeVisible(); await expect(page.locator("#zoekLijst")).not.toContainText("Offerte");
  await zoek(page, "signature"); await expect(regel(page, "instellingen", "Signature").first()).toBeVisible();
});
