import { test, expect, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { openOp, past } from "./toestel.js";
// Een thema kiezen en aanpassen: meteen te zien, op elk toestel hetzelfde, en ook in de schermen buiten de webapp.

let kop: { authorization: string }; const fouten: string[] = [];
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const waarde = (page: Page, token: string) => page.evaluate((t) => getComputedStyle(document.documentElement).getPropertyValue(t).trim(), token);
const klapUit = async (page: Page, naam = "Zelf aanpassen") => { const dicht = page.locator("details.fold:not([open]) > summary:visible", { hasText: naam }); if (await dicht.count()) await dicht.click(); };
const kies = async (page: Page, id: string) => { await klapUit(page, "Thema"); await page.locator(`[data-kies=${id}]`).click(); await expect(page.locator(`[data-kies=${id}]`)).toHaveAttribute("aria-pressed", "true"); await expect(page.locator("main .form-msg:visible")).toHaveText("Opgeslagen."); };
const vanCloud = async (page: Page) => (await (await page.request.get("/api/me", { headers: kop })).json()).user.thema;
const GROEN = "#0c6b4e", ZEE = "#0b6394";

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: "light" });
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
});
test.afterEach(async ({ request }) => { await request.delete("/api/huisstijl", { headers: kop }); expect(fouten).toEqual([]); });

test("een thema kiezen: meteen te zien, na opnieuw openen, op een ander toestel en in de Kluis", async ({ page, browser, baseURL }) => {
  await openOp(page, "instellingen/uiterlijk"); await page.locator('a[href="#instellingen/thema"]:visible').click();
  await expect(page.locator("[data-kies]")).toHaveCount(9); await expect(page.locator("[data-kies=standaard]")).toHaveAttribute("aria-pressed", "true"); expect(await waarde(page, "--accent")).toBe(GROEN);
  await foto(page, "thema-begin"); await kies(page, "zee"); expect(await waarde(page, "--accent")).toBe(ZEE); await foto(page, "thema-zee");
  // Bij het openen staat de kleur er al voordat de app geladen is: het inlogscherm en de kleur van de balk doen ook mee.
  await page.context().route("**/app.js", (r) => r.abort()); await page.reload(); expect(await waarde(page, "--accent")).toBe(ZEE); await expect(page.locator("meta[name=theme-color]")).toHaveAttribute("content", await waarde(page, "--bg")); await page.context().unroute("**/app.js");
  await page.goto("/kluis/"); expect(await waarde(page, "--accent")).toBe(ZEE);
  const ander = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, colorScheme: "light" }), pc = await ander.newPage();
  await openOp(pc, "instellingen/thema"); await expect(pc.locator("[data-kies=zee]")).toHaveAttribute("aria-pressed", "true"); expect(await waarde(pc, "--accent")).toBe(ZEE); await foto(pc, "thema-computer"); await ander.close();
});

test("licht en donker horen bij het toestel, en elk thema heeft ze allebei", async ({ page }) => {
  await openOp(page, "instellingen/thema"); await kies(page, "zand"); const licht = await waarde(page, "--bg");
  await page.locator("[name=licht][value=donker]").check(); const donker = await waarde(page, "--bg"); expect(donker).not.toBe(licht); await expect(page.locator("html")).toHaveAttribute("data-thema", "donker"); await foto(page, "thema-donker");
  await page.locator("[name=licht][value=auto]").check(); expect(await waarde(page, "--bg")).toBe(licht);
  await page.emulateMedia({ colorScheme: "dark" }); await expect.poll(() => waarde(page, "--bg")).toBe(donker);
  expect(await vanCloud(page)).toEqual({ thema: "zand" });
});

