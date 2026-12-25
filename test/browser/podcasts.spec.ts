import { test, expect } from "@playwright/test";
let headers: { authorization: string }, basis: string;
test.beforeEach(async ({ request, page }) => {
  headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; ({ basis } = await (await request.post("/__test/luisteren")).json());
  await request.put("/api/uitbreidingen/podcasts", { headers, data: { aan: true } });
  await page.route("https://beeld.test/*", (r) => r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#a33"/></svg>' }));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
const ga = (page: any, sub: string) => page.evaluate((s: string) => { location.hash = `deel/podcasts/${s}`; }, sub);
const stand = async (request: any) => (await (await request.get("/__test/podcaststand")).json())[0];
const kort = (page: any) => page.evaluate(() => { const t = document.querySelector("#tab-deel")!; return t.scrollHeight - t.clientHeight; });

test("podcast zoeken, volgen en luisteren; de speler blijft als je weggaat en je plek blijft bewaard", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await ga(page, "ontdekken"); await expect(page.locator("[data-feed]")).toHaveCount(6); await page.locator("[data-volg]").first().click(); await expect(page.locator(".pod-hier")).toHaveCount(1);
  await ga(page, ""); await expect(page.locator("[data-aflevering]")).toHaveCount(1); await page.locator("[data-speel]").click();
  await expect(page.locator("#spelerBalk")).toContainText("Waarom de zee zout is"); await expect(page.locator('#spelerBalk [data-doe="speel"]')).toHaveAttribute("aria-label", "Pauzeren");
  await page.locator(".speler-open").click(); await expect(page.locator("#spelerDlg [data-plek]")).toHaveText("0:02");
  // Reclame (20 tot 40 seconden) slaat hij over, maar niet als je er zelf heen gaat.
  await page.locator("[name=plek]").fill("19"); await expect(page.locator("#spelerDlg [data-plek]")).toHaveText(/^0:4\d$/); await expect(page.locator("#spelerDlg [data-hoofdstuk]")).toHaveText("Het gesprek");
  await page.locator("[name=plek]").fill("25"); await page.waitForTimeout(600); await expect(page.locator("#spelerDlg [data-plek]")).toHaveText(/^0:2\d$/);
  await page.locator("[name=snelheid]").selectOption("1.5"); await page.goBack(); await expect(page.locator("#spelerDlg")).toBeHidden(); await expect(page).toHaveURL(/podcasts\/$/);
  await page.locator('.tabs [data-tab="vandaag"]').click(); await expect(page.locator("#spelerBalk")).toBeVisible();
  await page.locator('#spelerBalk [data-doe="speel"]').click(); await expect.poll(async () => (await stand(request))?.plek).toBeGreaterThan(24);
  // Helemaal opnieuw openen: hij staat bij Verder, met de snelheid die je koos.
  await page.reload(); await ga(page, ""); await expect(page.locator('[data-lijst="verder"]')).toHaveAttribute("aria-pressed", "true"); await page.locator("[data-aflevering]").click(); await expect(page.locator("[data-speel]")).toHaveText("Verder luisteren");
  await page.locator("[data-speel]").click(); await page.locator(".speler-open").click(); await expect(page.locator("#spelerDlg [data-plek]")).toHaveText(/^0:[23]\d$/); await expect(page.locator("[name=snelheid]")).toHaveValue("1.5");
  // Klaar: daarna komt vanzelf de volgende van deze podcast.
  await page.locator("[name=plek]").fill("88"); await expect(page.locator("#spelerDlg h2")).toHaveText("Een dag zonder klok (23)", { timeout: 8000 }); expect((await (await request.get("/__test/podcaststand")).json()).some((s: any) => s.klaar)).toBe(true);
  expect(fouten).toEqual([]);
});

test("een aflevering op je toestel speelt zonder verbinding, en uitloggen wist hem", async ({ page, request, context }) => {
  const { id } = await (await request.post("/api/podcasts", { headers, data: { feed: `${basis}/feed/1` } })).json();
  await page.evaluate(() => navigator.serviceWorker.ready); await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await ga(page, `p${id}`); expect(await kort(page)).toBeLessThan(60); await page.locator("[data-aflevering]").first().click(); await page.locator('[data-doe="bewaar"]').click(); await expect(page.locator('[data-doe="bewaar"]')).toHaveText("Op dit toestel");
  await context.setOffline(true); await ga(page, ""); await expect(page.locator('[data-deel="bewaard"]')).toHaveAttribute("aria-current", "page"); await page.locator("[data-speel]").click(); await page.locator(".speler-open").click();
  await expect(page.locator("#spelerDlg [data-plek]")).toHaveText("0:04"); await page.goBack(); await page.locator('#spelerBalk [data-doe="speel"]').click(); await page.waitForTimeout(300); expect(await stand(request)).toBeUndefined();
  await context.setOffline(false); await expect.poll(async () => (await stand(request))?.plek).toBeGreaterThan(3);
  await page.evaluate(() => document.querySelector<HTMLButtonElement>("#logout")!.click()); await expect(page.locator("#loginForm")).toBeVisible(); expect(await page.evaluate(() => caches.keys())).not.toContain("eigen-private-podcasts");
});

test("in slaap gevallen: wat daarna afliep kun je terugzetten; volume en het losse venster", async ({ page }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(() => { const A = window.Audio; (window as any).Audio = function () { return ((window as any).geluid = new A()); }; }); await page.reload();
  await ga(page, "ontdekken"); await page.locator("[data-volg]").first().click(); await expect(page.locator(".pod-hier")).toHaveCount(1); await ga(page, ""); await page.locator("[data-speel]").click(); await page.locator(".speler-open").click();
  await page.locator("[name=volume]").fill("50"); expect(await page.evaluate(() => (window as any).geluid.volume)).toBeCloseTo(0.25);
  if (await page.locator('[data-doe="los"]').count()) { const p = page.context().waitForEvent("page"); await page.locator('[data-doe="los"]').click(); const v = await p; await expect.poll(() => v.locator(".hoes").evaluate((h) => h.getBoundingClientRect().width)).toBe(48); await expect(v.locator("b")).toContainText("Waarom de zee"); await v.locator('[data-doe="speel"]').click(); await expect(page.locator('#spelerBalk [data-doe="speel"]')).toHaveAttribute("aria-label", "Afspelen"); if (process.env.FOTO) await v.screenshot({ path: `${process.env.FOTO}/los.png` }); await v.locator('[data-doe="speel"]').click(); await v.close(); await page.locator(".speler-open").click(); }
  await page.locator("[name=slaap]").selectOption("eind"); if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/pod-speler.png` }); await page.locator("[name=plek]").fill("60"); await expect(page.locator("#spelerDlg [data-plek]")).toHaveText(/^1:0\d$/);
  // Zes minuten later, zonder dat je iets aanraakte, is hij afgelopen.
  await page.evaluate(() => { const nu = Date.now; Date.now = () => nu() + 6 * 60_000; (window as any).geluid.currentTime = 88; }); await expect(page.locator("#spelerBalk")).toBeHidden({ timeout: 8000 });
  await page.locator('[data-lijst="gemist"]').click(); await expect(page.locator("li", { has: page.locator("[data-terugzetten]") })).toContainText("Je was wakker tot 1:00"); if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/gemist.png` });
  await page.locator("[data-terugzetten]").click(); await expect(page.locator('[data-lijst="gemist"]')).toHaveCount(0); await expect(page.locator('[data-lijst="verder"]')).toHaveAttribute("aria-pressed", "true"); await expect(page.locator("[data-aflevering]")).toContainText("Waarom de zee"); expect(fouten).toEqual([]);
});
