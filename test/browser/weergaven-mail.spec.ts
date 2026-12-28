import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { volgLaden } from "../helpers/kaders.js";
import { kiesWeergave as kies, naar, openOp as open, past } from "./toestel.js";
// Mail: kopjes tussen de berichten, ruim, compact of op één regel, en op de computer een bericht naast de lijst, eronder of over de hele breedte.
let auth: Record<string, string>, errors: string[];
const LANG = "Verzekeringsmaatschappij van de Burgemeester van der Heijden-Oosterhuisstraat";
test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden);
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); await page.setViewportSize({ width: 360, height: 740 });
  for (const [van, subject, dagen] of [["Anna", "Wandelen", 0], [LANG, `Polis ${LANG}`, 0], ["Piet", "Notulen", 100], ["Oma", "Taart", 100], ["Buren", "Sleutel", 900]] as const) expect((await request.post("/__test/mail", { data: { van, subject, tekst: "Het begin van de tekst", op: Date.now() - dagen * 864e5 - 1000 } })).ok()).toBe(true);
});
test.afterEach(() => expect(errors).toEqual([]));
const rij = (page: Page, n: string) => page.locator("#messages li[data-id]", { hasText: n }), koppen = (page: Page) => page.locator("#messages li[data-kop]").evaluateAll((e) => e.map((x) => (x as HTMLElement).dataset.kop));

test("op de telefoon: kopjes, en ruim, compact of op één regel", async ({ page }) => {
  await open(page, "mail"); await expect(rij(page, "Wandelen")).toBeVisible(); const alle = await koppen(page); expect(alle).toHaveLength(3); expect(alle[0]).toBe("Vandaag"); await expect(rij(page, "Notulen")).not.toHaveAttribute("data-kop"); await past(page, "ruim");
  const hoog = async () => (await rij(page, "Notulen").boundingBox())!.height, ruim = await hoog(); await kies(page, "#mailWeergave", "Compact"); const compact = await hoog(); await past(page, "compact");
  await kies(page, "#mailWeergave", "Eén regel"); const regel = await hoog(); await past(page, "één regel"); expect(ruim).toBeGreaterThan(compact); expect(compact).toBeGreaterThan(regel); expect(regel).toBeGreaterThanOrEqual(44);
  await page.reload(); await expect(page.locator("#messages")).toHaveClass(/(^| )regel( |$)/); // dit toestel onthoudt het
  // Tijdens het typen krijgt het zoekveld de ruimte; in wat je vond staan geen kopjes.
  const breed = async () => (await page.locator("#mailQ").boundingBox())!.width, smal = await breed(); await page.locator("#mailQ").focus(); expect(await breed()).toBeGreaterThan(smal + 60); await page.locator("#mailQ").fill("Taart"); await page.keyboard.press("Enter"); await expect(page.locator("#messages li[data-id]")).toHaveCount(1); expect(await koppen(page)).toEqual([]);
  // Achter het tandwiel gaan de kopjes en het rondje uit.
  await naar(page, "instellingen/mailgedrag"); const scherm = page.locator("[data-sec=mailgedrag]"), klaar = scherm.locator("[role=status]"); await scherm.locator("summary", { hasText: "Lijst" }).click(); await past(page, "Instellingen van Mail");
  await scherm.locator("[name=kopjes]").selectOption("geen"); await expect(klaar).toHaveText("Opgeslagen.");
  // Bij de tweede keuze staat "Opgeslagen." er nog van de eerste: wachten tot de cloud hem echt heeft.
  const binnen = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/api/settings/mailgedrag")); await scherm.locator("[name=rondje]").selectOption("nee"); expect((await binnen).ok()).toBe(true); await page.reload(); await naar(page, "mail"); await expect(rij(page, "Sleutel")).toBeVisible(); expect(await koppen(page)).toEqual([]); await expect(page.locator("#messages .ava").first()).toBeHidden(); await past(page, "zonder rondje");
});

test("ga je al naar Mail voor de app weet wie je bent, dan telt je eigen keuze toch", async ({ page }) => {
  expect((await page.request.put("/api/settings/mailgedrag", { headers: auth, data: { rondje: "nee", kopjes: "geen" } })).ok()).toBe(true);
  let door = () => {}; const wacht = new Promise<void>((r) => (door = r)); await page.context().route("**/api/me", async (r) => { await wacht; await r.continue(); });
  await page.context().addCookies([{ name: "session", value: auth.authorization.slice(7), url: ADRES }]); const vraag = page.waitForRequest("**/api/me"); await page.goto("/"); await vraag; await page.evaluate(() => { location.hash = "#mail"; }); await page.waitForTimeout(300); door();
  await expect(rij(page, "Sleutel")).toBeVisible(); expect(await koppen(page)).toEqual([]); await expect(page.locator("#messages .ava").first()).toBeHidden();
});

test("op de computer: naast de lijst, eronder, of over de hele breedte met Terug", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 }); await open(page, "mail"); await kies(page, "#mailWeergave", "Eén regel"); const lijst = page.locator(".list-pane"), lezer = page.locator("#reader"), vak = async (l: ReturnType<Page["locator"]>) => (await l.boundingBox())!;
  const venster = async (leesvenster: string) => { expect((await page.request.put("/api/settings/mailgedrag", { headers: auth, data: { leesvenster } })).ok()).toBe(true); await page.reload(); await expect(page.locator("#tab-mail")).toHaveAttribute("data-venster", leesvenster); };
  await rij(page, "Notulen").click(); await expect(lezer.locator("h2")).toHaveText("Notulen"); expect((await vak(lezer)).x).toBeGreaterThanOrEqual((await vak(lijst)).x + (await vak(lijst)).width - 1); await past(page, "ernaast");
  await venster("onder"); await rij(page, "Notulen").click(); await expect(lezer.locator("h2")).toHaveText("Notulen"); expect((await vak(lezer)).y).toBeGreaterThanOrEqual((await vak(lijst)).y + (await vak(lijst)).height - 1); await expect(rij(page, "Taart").locator(".snip")).toBeVisible(); await past(page, "eronder");
  await venster("uit"); await expect(lezer).toBeHidden(); expect((await vak(lijst)).width).toBeGreaterThan(900); await rij(page, "Notulen").click(); await expect(lezer.locator("h2")).toHaveText("Notulen"); await expect(lijst).toBeHidden(); await past(page, "over de hele breedte");
  await lezer.locator("[data-act=back]").click(); await expect(lijst).toBeVisible(); await expect(rij(page, "Notulen")).toHaveClass(/active/);
});