test("zelf aanpassen, alleen op dit apparaat, en terug naar standaard", async ({ page }) => {
  await page.addInitScript(volgLaden); await openOp(page, "instellingen/thema"); await kies(page, "zee"); await klapUit(page);
  await page.locator('[data-kleur="#6741d9"]').click(); await expect.poll(() => waarde(page, "--accent")).toBe("#6741d9");
  await page.locator("select[name=hoeken]:visible").selectOption("recht"); await expect.poll(() => waarde(page, "--radius")).toBe("3px");
  await page.locator("select[name=letter]:visible").selectOption("schreef"); await expect.poll(() => waarde(page, "--font")).toContain("Source Serif 4");
  expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "Source Serif 4"'); })).toBe(true);
  await foto(page, "thema-aangepast"); await past(page, "aangepast");
  await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", kleur: "#6741d9", hoeken: "recht", letter: "schreef" });
  // Alleen hier iets anders: je account blijft zoals het is, en zonder vinkje is alles terug.
  await page.locator("[name=hier]").check(); await kies(page, "bos"); expect(await waarde(page, "--accent")).not.toBe("#6741d9"); await page.reload(); await expect(page.locator("[data-kies=bos]")).toHaveAttribute("aria-pressed", "true");
  expect(await vanCloud(page)).toEqual({ thema: "zee", kleur: "#6741d9", hoeken: "recht", letter: "schreef" });
  await page.locator("[name=hier]").uncheck(); await expect(page.locator("[data-kies=zee]")).toHaveAttribute("aria-pressed", "true"); expect(await waarde(page, "--accent")).toBe("#6741d9");
  await page.locator("[data-standaard]").click(); await expect.poll(() => waarde(page, "--accent")).toBe(GROEN); await expect.poll(() => vanCloud(page)).toBeUndefined();
  await page.getByRole("button", { name: "Ongedaan maken" }).click(); await expect.poll(() => waarde(page, "--accent")).toBe("#6741d9");
});

test("lukt bewaren niet, dan staat het oude thema er weer", async ({ page }) => {
  await openOp(page, "instellingen/thema"); await kies(page, "bes"); const oud = await waarde(page, "--accent");
  await page.context().route("**/api/settings/thema", (r) => r.fulfill({ status: 500, json: { error: "Het lukt nu niet" } }));
  await page.locator("[data-kies=inkt]").click(); await expect(page.getByText("Het lukt nu niet")).toBeVisible(); await expect(page.locator("[data-kies=bes]")).toHaveAttribute("aria-pressed", "true"); expect(await waarde(page, "--accent")).toBe(oud);
});

test("de kleur van de cloud en een vastgezet thema", async ({ page, request }) => {
  await request.put("/api/huisstijl", { headers: kop, data: { naam: "Bakkerij Jansen", kleur: "#b02a6b" } });
  await openOp(page, "instellingen/thema"); expect(await waarde(page, "--accent")).toBe("#b02a6b");
  await kies(page, "zee"); expect(await waarde(page, "--accent")).toBe(ZEE); await expect(page.locator(".kop-naam small")).toContainText("Bakkerij Jansen");
  await klapUit(page); await page.locator("[data-kleur=huis]").click(); await expect.poll(() => waarde(page, "--accent")).toBe("#b02a6b"); await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", kleur: "huis" });
  expect((await request.put("/api/beleid", { headers: kop, data: { id: "thema", stand: "verplicht", waarde: "lavendel" } })).ok()).toBe(true);
  await page.reload(); await expect(page.locator("main .note:visible")).toHaveText("De eigenaar van de cloud heeft het thema voor je gekozen."); await expect(page.locator("[data-kies]")).toHaveCount(0); expect(await waarde(page, "--accent")).toBe("#6a45cf");
  await expect(page.locator("[name=licht]")).toHaveCount(3); await foto(page, "thema-vast");
});

test("de Android-app krijgt de kleuren mee, en niets als alles standaard is", async ({ page }) => {
  await page.addInitScript(() => { const w = window as any; w.gekregen = []; w.EigenPhone = { info: () => "null", thema: (t: string) => w.gekregen.push(t) }; });
  const laatste = () => page.evaluate(() => (window as any).gekregen.at(-1));
  await openOp(page, "instellingen/thema"); expect(await laatste()).toBe("");
  await kies(page, "zee"); const t = JSON.parse(await laatste()); expect([t.stand, t.licht["--accent"]]).toEqual(["auto", ZEE]); expect(t.donker["--bg"]).not.toBe(t.licht["--bg"]); expect(t.skin).toBeUndefined();
  // Precies wat ThemaRegel.java doorlaat: een kleur, een maat of een lettertype.
  for (const soort of [t.licht, t.donker]) for (const [naam, w] of Object.entries<string>(soort)) { expect(naam).toMatch(/^--[a-z]{2,8}(-[a-z]{1,8})?$/); if (naam !== "--font") expect(w).toMatch(/^(#[0-9a-f]{3}|#[0-9a-f]{6}|\d{1,2}px)$/i); }
  expect(await waarde(page, "--accent")).toBe(ZEE); // het uitlezen van donker laat het scherm met rust
  await page.locator("[name=licht][value=donker]").check(); expect(JSON.parse(await laatste()).stand).toBe("donker"); await page.locator("[name=licht][value=auto]").check();
  await page.locator("[data-standaard]").click(); await expect.poll(laatste).toBe("");
});
