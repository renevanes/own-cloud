import { test, expect } from "@playwright/test";
import { inTaal, naar } from "./toestel.js";
test.beforeEach(async ({ request, page }) => {
  const { token } = await (await request.post("/__test/reset")).json();
  await request.post("/api/users", { headers: { authorization: `Bearer ${token}` }, data: { name: "Sanne <b>", localpart: "sanne", password: "sanne-password" } });
  await request.post("/__test/kosten");
  await page.goto("/"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("kosten op de telefoon: kort scherm, grens, vaste kosten en budget per persoon", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator("#kopTandwiel").click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/mijncloud"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/kosten"]').click();
  const root = page.locator('.settings-sec[data-sec="kosten"]');
  await expect(root.locator(".kosten-kop")).toContainText("18,00 per maand"); await expect(root).toContainText("Deze maand gaat dit ongeveer kosten"); await expect(root).toContainText("Al gebruikt: € 4,50"); await expect(root).toContainText("Einde van deze maand"); await expect(root).toContainText("Volgende maand: van"); await expect(root.locator(".note")).toContainText("nog 10 dagen");
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight <= innerHeight * 1.15)).toBe(true);
  await root.locator("summary", { hasText: "Grens per maand" }).click(); await root.locator("#budgetForm input").fill("veel"); await root.locator("#budgetForm button.primary").click(); await expect(root.locator("#budgetForm .error")).toContainText("Vul een bedrag in");
  await root.locator("#budgetForm input").fill("20"); await root.locator("#budgetForm button.primary").click();
  await expect(root.locator('[role="meter"]')).toHaveAttribute("aria-valuenow", "90"); await expect(root.locator(".kosten-kop")).toContainText("2,00 over van je grens");
  await root.locator("summary", { hasText: "Vaste kosten" }).click(); await root.locator("#postForm input[name=naam]").fill("Domein <i>"); await root.locator("#postForm input[name=bedrag]").fill("36"); await root.locator("#postForm button").click();
  await expect(root.locator(".kosten-kop")).toContainText("1,00 boven je grens"); await expect(root).toContainText("Domein <i>");
  // Alles waar je voor betaalt op een rij, met het verkeer per server en opslag, en de btw.
  await root.locator("summary", { hasText: "Wat deze maand kost" }).click();
  await expect(root.locator('[data-fold="Wat deze maand kost"]')).toContainText("Uit de prijslijst"); await root.locator("[data-soort=servers]").click();
  await expect(page.locator("dialog[open]")).toContainText("UpCloud Frankfurt"); await expect(page.locator("dialog[open]")).toContainText("Uit de prijslijst");
  await page.locator("dialog[open]").getByRole("button", { name: "Dagen van UpCloud Frankfurt" }).click();
  const dagenVenster = page.getByRole("dialog", { name: "UpCloud Frankfurt" });
  await expect(dagenVenster).toContainText("0,20"); await expect(dagenVenster).toContainText("Een hele maand zou");
  await dagenVenster.getByRole("button", { name: "Sluiten" }).click(); await expect(dagenVenster).toHaveCount(0);
  await page.getByRole("dialog", { name: "Servers" }).getByRole("button", { name: "Sluiten" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await root.locator("summary", { hasText: "Kan het goedkoper?" }).click();
  await expect(root.locator('[data-fold="Kan het goedkoper?"]')).toContainText("Schijven, kopieën en adressen die niets meer doen");
  await expect(root.locator('[data-fold="Kan het goedkoper?"]')).toContainText("0,88");
  await expect(root.locator('[data-fold="Kan het goedkoper?"]')).toContainText("Samen");
  await root.locator("summary", { hasText: "Van je aanbieders" }).click();
  await expect(root.locator('[data-fold="Van je aanbieders"]')).toContainText("UpCloud"); await expect(root.locator('[data-fold="Van je aanbieders"]')).toContainText("18,00");
  await expect(root.locator('[data-fold="Van je aanbieders"]')).toContainText("Alles blijft in je eigen cloud");
  await root.locator("summary", { hasText: "Uit je facturen" }).click();
  await expect(root.locator('[data-fold="Uit je facturen"]')).toContainText("Openprovider");
  await root.locator("summary", { hasText: "Wat er meetelt" }).click(); const rij = (naam: string) => root.locator("details[open] li", { hasText: naam });
  await expect(rij("Verkeer naar buiten")).toContainText("1,70"); await expect(rij("Verkeer naar buiten")).toContainText("ook tussen je clouds"); await expect(rij("Verkeer naar binnen")).toContainText("Gratis"); await expect(rij("Oude versies")).toContainText("0,50"); await expect(rij("Domeinnaam")).toContainText("3,00");
  await expect(rij("niet meer gebruikt")).toContainText("3 schijven, kopieën, adressen of servers zijn achtergebleven. Van een deel weten we de prijs niet."); await expect(rij("niet meer gebruikt")).toContainText("0,88"); await expect(rij("niet meer gebruikt").getByRole("link")).toHaveAttribute("href", "#instellingen/onderdelen/kwijt");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/meetelt.png`, fullPage: true });
  await root.locator("[data-delen=verkeer]").click(); const venster = page.locator("dialog[open]");
  await expect(venster).toContainText("Naar je andere servers 21"); await expect(venster).toContainText("De eerste 75 GB per maand is gratis voor al je opslag daar samen, daarna € 1,00 per 100 GB"); await expect(venster).toContainText("De eerste 20.000 GB per maand is gratis, daarna € 0,10 per 100 GB"); await expect(venster).toContainText("We weten niet wat deze aanbieder hiervoor rekent");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/verkeer.png` });
  await venster.getByRole("button", { name: "Sluiten" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  const btw = async (n: string) => { await root.locator("[data-delen=btw]").click(); await venster.locator("input").fill(n); await venster.locator("button.primary").click(); };
  await btw("99"); await expect(venster.locator(".error")).toContainText("tussen 0 en 30"); await venster.locator("input").fill("21"); await venster.locator("button.primary").click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(root.locator(".kosten-kop")).toContainText("24,78 per maand, met btw"); await expect(rij("Btw")).toContainText("21% zit bij de bedragen"); await btw(""); await expect(root.locator(".kosten-kop")).toContainText("21,00 per maand, zonder btw");
  // Het verbruik bij één aanbieder, per maand en per soort.
  await root.locator("summary", { hasText: "Per aanbieder" }).click(); await root.locator('[data-aanbieder="upcloud"]').click();
  await expect(page.locator("dialog[open] [data-maand]")).toContainText("Opslag"); await expect(page.locator("dialog[open] [data-maand]")).toContainText("4,50"); await expect(page.locator("dialog[open] [data-maand]")).toContainText("Per server en opslagplek"); await expect(page.locator("dialog[open] [data-maand]")).toContainText("UpCloud Frankfurt"); await expect(page.locator("dialog[open]")).toContainText("Je tegoed is € 6,00");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/verbruik.png` });
  await page.locator("dialog[open] select").selectOption({ index: 1 }); await expect(page.locator("dialog[open] [data-maand]")).toContainText("17,25"); await page.locator("dialog[open]").getByRole("button", { name: "Sluiten" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await root.locator("summary", { hasText: "Eerdere maanden" }).click(); await expect(root).toContainText("Volgens UpCloud");
  await root.locator("summary", { hasText: "Per persoon" }).click(); await root.getByRole("button", { name: "Budget voor Sanne <b>" }).click();
  await page.locator("dialog input[name=budget]").fill("5,50"); await page.locator("dialog[open] button.primary").click();
  await expect(page.locator("dialog[open]")).toHaveCount(0); await expect(root).toContainText("budget € 5,50");
  await root.locator("summary", { hasText: "Uit je facturen" }).click();
  await root.locator('[data-fold="Uit je facturen"]').getByRole("button", { name: "Openprovider toevoegen" }).click();
  await expect(root.locator('[data-fold="Vaste kosten"]')).toContainText("Openprovider");
  if (process.env.SCHERM) { await page.screenshot({ path: `${process.env.SCHERM}/telefoon.png` }); await page.setViewportSize({ width: 1100, height: 900 }); await page.reload(); await expect(root.locator(".kosten-kop")).toBeVisible(); await page.screenshot({ path: `${process.env.SCHERM}/computer.png`, fullPage: true }); }
  expect(errors).toEqual([]);
});

test("je grens per maand: een voorstel is nog geen ja, en bevestigen doe je zelf, in twee talen", async ({ page }) => {
  let grens: any = { bedrag: null, bevestigd: false, botst: null, voorstel: 30, bekend: true, jij: true }; const gestuurd: any[] = [];
  const doe = (p: typeof page) => p.context().route(/\/api\/kosten$/, async (r) => {
    if (r.request().method() === "PUT") { const b = r.request().postDataJSON(); gestuurd.push(b); grens = { ...grens, bedrag: b.budget, bevestigd: b.budget !== null && b.bevestig, botst: null }; return r.fulfill({ json: { ok: true } }); }
    await r.fulfill({ json: { ...echt, cluster: true, budget: grens.bedrag, grens } });
  });
  const echt = await page.evaluate(async () => (await fetch("/api/kosten")).json());
  await doe(page); await page.setViewportSize({ width: 360, height: 740 });
  const root = page.locator('.settings-sec[data-sec="kosten"]'), veld = root.locator("#budgetForm input"), breed = () => page.evaluate(() => document.querySelector("main")!.scrollWidth - document.querySelector("main")!.clientWidth);
  const shot = async (naam: string, p = page) => { if (process.env.SCHERM) await p.waitForTimeout(400), await p.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  await naar(page, "#instellingen/kosten");
  await expect(root.locator("[data-grens]")).toHaveCount(0); await root.locator("summary", { hasText: "Grens per maand" }).click();
  await expect(root).toContainText("Voorstel: € 30,00"); await expect(veld).toHaveValue(""); await shot("grens-voorstel");
  await root.locator("[data-grens-voorstel]").click(); await expect(veld).toHaveValue("30"); expect(gestuurd).toEqual([]);
  await root.locator("#budgetForm button.primary").click(); await expect.poll(() => gestuurd).toEqual([{ budget: 30, bevestig: true }]); await expect(root.locator("[data-grens-anders]")).toHaveCount(0);

  // Twee verschillende bedragen van vroeger: niets is aangevinkt, hij kiest zelf.
  grens = { ...grens, bedrag: 25, bevestigd: false, botst: { kosten: 25, profiel: 60 } }; await page.reload();
  await expect(root).toContainText("Bij Kosten staat € 25,00 en bij Profiel € 60,00. Tot je kiest, telt de laagste."); expect(await breed()).toBeLessThan(2); await shot("grens-botst");
  await root.getByRole("button", { name: "Kies € 60,00" }).click(); await expect(root.locator("[data-grens]")).toHaveCount(0); expect(gestuurd.at(-1)).toEqual({ budget: 60, bevestig: true });

  // Eén bedrag van vroeger, en een prijs die ontbreekt.
  grens = { ...grens, bedrag: 25, bevestigd: false }; await page.reload(); await expect(root).toContainText("Is € 25,00 je grens per maand?"); await shot("grens-vraag");
  await root.getByRole("button", { name: "Bevestigen" }).click(); await expect(root.locator("[data-grens]")).toHaveCount(0); expect(gestuurd.at(-1)).toEqual({ budget: 25, bevestig: true });
  grens = { ...grens, bedrag: null, bevestigd: false, voorstel: null, bekend: false }; await page.reload(); await root.locator("summary", { hasText: "Grens per maand" }).click(); await expect(root).toContainText("kan geen bedrag voorstellen"); await shot("grens-onbekend");
  // Wie alleen de kosten beheert ziet de vraag, maar kan hem niet beantwoorden.
  grens = { ...grens, bedrag: 25, jij: false }; await page.reload(); await expect(root).toContainText("Alleen de eigenaar kan dit bevestigen."); await expect(root.locator("[data-grens]")).toHaveCount(0);

  grens = { ...grens, jij: true, botst: { kosten: 25, profiel: 60 } };
  const en = await inTaal(page, "en"), er = en.locator('.settings-sec[data-sec="kosten"]'); await doe(en); await en.setViewportSize({ width: 360, height: 740 }); await naar(en, "#instellingen/kosten");
  await expect(er).toContainText("Which monthly limit applies?"); await expect(er.getByRole("button", { name: /Choose .*60/ })).toBeVisible(); await shot("grens-en", en);
});

test("grotere schijven: één zin dat je niet meer betaalt, en een onbekende schijf telt niet als 25 GB", async ({ page }) => {
  let gezien = false;
  const echt = await page.evaluate(async () => (await fetch("/api/kosten")).json());
  await page.context().route(/\/api\/kosten$/, async (r) => {
    if (r.request().method() === "PUT") { gezien = r.request().postDataJSON().schijfGezien === true; return r.fulfill({ json: { ok: true } }); }
    await r.fulfill({ json: { ...echt, schijfMeer: gezien ? null : { meer: 9 }, compleet: false, delen: { ...echt.delen, schijfOnbekend: true } } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await naar(page, "#instellingen/kosten");
  const root = page.locator('.settings-sec[data-sec="kosten"]');
  await expect(root.locator("[data-schijfmeer]")).toContainText("Grotere schijven tellen nu mee. Het bedrag kan daardoor hoger zijn. Je betaalt niet meer dan eerst.");
  await expect(root).toContainText("Van een schijf is de grootte of de prijs niet bekend. Die telt niet als 25 GB mee.");
  await root.locator("summary", { hasText: "Wat er meetelt" }).click();
  await expect(root.locator("details[open]")).toContainText("Van een schijf is de grootte niet bekend.");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/kosten-schijf.png` });
  await root.getByRole("button", { name: "Duidelijk" }).click();
  await expect(root.locator("[data-schijfmeer]")).toHaveCount(0);
  expect(gezien).toBe(true);
});

