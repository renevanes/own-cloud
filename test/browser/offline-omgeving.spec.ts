/** Zonder verbinding wisselen tussen omgevingen: je ziet alleen wat daar hoort, ook als je dat nog niet eerder opende. */
import { ADRES } from "./adres.js";
import { test, expect, type Page } from "@playwright/test";
import { klaargezet } from "./toestel.js";
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

test("wisselen van omgeving werkt zonder verbinding", async ({ page, request, context }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const stuur = async (pad: string, data: unknown, method = "POST") => (await request.fetch(pad, { method, headers, data: data as object })).json();
  const { lijst } = await stuur("/api/omgevingen/begin", {}), werk = lijst[1], lijstWerk = await stuur(`/api/omgevingen/${werk.id}/thuis`, { soort: "takenlijst" });
  await stuur("/api/taken", { titel: "Band plakken" }); await stuur("/api/taken", { titel: "Offerte sturen", lijst: lijstWerk.id });
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]);
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await klaargezet(page);

  await context.setOffline(true); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  const kies = async (naam: string) => { await page.locator("[data-omgeving-knop]:visible").click(); await page.locator("dialog[open]").getByRole("button", { name: naam, exact: true }).click(); };
  await naar(page, "taken"); await expect(page.locator("#taskList")).toContainText("Offerte sturen"); await expect(page.locator("#taskList")).toContainText("Band plakken");
  await kies(werk.naam); await expect(page.locator("#taskList")).not.toContainText("Band plakken"); await expect(page.locator("#taskList")).toContainText("Offerte sturen");
  // Iets nieuws komt in de lijst van deze omgeving, en staat dus niet bij Privé.
  await page.locator("#taskForm input[name=titel]").fill("Klant bellen"); await page.locator("#taskForm input[name=titel]").press("Enter"); await expect(page.locator("#taskList")).toContainText("Klant bellen");
  // Je eigen postvak hoort bij Privé: bij Werk is er geen mail.
  await naar(page, "mail"); await expect(page.locator("#messages li[data-id]")).toHaveCount(0);
  await kies(lijst[0].naam); await expect(page.locator("#messages li[data-id]")).not.toHaveCount(0);
  await naar(page, "taken"); await expect(page.locator("#taskList")).toContainText("Band plakken"); await expect(page.locator("#taskList")).not.toContainText("Klant bellen");

  await context.setOffline(false); await naar(page, "instellingen/offline"); await page.locator("#syncOffline").click(); await expect(page.locator("#offlineWacht")).toContainText("Alles is bijgewerkt", { timeout: 20_000 });
  const taken = (await (await request.get("/api/taken", { headers })).json()).items; expect(taken.find((t: any) => t.titel === "Klant bellen").lijst).toBe(lijstWerk.id);
});

test("notities, bestanden en foto's per omgeving, en iets nieuws komt in de omgeving die open stond", async ({ page, request, context }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const stuur = async (pad: string, data: unknown, kop = {}) => (await request.post(pad, { headers: { ...headers, ...kop }, data: data as object })).json(), haal = async (pad: string) => (await (await request.get(pad, { headers })).json()).items.map((x: any) => x.naam ?? x.titel).sort();
  const [prive, werk] = (await stuur("/api/omgevingen/begin", {})).lijst, inWerk = { "x-omgeving": String(werk.id) };
  await stuur("/api/notities", { titel: "Boodschappen" }); await stuur("/api/notities", { titel: "Overleg" }, inWerk); await stuur("/api/bestanden/map", { naam: "Recepten" }); await stuur("/api/bestanden/map", { naam: "Offertes" }, inWerk);
  // Een gesprek dat naar Werk ging, terwijl het postvak bij Privé hoort.
  const mail = (await (await request.get("/api/mail/messages?folder=inbox", { headers })).json())[0]; await stuur(`/api/omgevingen/${werk.id}/breng`, { keuze: [{ soort: "bericht", ids: [mail.id] }] });
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]);
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await klaargezet(page);

  await context.setOffline(true); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  const kies = async (naam: string) => { await page.locator("[data-omgeving-knop]:visible").click(); await page.locator("dialog[open]").getByRole("button", { name: naam, exact: true }).click(); }, notities = page.locator("#noteList"), lijst = page.locator("#fileList");
  await naar(page, "notities"); await expect(notities).toContainText("Boodschappen"); await kies(werk.naam); await expect(notities).toContainText("Overleg"); await expect(notities).not.toContainText("Boodschappen");
  await naar(page, "notities/nieuw"); await page.locator("#noteTitle").fill("Klant"); await page.locator("#noteText").fill("terugbellen"); await expect(page.locator("#noteState")).toContainText("Opgeslagen"); await expect(notities).toContainText("Klant");
  await naar(page, "bestanden"); await expect(lijst).toContainText("Offertes"); await expect(lijst).not.toContainText("Recepten");
  await page.locator("#filesInput").setInputFiles({ name: "bon.txt", mimeType: "text/plain", buffer: Buffer.from("vijf euro") }); await expect(lijst).toContainText("bon.txt");
  // Bij het bijwerken staat Privé open; wat bij Werk gemaakt is, hoort daar nog steeds.
  await kies(prive.naam); await expect(lijst).toContainText("Recepten"); await expect(lijst).not.toContainText("bon.txt"); await naar(page, "notities"); await expect(notities).toContainText("Boodschappen"); await expect(notities).not.toContainText("Klant");
  await naar(page, "mail"); const berichten = page.locator("#messages li[data-id]"); await expect(berichten).toHaveCount(0); await kies(werk.naam); await expect(berichten).toContainText([mail.subject]);
  await context.setOffline(false); await naar(page, "instellingen/offline"); await page.locator("#syncOffline").click(); await expect(page.locator("#offlineWacht")).toContainText("Alles is bijgewerkt", { timeout: 20_000 });
  expect(await haal(`/api/notities?omgeving=${werk.id}`)).toEqual(["Klant", "Overleg"]); expect(await haal(`/api/bestanden?omgeving=${werk.id}`)).toEqual(["Offertes", "bon.txt"]); expect(await haal(`/api/bestanden?omgeving=${prive.id}`)).toEqual(["Recepten"]);
});
