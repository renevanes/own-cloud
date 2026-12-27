import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { volgLaden } from "../helpers/kaders.js";
import { klaargezet, kiesWeergave as kies, naar, openOp as open, past } from "./toestel.js";
// Je notities als lijst, compact en als tegels: op een smalle telefoon en op de computer, ook met een afvinklijstje en zonder verbinding.
let auth: Record<string, string>, errors: string[];
test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden);
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); await page.setViewportSize({ width: 360, height: 740 });
  for (const [titel, tekst] of [["Zomerhuis", "Sleutel ligt onder de steen"], ["Boodschappen", "Zaterdag:\n☑ Melk\n☐ Brood\n☐ Kaas"], ["", "Aansprakelijkheidsverzekeringsmaatschappijen vergelijken\nen opzeggen"], ["Auto", ""]] as const) expect((await request.post("/api/notities", { headers: auth, data: { titel, tekst } })).ok()).toBe(true);
});
test.afterEach(() => expect(errors).toEqual([]));
const namen = (page: Page) => page.locator("#noteList b").allTextContents(), rij = (page: Page, n: string) => page.locator("#noteList li", { hasText: n });

test("notities: lijst, compact en tegels, op volgorde en met wat er nog open staat", async ({ page }) => {
  await open(page, "notities"); const lijst = page.locator("#noteList"); await expect(rij(page, "Boodschappen")).toContainText("1 van 3"); await expect(rij(page, "Boodschappen")).toContainText("Zaterdag: Brood, Kaas"); await expect(rij(page, "Boodschappen")).not.toContainText("☐"); await past(page, "lijst");
  // Zoeken, weergave, prullenbak en nieuw staan op één regel.
  const hoog = await page.locator("#noteSearch, #noteWeergave, #notesTrash, #notesNew").evaluateAll((e) => e.map((x) => { const r = x.getBoundingClientRect(); return Math.round(r.top + r.height / 2); })); expect(Math.max(...hoog) - Math.min(...hoog)).toBeLessThan(3);
  await kies(page, "#noteWeergave", "Compact"); await expect(lijst).toHaveAttribute("data-aanzicht", "compact"); await past(page, "compact"); expect((await rij(page, "Zomerhuis").boundingBox())!.height).toBeLessThan(50);
  await kies(page, "#noteWeergave", "Tegels"); await expect(rij(page, "Boodschappen").locator(".nt-regel")).toHaveText(["Zaterdag:", "Melk", "Brood", "Kaas"]); await expect(rij(page, "Boodschappen").locator(".nt-regel.klaar")).toHaveText("Melk"); await past(page, "tegels");
  // Dit toestel onthoudt het; de volgorde kies je op de telefoon bij Hoe Notities werkt.
  await page.reload(); await expect(lijst).toHaveAttribute("data-aanzicht", "tegels"); await page.locator("#kopTandwiel").click(); await page.locator(".settings-sec:not([hidden]) a[href='#instellingen/notitiegedrag']").click();
  const scherm = page.locator("[data-sec=notitiegedrag]"), klaar = scherm.locator("[role=status]"); await scherm.locator("[name=begin]").selectOption("nee"); await expect(klaar).toHaveText("Opgeslagen."); await scherm.locator("summary", { hasText: "Volgorde" }).click(); await scherm.locator("[name=sorteer]").selectOption("titel"); await expect(klaar).toHaveText("Opgeslagen."); await past(page, "Hoe Notities werkt");
  await naar(page, "notities"); await expect.poll(() => namen(page)).toEqual(["Auto", "Boodschappen", "Zomerhuis", "Aansprakelijkheidsverzekeringsmaatschappijen vergelijken"]); await expect(page.locator(".nt-tekst")).toHaveCount(0); await expect(lijst).not.toContainText("Brood");
});

test("tegels op de computer krijgen het hele scherm, tot je er een opent", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 }); await open(page, "notities"); await kies(page, "#noteWeergave", "Tegels"); const breed = async () => (await page.locator(".notes-pane").boundingBox())!.width; await expect.poll(breed).toBeGreaterThan(1000); await past(page, "tegels");
  await rij(page, "Zomerhuis").click(); await expect(page.locator("#noteText")).toHaveValue("Sleutel ligt onder de steen"); expect(await breed()).toBeLessThan(400); await expect(rij(page, "Zomerhuis").locator(".file-row")).toHaveClass(/open/); await past(page, "tegel open");
  await page.locator("#noteClose").click(); await expect.poll(breed).toBeGreaterThan(1000);
  await page.locator("#noteSort").selectOption("titel"); await expect.poll(async () => (await namen(page))[0]).toBe("Auto"); await kies(page, "#noteWeergave", "Lijst"); await expect(page.locator("#noteNone")).toBeVisible();
});

test("notities op titel zetten en erbij schrijven lukt ook zonder verbinding", async ({ page }) => {
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await page.setViewportSize({ width: 1200, height: 800 }); await open(page, "notities"); await klaargezet(page);
  await page.request.post("/__test/storing", { data: { soort: "fout" } });
  try {
    await page.locator("#noteSort").selectOption("titel"); await expect.poll(async () => (await namen(page)).slice(0, 3)).toEqual(["Auto", "Boodschappen", "Zomerhuis"]);
    await page.locator("#notesNew").click(); await page.locator("#noteTitle").fill("Badkamer"); await page.locator("#noteText").fill("☐ Kraan\n☑ Tegels"); await page.locator("#noteTitle").focus(); await expect(rij(page, "Badkamer")).toContainText("1 van 2"); expect((await namen(page)).slice(0, 3)).toEqual(["Auto", "Badkamer", "Boodschappen"]);
  } finally { await page.request.post("/__test/storing", { data: { soort: "" } }); }
});
