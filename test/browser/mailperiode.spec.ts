import { test, expect, type Page } from "@playwright/test";
import { naar } from "./toestel.js";

let kop: { authorization: string };
const foto = async (page: Page, naam: string) => { if (process.env.FOTO) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.FOTO}/periode-${naam}.png` }); } };
const terug = (n: number) => new Date(Date.now() - n * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
const erin = async (page: Page) => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const smal = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
test.beforeEach(async ({ page, request }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await page.setViewportSize({ width: 390, height: 780 });
});

test("overstappen: vaste periodes, een eigen aantal of een begindag, met uitleg en een waarschuwing", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/leeg"); await erin(page); await page.goto("/#mail"); const dlg = page.locator("#mailstartDlg"), past = () => dlg.evaluate((d) => d.scrollHeight <= d.clientHeight + 1);
  await page.locator('#messages [data-doel="naast"]').click(); await dlg.locator("[name=address]").fill("rene@kpnmail.nl"); await dlg.getByRole("button", { name: "Verder" }).click();
  await dlg.locator("[name=password]").fill("postvak-wachtwoord"); await dlg.getByRole("button", { name: "Verbinden" }).click();
  const kies = dlg.locator("[name=periode]"), uitleg = dlg.locator("[data-uitleg]"), gevolg = dlg.locator("[data-gevolg]"), fout = dlg.locator("[data-fout]"), begin = dlg.getByRole("button", { name: "Begin met ophalen" });
  await expect(kies).toHaveValue("30d"); await expect(uitleg).toContainText("Mail vanaf"); await expect(gevolg).toBeHidden(); await foto(page, "standaard");
  expect(await kies.locator("option").allTextContents()).toEqual(["Laatste 30 dagen", "Laatste 3 maanden", "Laatste 6 maanden", "Laatste jaar", "Laatste 2 jaar", "Laatste 5 jaar", "Laatste 10 jaar", "Alles", "Zelf een aantal kiezen", "Vanaf een datum"]);

  // Alles: het postvak zelf zegt hoeveel dat is. Een groot postvak geeft een waarschuwing.
  await kies.selectOption("alles"); await expect(gevolg).toContainText("Ongeveer 4 mails", { timeout: 15_000 });
  await page.context().route("**/schatting", (r) => r.fulfill({ json: { mails: 84_000, bytes: 41e9, vrij: 22e9 } }));
  await kies.selectOption("10j"); await expect(gevolg).toContainText("Dat past misschien niet"); expect(await past()).toBe(true); await foto(page, "waarschuwing");
  // Met meer servers telt die met de minste ruimte. Zegt er een niets, dan staat er niet dat het past.
  const kan = async (naam: string, json: object, ...zinnen: string[]) => { await page.context().unroute("**/schatting"); await page.context().route("**/schatting", (r) => r.fulfill({ json: { mails: 84_000, bytes: 41e9, ...json } })); await kies.selectOption("5j"); await kies.selectOption("10j"); for (const z of zinnen) await expect(gevolg).toContainText(z); expect(await past()).toBe(true); await foto(page, naam); };
  await kan("kleinste", { vrij: 22e9, server: "Server Praag" }, "De minste ruimte is er op Server Praag: 22 GB vrij.", "maak eerst ruimte op Server Praag");
  await kan("onbekend", { vrij: 900e9, server: "Server Amsterdam", onbekend: ["Server Helsinki"] }, "Server Helsinki zegt nu niet hoeveel er vrij is. Of het daar past is dus niet zeker.");
  await page.context().unroute("**/schatting"); await page.context().route("**/schatting", (r) => r.fulfill({ status: 404, json: { error: "x" } }));
  await kies.selectOption("5j"); await expect(gevolg).toHaveText("Een lange periode kan veel ruimte en tijd kosten."); await page.context().unroute("**/schatting");

  // Een begindag: morgen kan niet, vandaag wel.
  await kies.selectOption("datum"); await begin.click(); await expect(fout).toHaveText("Kies een geldige datum.");
  await dlg.locator("[name=periodeDatum]").fill(terug(-1)); await begin.click(); await expect(fout).toContainText("Deze datum ligt in de toekomst"); await expect(fout).toBeVisible(); expect(await past()).toBe(true); await foto(page, "toekomst");
  await dlg.locator("[name=periodeDatum]").fill(terug(0)); await expect(fout).toBeHidden(); await foto(page, "datum");
  // Een eigen aantal.
  await kies.selectOption("zelf"); const aantal = dlg.locator("[name=periodeAantal]"); await expect(aantal).toBeFocused();
  await aantal.fill("0"); await begin.click(); await expect(fout).toHaveText("Vul een heel getal in, vanaf 1.");
  await aantal.fill("99"); await dlg.locator("[name=periodeEenheid]").selectOption("j"); await begin.click(); await expect(fout).toContainText("Dat is te ver terug");
  await dlg.locator("[name=periodeEenheid]").selectOption("m"); await aantal.fill("8"); await expect(fout).toBeHidden(); expect(await past()).toBe(true); expect(await smal(page)).toBe(true); await foto(page, "eigen-aantal");
  await begin.click(); await expect(dlg.locator("[data-stand]")).toContainText("4 mails opgehaald", { timeout: 20_000 });
  const { sources } = await (await request.get("/api/mail-kopie", { headers: kop })).json(); expect(sources[0].periode).toBe("8m");
  expect(fouten).toEqual([]);
});

test("later veranderen: langer haalt oudere mail erbij, korter laat staan wat er is", async ({ page, request }) => {
  const { added } = await (await request.post("/api/mail-kopie", { headers: kop, data: { provider: "kpn", address: "rene@kpnmail.nl", password: "postvak-wachtwoord" } })).json();
  await request.patch(`/api/mail-kopie/${added}`, { headers: kop, data: { on: true, days: 30, folder: "" } }); await request.post(`/api/mail-kopie/${added}/nu?wait=1`, { headers: kop, data: {} });
  await erin(page); await page.goto("/#instellingen/overzetten"); const sec = page.locator('.settings-sec[data-sec="overzetten"]'), dlg = page.locator("#overzettenDlg");
  await expect(sec.locator(".meer-row").first()).toContainText("2 van 4 mails hier", { timeout: 15_000 }); await sec.locator(".meer-row").first().click();
  await dlg.getByRole("button", { name: "Andere periode" }).click(); await expect(dlg.locator("[data-uitleg]")).toContainText("Nu vanaf"); await dlg.getByRole("button", { name: "Terug" }).click();
  await dlg.getByRole("button", { name: "Andere periode" }).click(); await dlg.locator("[name=periode]").selectOption("1j"); await expect(dlg.locator("[data-uitleg]")).toContainText("Er komt niets dubbel");
  await expect(dlg.locator("[data-gevolg]")).toContainText("Ongeveer 2 mails", { timeout: 15_000 }); await foto(page, "langer");
  await dlg.getByRole("button", { name: "Ophalen", exact: true }).click(); await expect(dlg.locator("[role=status]").first()).toHaveText("Alles is hier, 4 mails.", { timeout: 20_000 });
  await page.goto("/#instellingen/mailkopie"); const box = page.locator("form[data-source]"); await page.locator("details.fold > summary", { hasText: "rene@kpnmail.nl" }).click(); await expect(box.locator("[name=periode]")).toHaveValue("1j");
  await box.locator("[name=periode]").selectOption("datum"); await box.locator("[name=periodeDatum]").fill(terug(10)); await expect(box.locator("[data-uitleg]")).toContainText("Wat al in je cloud staat, blijft staan"); await box.locator("[name=periode]").evaluate((e) => e.scrollIntoView({ block: "center" })); await foto(page, "korter");
  await box.getByRole("button", { name: "Opslaan" }).click();
  await expect.poll(async () => (await (await request.get("/api/mail-kopie", { headers: kop })).json()).sources[0].periode).toBe(terug(10));
  await expect(box.locator("[name=periode]")).toHaveValue(terug(10)); await expect(box.locator("[name=periode] option").first()).toContainText("Vanaf ");
  await request.post(`/api/mail-kopie/${added}/nu?wait=1`, { headers: kop, data: {} });
  await page.goto("/#mail"); await expect(page.locator("#messages")).toContainText("Nieuwe inbox"); await expect(page.locator("#messages")).toContainText("Oude inbox");
});

test("Gmail koppelen heeft dezelfde keuze, en een cloud die nog niet is bijgewerkt krijgt alleen het aantal dagen", async ({ page }) => {
  await erin(page); await page.goto("/#instellingen/gmail"); const form = page.locator("#gmailForm"), stuur: unknown[] = [];
  await page.locator("#gmailMode label", { hasText: "Naast Gmail" }).click(); 
  await form.locator("[name=address]").fill("rene@gmail.com"); await form.locator("[name=password]").fill("abcdefghijklmnop"); await form.locator("summary", { hasText: "Wat kopiëren" }).click();
  await page.context().route("**/api/gmail/schatting", (r) => r.fulfill({ json: { mails: 61_000, bytes: 9e9, vrij: 180e9 } }));
  await page.context().route("**/api/gmail", async (r) => { if (r.request().method() !== "PUT") return r.continue(); stuur.push(r.request().postDataJSON().scope); await r.fulfill({ status: 400, json: { error: "Nagebootst" } }); });
  await form.locator("[name=periode]").selectOption("zelf"); await form.locator("[name=periodeAantal]").fill("4"); await form.locator("[name=periodeEenheid]").selectOption("j");
  await expect(form.locator("[data-gevolg]")).toContainText("Gmail geeft per dag een beperkte hoeveelheid"); await form.locator("[name=periode]").evaluate((e) => e.scrollIntoView({ block: "center" })); expect(await smal(page)).toBe(true); await foto(page, "gmail");
  await form.locator("button[type=submit], button.primary").first().click(); await expect.poll(() => stuur.length).toBe(1); expect(stuur[0]).toMatchObject({ periode: "4j", label: "" });
  // Een server van voor deze keuze noemt geen `periode`, en weigert een veld dat hij niet kent.
  await page.context().unroute("**/api/gmail");
  await page.context().route("**/api/gmail", async (r) => {
    if (r.request().method() === "PUT") { stuur.push(r.request().postDataJSON().scope); return r.fulfill({ status: 400, json: { error: "Nagebootst" } }); }
    const echt = await (await r.fetch()).json(); delete echt.scope.periode; await r.fulfill({ json: echt });
  });
  await page.reload(); await page.locator("#gmailMode label", { hasText: "Naast Gmail" }).click();  await form.locator("[name=address]").fill("rene@gmail.com"); await form.locator("[name=password]").fill("abcdefghijklmnop"); await form.locator("summary", { hasText: "Wat kopiëren" }).click();
  await expect(form.locator("[name=periode]")).toHaveValue("30d"); await form.locator("[name=periode]").selectOption("zelf"); await form.locator("[name=periodeAantal]").fill("45"); await form.locator("[name=periodeEenheid]").selectOption("d");
  await form.locator("button[type=submit], button.primary").first().click(); await expect.poll(() => stuur.length).toBe(2); expect(stuur[1]).toEqual({ days: 45, label: "" });
});

// Hetzelfde scherm twee keer openen: de keuze van de eerste keer mag zich dan niet meer met die van nu bemoeien. Dat verborg het vak voor een eigen aantal.
test("Gmail koppelen nog een keer openen: een eigen aantal en een begindag kiezen lukt dan ook", async ({ page }) => {
  await erin(page); const form = page.locator("#gmailForm"), kies = form.locator("[name=periode]"), uitleg = form.locator("[data-uitleg]");
  await page.context().route("**/api/gmail/schatting", (r) => r.fulfill({ json: { mails: 61_000, bytes: 9e9, vrij: 180e9 } }));
  await naar(page, "#instellingen/gmail"); await expect(kies).toHaveValue("30d"); await kies.evaluate((e) => { e.dataset.eerder = ""; });
  await naar(page, "#instellingen/mail"); await expect(form).toBeHidden(); await naar(page, "#instellingen/gmail"); await expect(form.locator("[data-eerder]")).toHaveCount(0); await expect(kies).toHaveValue("30d");
  await page.locator("#gmailMode label", { hasText: "Naast Gmail" }).click(); await form.locator("summary", { hasText: "Wat kopiëren" }).click();
  await kies.selectOption("zelf"); await expect(form.locator("[name=periodeAantal]")).toBeVisible(); await form.locator("[name=periodeAantal]").fill("2"); await expect(uitleg).toContainText("Mail vanaf");
  await kies.selectOption("datum"); await expect(form.locator("[name=periodeDatum]")).toBeVisible(); await form.locator("[name=periodeDatum]").fill(terug(3)); await expect(uitleg).toContainText("Mail vanaf");
  await kies.selectOption("10j"); await expect(form.locator("[data-gevolg]")).toContainText("Gmail geeft per dag een beperkte hoeveelheid");
});
