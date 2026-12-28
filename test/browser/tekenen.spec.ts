import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { aanvraag } from "../helpers/formulierpdf.js";
import { schermen } from "../helpers/hoogte.js";
import { meet, volgLaden } from "../helpers/kaders.js";

const LANG = "Overeenkomst van opdracht voor de verbouwing van de begane grond en de eerste verdieping.pdf";
const kiek = async (p: Page, n: string) => { if (process.env.KIJK) await p.waitForTimeout(400), await p.screenshot({ path: `${process.env.KIJK}/tekenen-${n}.png`, fullPage: true }); expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n} schuift opzij`).toBe(true); if (await p.locator("#app").count() && !(await p.locator("dialog[open]").count())) expect(await schermen(p), `${n} is te lang`).toBeLessThanOrEqual(1.3); expect(await p.evaluate(meet), n).toEqual([]); }; // meet klapt alles open, dus de lengte gaat voor
/** Een krul met de muis, zoals iemand zijn naam zet. */
async function krul(p: Page) { const b = (await p.locator(".tekenvlak canvas").boundingBox())!; await p.mouse.move(b.x + 40, b.y + 90); await p.mouse.down(); for (let i = 0; i <= 40; i++) await p.mouse.move(b.x + 40 + i * 4, b.y + 80 + Math.sin(i / 3) * 34); await p.mouse.up(); }

test("ondertekenen op de telefoon: iemand zonder account leest, tekent en haalt de getekende pdf op", async ({ page, request, browser }) => {
  test.setTimeout(120_000); const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden);
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, zend = async (m: "post" | "put" | "patch", url: string, data: object = {}) => { const r = await request[m](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await zend("put", "/api/gebruik", { soort: "zelfstandige" }); await zend("post", "/api/security/file-links", { open: true, password: "browser-test-password" });
  const f = await (await request.post("/api/bestanden/upload", { headers, multipart: { file: { name: LANG, mimeType: "application/pdf", buffer: await aanvraag() } } })).json();
  const s = await zend("post", "/api/tekenen", { bestand: f[0].id }); await zend("put", `/api/tekenen/${s.id}`, { code: true, bericht: "Zoals besproken. Bel me als er iets niet klopt.", mensen: [{ naam: "Jan de Vries", veld: { blad: 0, x: 0.55, y: 0.75, b: 0.35, h: 0.0866 } }] });
  const { mensen: [m] } = await zend("post", `/api/tekenen/${s.id}/klaar`), url = new URL(m.link).pathname;

  const jan = await browser.newPage({ viewport: { width: 360, height: 740 }, locale: "nl-NL" }); await jan.addInitScript(volgLaden); jan.on("pageerror", (e) => fouten.push(e.message)); jan.on("console", (c) => { if (c.type() === "error") fouten.push(c.text()); });
  await jan.goto(url); await kiek(jan, "code"); await jan.locator("[name=wachtwoord]").fill(m.code); await jan.locator("button").click();
  await expect(jan.locator(".pd-blad canvas")).toBeVisible({ timeout: 30_000 }); await expect(jan.locator(".pd-plek")).toHaveText("Jij tekent hier"); await kiek(jan, "lezen");
  await jan.locator("[data-keer=plus]").click(); await expect(jan.locator(".pd-om")).toHaveAttribute("data-vergroot", "1"); await jan.locator("[data-keer=passend]").click();
  await jan.getByRole("button", { name: "Verder naar ondertekenen" }).click(); await kiek(jan, "zetten"); await jan.goBack(); await expect(jan.locator("#lezen")).toBeVisible(); await jan.getByRole("button", { name: "Verder naar ondertekenen" }).click();
  await jan.locator("[name=gelezen]").check(); await jan.getByRole("button", { name: "Ondertekenen", exact: true }).click(); await expect(jan.locator("#mis")).toContainText("Zet eerst je handtekening"); await krul(jan); await kiek(jan, "getekend");
  await jan.getByRole("button", { name: "Ondertekenen", exact: true }).click(); await expect(jan.locator("body")).toContainText("Iedereen heeft ondertekend.", { timeout: 20_000 }); await kiek(jan, "klaar");
  expect(fouten).toEqual([]);
});

/** Een bedrijf met één klant met een lange naam. */
async function bedrijf(request: APIRequestContext, token: string): Promise<{ id: string }> {
  const doe = async (m: "post" | "put", url: string, data: object) => { const r = await request[m](url, { headers: { authorization: `Bearer ${token}` }, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await doe("put", "/api/gebruik", { soort: "zelfstandige" }); await doe("put", "/api/facturen/bedrijf", { naam: "Studio Voorbeeld", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  return doe("post", "/api/klanten", { naam: "Aannemersbedrijf Van der Zwaluwenburg-Hoogendoorn en Zonen B.V.", plaats: "Dorpsstraat 1, 1234 AB Zeist" });
}

test("klaarzetten op de telefoon: van een pdf tot de link en zelf tekenen", async ({ page, request, browser }) => {
  test.setTimeout(180_000); const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden);
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, zend = async (m: "post" | "put" | "patch", url: string, data: object = {}) => { const r = await request[m](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await zend("put", "/api/gebruik", { soort: "zelfstandige" });
  await request.post("/api/bestanden/upload", { headers, multipart: { file: { name: LANG, mimeType: "application/pdf", buffer: await aanvraag() } } });

  await page.setViewportSize({ width: 360, height: 740 }); await page.goto("/#deel/tekenen"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const deel = page.locator("[data-deel=tekenen]"), dlg = page.locator("#tekenenDlg"), knop = (n: string) => deel.locator(`[data-doe="${n}"]`), klaar = async () => { await dlg.locator("button.primary").last().click(); await expect(dlg).toBeHidden(); };
  await expect(knop("nieuw")).toBeVisible(); await kiek(page, "leeg"); await knop("waard").click(); await kiek(page, "waard"); await dlg.locator("[data-close]").click(); await knop("nieuw").click(); await kiek(page, "nieuw");
  await dlg.locator('[data-bij="cloud"]').click(); const kies = page.locator("#bijlageDlg"); await kies.getByText("Overeenkomst van opdracht").click(); const verder = kies.locator("button.primary"); if (await verder.isVisible()) await verder.click();
  await expect(deel.locator(".te-stuk h2")).toContainText("Overeenkomst van opdracht"); await kiek(page, "concept");
  // Een naam, een plek op de bladzijde en links aanzetten.
  await deel.locator('[data-mens="0"]').click(); await dlg.locator("[name=naam]").fill("Jan de Vries"); await kiek(page, "persoon"); await klaar(); await knop("opties").click(); await dlg.locator("[name=bericht]").fill("Zoals besproken."); await kiek(page, "opties"); await klaar();
  await knop("plek").click(); const blad = deel.locator(".pd-blad"); await expect(blad.locator("canvas")).toBeVisible({ timeout: 30_000 }); await blad.click({ position: { x: 90, y: 380 } }); await expect(deel.locator(".pd-plek")).toHaveCount(1); await deel.locator(".pd-plek").first().focus(); await page.keyboard.press("ArrowRight"); await kiek(page, "plek");
  const ikOok = await deel.locator("[data-wie]").count(); if (ikOok) { await deel.locator("[data-wie=\"1\"]").click(); await blad.click({ position: { x: 240, y: 380 } }); await expect(deel.locator(".pd-plek")).toHaveCount(2); } await deel.locator('[data-p="klaar"]').click(); await expect(deel.locator(".te-mensen")).toContainText("Tekent op bladzijde 1");
  await knop("aanzetten").click(); await dlg.locator("[name=password]").fill("browser-test-password"); await klaar(); await kiek(page, "klaarzetten"); await knop("klaar").click(); await expect(dlg.locator(".te-code b")).toHaveText(/\d{3} \d{3}/); await kiek(page, "doorgeven");
  const tekst = await dlg.locator("[name=tekst]").inputValue(), code = (await dlg.locator(".te-code b").innerText()).replace(/\D/g, ""); expect(tekst).toContain("Hallo Jan"); expect(tekst).not.toContain(code); await dlg.locator("[data-close]").click(); await kiek(page, "loopt");

  const jan = await browser.newPage({ viewport: { width: 320, height: 640 }, locale: "en-GB" }); await jan.addInitScript(volgLaden); await jan.goto(/http\S+/.exec(tekst)![0].replace(/^https?:\/\/[^/]+/, "")); await jan.locator("[name=wachtwoord]").fill(code); await jan.locator("button").click(); await expect(jan.locator(".pd-blad canvas")).toBeVisible({ timeout: 30_000 }); await kiek(jan, "lezen-en");
  await jan.locator("#lezen .knop").first().click(); await krul(jan); await jan.locator("[name=gelezen]").check(); await kiek(jan, "zetten-en"); await jan.locator("#teken button:not([type])").click(); await expect(jan.locator("#teken")).toHaveCount(0, { timeout: 20_000 }); await kiek(jan, "getekend-en");
  // Het scherm merkt het vanzelf. Daarna teken je zelf.
  if (ikOok) { await expect(deel.locator(".te-mensen")).toContainText("Tekende op", { timeout: 25_000 }); await knop("zelf").click(); await krul(page); await dlg.locator("[type=checkbox]").check(); await kiek(page, "zelf"); await klaar(); }
  await expect(knop("getekend")).toBeVisible({ timeout: 25_000 }); await kiek(page, "ondertekend"); await page.goto("/#deel/tekenen"); await expect(deel.locator(".file-row")).toHaveCount(1); await kiek(page, "lijst");

  expect(fouten).toEqual([]);
});

test("een contract voor een klant maken op de telefoon, van voorbeeldtekst tot pdf", async ({ page, request }) => {
  test.setTimeout(120_000); const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden);
  const { token } = await (await request.post("/__test/reset")).json(), k = await bedrijf(request, token), deel = page.locator("[data-deel=tekenen]"), dlg = page.locator("#tekenenDlg");
  await page.setViewportSize({ width: 360, height: 740 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto(`/#werk/klant/${k.id}/contracten`); await kiek(page, "bij-klant"); await page.locator('[data-doe="laattekenen"]').click(); await dlg.locator('[data-bij="contract"]').click(); await expect(deel.locator("[name=klant_id]")).toHaveValue(k.id);
  // Typ je door terwijl de andere tekst nog onderweg is, dan blijft staan wat je schreef, en ook de plek waar je was.
  let los = () => {}; const wacht = new Promise<void>((r) => { los = r; }); await page.context().route("**/api/tekenen/contract/begin?*", async (r) => { await wacht; await r.continue(); });
  const opdracht = deel.locator("[name=opdracht]"), nieuw = page.waitForResponse("**/api/tekenen/contract/begin?*"); await deel.locator("[name=soort]").selectOption("onderhoud"); await opdracht.fill("De website bijhouden en elke week een back-up maken."); los(); await (await nieuw).finished();
  await expect(deel.locator(".te-contract")).toContainText("Wat doe je steeds?"); await expect(opdracht).toHaveValue("De website bijhouden en elke week een back-up maken."); await expect(opdracht).toBeFocused(); await page.context().unroute("**/api/tekenen/contract/begin?*");
  await deel.locator("[name=bedrag]").fill("€ 50 per maand"); await kiek(page, "contract");
  await deel.locator('[data-c="tekst"]').click(); await kiek(page, "tekst"); await dlg.locator("[data-close]").click(); await deel.locator(".te-contract button.primary").click(); await expect(deel.locator(".te-stuk h2")).toContainText("Onderhoud", { timeout: 20_000 }); await kiek(page, "contract-klaar");
  expect(fouten).toEqual([]);
});