test("een lid ziet bij Kosten waarom het scherm geen bedrag toont", async ({ page, context, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await context.clearCookies();
  await page.goto("/"); await page.locator("#loginUser").fill("sanne"); await page.locator("#password").fill("sanne-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await naar(page, "#instellingen/ik");
  await expect(page.locator('.settings-sec[data-sec="ik"] a[href="#instellingen/kosten"]')).toBeVisible();
  await page.locator('.settings-sec[data-sec="ik"] a[href="#instellingen/kosten"]').click();
  const root = page.locator('.settings-sec[data-sec="kosten"]');
  await expect(root).toContainText("De eigenaar van deze cloud laat de kosten niet zien.");
  await expect(root).toContainText("Vraag het de eigenaar als je wilt weten wat jouw deel is.");
  await expect(root.locator(".kosten-kop")).toHaveCount(0);
  const { token } = await (await request.post("/api/login", { data: { user: "owner", password: "browser-test-password" } })).json();
  await request.put("/api/kosten", { headers: { authorization: `Bearer ${token}` }, data: { gebruikersZien: true } });
  await page.reload(); await naar(page, "#instellingen/kosten");
  await expect(root.locator(".kosten-kop")).toBeVisible();
  await expect(root).toContainText("Dit is jouw deel van de cloud");
  await expect(root).not.toContainText("laat de kosten niet zien");
  expect(errors).toEqual([]);
});
