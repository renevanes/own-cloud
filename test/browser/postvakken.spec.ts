import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

let owner: string;
const kop = () => ({ authorization: `Bearer ${owner}` });
const foto = async (page: Page, naam: string) => { if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/${naam}.png` }); };
test.beforeEach(async ({ page, request }) => {
  owner = (await (await request.post("/__test/reset")).json()).token;
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("een postvak maken, alles samen of apart lezen, en antwoorden vanaf dat adres", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  // Zonder extra postvakken ziet Mail eruit als altijd.
  await page.goto("/#mail"); await expect(page.locator("#messages")).toContainText("Header safety");
  await page.getByRole("button", { name: "Mappen" }).click(); await expect(page.locator("#postvakKeuze")).toBeHidden();
  await page.goto("/#instellingen/postvakken"); await foto(page, "leeg");
  await page.getByRole("button", { name: "Nieuw postvak" }).click();
  const dlg = page.locator("#postvakDlg"); await dlg.locator("[name=name]").fill("Familie Van Es"); await expect(dlg.locator("[name=localpart]")).toHaveValue("familie-van-es");
  await dlg.locator("[name=localpart]").fill("familie"); await foto(page, "nieuw"); await dlg.getByRole("button", { name: "Maken" }).click();
  const sec = page.locator('.settings-sec[data-sec="postvakken"]'); await expect(sec).toContainText("familie@browser.test"); await foto(page, "lijst");
  await request.post("/__test/mail", { data: { subject: "Voor de familie", to: "familie@browser.test" } });
  await page.goto("/#vandaag"); await expect(page.locator("#tab-vandaag")).toContainText("Voor de familie");
  await page.goto("/#mail"); await page.reload();
  const lijst = page.locator("#messages"); await expect(lijst).toContainText("Header safety"); await expect(lijst.locator("li", { hasText: "Voor de familie" }).locator(".vak")).toHaveText("Familie Van Es"); await foto(page, "samen");
  await page.getByRole("button", { name: "Mappen" }).click(); await foto(page, "menu");
  await page.locator("#postvakKeuze").selectOption({ label: "Familie Van Es (1)" });
  await expect(page.locator(".side")).toBeHidden(); await expect(lijst).not.toContainText("Header safety"); await expect(page.locator("#mailQ")).toHaveAttribute("placeholder", "Zoeken in Familie Van Es");
  // De keuze blijft na herladen staan.
  await page.reload(); await expect(lijst).toContainText("Voor de familie"); await expect(lijst).not.toContainText("Header safety");
  await lijst.locator("li").first().locator(".subj").click(); await expect(page.locator("#reader .meta")).toContainText("in Familie Van Es"); await foto(page, "bericht");
  await page.locator('#reader [data-act="reply"]').click();
  const van = page.locator("#composeForm [name=from]"); await expect(van).toBeVisible(); await expect(van.locator("option:checked")).toHaveText("familie@browser.test");
  await page.locator("#composeForm [name=to]").fill("owner@browser.test"); await page.locator("#composeForm [name=text]").fill("Wij komen."); await foto(page, "opstellen"); await page.locator("#sendBtn").click();
  await expect(page.locator("#composeDlg")).toBeHidden();
  // Ongedaan maken geeft het concept terug, nog steeds vanaf hetzelfde adres.
  await page.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(van.locator("option:checked")).toHaveText("familie@browser.test"); await page.locator("#sendBtn").click();
  await expect.poll(async () => ((await (await request.get("/api/mail/messages?folder=inbox", { headers: kop() })).json()) as { subject: string; from_addr: string }[]).find((m) => m.subject.startsWith("Re:"))?.from_addr, { timeout: 20_000 }).toBe("familie@browser.test");
  expect(fouten).toEqual([]);
});

test("in de lijst met alles gaat elk bericht naar de prullenbak van zijn eigen postvak, en terug", async ({ page, request }) => {
  const maak = await request.post("/api/postvakken", { headers: kop(), data: { name: "Info", localpart: "info", members: [1] } }); expect(maak.ok()).toBeTruthy(); const { id } = await maak.json();
  await request.post("/__test/mail", { data: { subject: "Vraag aan info", to: "info@browser.test" } });
  await page.goto("/#mail"); await page.reload(); await expect(page.locator("#messages li")).toHaveCount(2);
  await page.locator("#kiesMail").click(); await page.locator('[data-doe="alles"]').click(); await page.locator('[data-doe="trash"]').click();
  await expect(page.locator("#messages")).toContainText("Geen berichten");
  const weg = async (vak: number | string) => (await (await request.get(`/api/mail/messages?folder=trash&postvak=${vak}`, { headers: kop() })).json()).map((m: { subject: string }) => m.subject);
  expect(await weg(id)).toEqual(["Vraag aan info"]); expect(await weg(1)).toEqual(["Header safety"]);
  await page.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(page.locator("#messages li")).toHaveCount(2);
  // Een label komt in het postvak van het bericht.
  await page.locator("#messages li", { hasText: "Vraag aan info" }).locator(".subj").click(); await page.locator("#reader .lees-kort").click(); await page.locator('#reader [data-act="label"]').click();
  await page.locator("#labelDlg [name=name]").fill("Klant"); await page.locator("#labelDlg button.primary").click(); await expect(page.locator("#reader .labels")).toContainText("Klant");
});

test("een adres delen, handtekening instellen en weer verwijderen, ook op een groot scherm", async ({ page, request }) => {
  await request.post("/api/users", { headers: kop(), data: { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false } }); await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#instellingen/postvakken"); await page.reload();
  await page.getByRole("button", { name: "Nieuw postvak" }).click(); const dlg = page.locator("#postvakDlg");
  await dlg.locator("[name=name]").fill("Info"); await dlg.getByLabel("Sanne").check(); await foto(page, "delen"); await dlg.getByRole("button", { name: "Maken" }).click();
  const rij = page.locator('.settings-sec[data-sec="postvakken"] [data-open]'); await expect(rij).toContainText("gedeeld met Sanne");
  await rij.click(); await dlg.locator("[name=signature]").fill("Groeten van ons"); await foto(page, "beheer"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden();
  await vensterDicht(page); await page.goto("/#mail"); await foto(page, "groot"); await page.locator("#compose").click(); const tekst = page.locator("#composeForm [name=text]"); await expect(tekst).toHaveValue("");
  await page.locator("#composeForm [name=from]").selectOption({ label: "info@browser.test" }); await expect(tekst).toHaveValue(/Groeten van ons/);
  await page.locator("#composeForm [name=from]").selectOption({ label: "owner@browser.test" }); await expect(tekst).toHaveValue("");
  // Ook met opmaak gaat de handtekening mee met het adres.
  await page.getByRole("button", { name: "Opmaak" }).click(); const opgemaakt = page.locator(".opmaak-vak");
  await page.locator("#composeForm [name=from]").selectOption({ label: "info@browser.test" }); await expect(opgemaakt).toContainText("Groeten van ons");
  await page.locator("#composeForm [name=from]").selectOption({ label: "owner@browser.test" }); await expect(opgemaakt).not.toContainText("Groeten van ons");
  await page.locator("#composeForm button[value=cancel]").click();
  await page.goto("/#instellingen/postvakken"); await rij.click(); await dlg.getByRole("button", { name: "Verwijderen" }).click();
  await dlg.locator("[name=confirm]").fill("fout"); await dlg.getByRole("button", { name: "Verwijderen" }).click(); await expect(dlg.locator(".error")).toContainText("info@browser.test");
  await dlg.locator("[name=confirm]").fill("info@browser.test"); await dlg.getByRole("button", { name: "Verwijderen" }).click(); await expect(rij).toHaveCount(0);
});

test("Gmail die tussen je eigen mail staat zet je met één tik apart, en daarna wissel je boven de berichten", async ({ page, request }) => {
  expect((await request.put("/api/gmail", { headers: kop(), data: { mode: "naast", address: "rene@gmail.test", password: "abcdefghijklmnop" } })).ok()).toBeTruthy();
  await page.goto("/#mail"); await page.reload(); const balk = page.locator("#postvakBalk");
  await expect(balk).toContainText("Mail van rene@gmail.test staat tussen je eigen mail."); await foto(page, "voorstel");
  await balk.getByRole("button", { name: "Apart zetten" }).click();
  await expect(page.locator("#melding")).toContainText("gesplitst");
  await expect(balk.getByRole("button", { name: /Alles/ })).toHaveAttribute("aria-pressed", "true"); await expect(page.locator("#messages")).toContainText("Header safety"); await foto(page, "knoppen");
  await balk.getByRole("button", { name: "rene@gmail.test" }).click();
  await expect(page.locator("#messages")).not.toContainText("Header safety"); await expect(page.locator("#mailQ")).toHaveAttribute("placeholder", "Zoeken in rene@gmail.test");
  await balk.getByRole("button", { name: /Mijn postvak/ }).click(); await expect(page.locator("#messages")).toContainText("Header safety");
  await page.reload(); await expect(balk.getByRole("button", { name: /Mijn postvak/ })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1200, height: 800 }); await expect(balk).toBeHidden(); await expect(page.locator("#postvakKeuze")).toBeVisible();
});

test("het voorstel om te splitsen kun je wegtikken", async ({ page, request }) => {
  await request.put("/api/gmail", { headers: kop(), data: { mode: "naast", address: "rene@gmail.test", password: "abcdefghijklmnop" } });
  await page.goto("/#mail"); await page.reload(); await page.getByRole("button", { name: "Zo laten" }).click(); await expect(page.locator("#postvakBalk")).toBeHidden();
  await page.reload(); await expect(page.locator("#messages")).toContainText("Header safety"); await expect(page.locator("#postvakBalk")).toBeHidden();
  await page.goto("/#instellingen/postvakken"); await expect(page.locator('.settings-sec[data-sec="postvakken"]').getByRole("button", { name: "Apart zetten" })).toBeVisible();
});
