/** Het zoekscherm zonder zoekwoord: wat je het laatst zocht en opende, alleen op dit apparaat. */
import { test, expect, type Page } from "@playwright/test";

let hoofd: Record<string, string>, map: number;
const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  hoofd = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const post = async (url: string, data: unknown) => { const r = await request.post(url, { headers: hoofd, data }); expect(r.ok()).toBeTruthy(); return r.json(); };
  await post("/__test/faces", {}); await post("/__test/mail", { subject: "Lissabon plannen" });
  await post("/api/contacts", { name: "Hotel Lissabon <img src=x onerror=window.xss=1>", email: "hotel@lissabon.test" });
  map = (await post("/api/bestanden/map", { naam: "Lissabonmap" })).id;
  for (const p of await (await request.get("/api/photos", { headers: hoofd })).json()) await request.patch(`/api/photos/${p.id}`, { headers: hoofd, data: { description: "Lissabon strand" } });
  await inloggen(page);
});
test.afterEach(async ({ page }) => { expect(await page.evaluate(() => (window as any).xss)).toBeUndefined(); expect(fouten).toEqual([]); });
async function inloggen(page: Page) {
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
/** Wat er op dit apparaat onthouden is; het staat er op slot (web/shared/lade.js). */
const onthouden = (page: Page) => page.evaluate(async () => (await import("/shared/lade.js" as string)).haal(`eigen-zoek-${(await (await fetch("/api/me")).json()).user.id}`));
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const lijst = (page: Page) => page.locator("#zoekLijst"), vragen = (page: Page) => lijst(page).locator("[data-recent=vraag]"), geopend = (page: Page) => lijst(page).locator("[data-i]");
const leeg = async (page: Page) => { await naar(page, "vandaag"); await naar(page, "zoeken"); await page.locator("#zoekQ").fill(""); await expect(page.locator("#zoekLijst .zoek-kop [data-kies], #zoekSoorten:not([hidden])")).toHaveCount(0); await page.waitForFunction(() => document.querySelector("#zoekLijst .zoek-recent, #zoekLijst .zoek-onthoud") || !document.querySelector("#zoekUitleg")!.hasAttribute("hidden")); };
async function open(page: Page, soort: string, q = "lissabon") {
  await naar(page, "zoeken"); await page.locator("#zoekQ").fill(q); await lijst(page).locator(`[data-soort=${soort}]`).first().click();
}

for (const [naam, maat] of [["telefoon", { width: 390, height: 780 }], ["computer", { width: 1280, height: 800 }]] as const) test(`${naam}: wat je zocht en opende staat klaar zodra je Zoeken opent`, async ({ page, request }) => {
  await page.setViewportSize(maat); await naar(page, "zoeken");
  await expect(page.locator("#zoekUitleg")).toBeVisible(); await expect(geopend(page)).toHaveCount(0);
  await open(page, "mail"); await expect(page.locator("#reader h2")).toHaveText("Lissabon plannen");
  await open(page, "contacten"); await expect(page.locator("#contactForm input[name=email]")).toHaveValue("hotel@lissabon.test");
  await open(page, "fotos"); await expect(page.locator("#photoDlg")).toBeVisible(); await page.locator("#pvClose").click(); await expect(page.locator("#tab-zoeken")).toBeVisible();
  await open(page, "instellingen", "stille uren"); await expect(page).toHaveURL(/#instellingen\/meldingen$/);
  // Ook na opnieuw laden, het laatste bovenaan, en elk woord één keer.
  await expect.poll(async () => JSON.stringify(await onthouden(page))).toContain("tille uren"); await onthouden(page); await page.reload(); await expect(page.locator("#app")).toBeVisible(); await leeg(page);
  await expect(vragen(page)).toHaveText(["stille uren", "lissabon"]); await expect(geopend(page)).toHaveCount(4); await expect(geopend(page).first()).toContainText("Stille uren"); await expect(page.locator("#zoekUitleg")).toBeHidden();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/recent-${naam}.png` });
  expect(await page.locator("#tab-zoeken").evaluate((el) => el.scrollHeight / el.clientHeight)).toBeLessThanOrEqual(1.05);
  // Het stukje tekst uit een bericht komt niet op het apparaat.
  const staat = JSON.stringify(await onthouden(page)); expect(staat).toContain("Lissabon plannen"); expect(staat).not.toContain('"tekst"');

  await vragen(page).filter({ hasText: "lissabon" }).click(); await expect(page.locator("#zoekQ")).toHaveValue("lissabon"); await expect(lijst(page).locator("[data-soort=mail]")).toBeVisible();
  await page.locator("#zoekQ").fill(""); await expect(vragen(page)).toHaveText(["lissabon", "stille uren"]);
  await geopend(page).filter({ hasText: "Lissabon plannen" }).click(); await expect(page.locator("#reader h2")).toHaveText("Lissabon plannen");
  await leeg(page); await expect(geopend(page).first()).toContainText("Lissabon plannen");
  await geopend(page).filter({ hasText: "strand" }).click(); await expect(page.locator("#pvInfo")).toContainText("Lissabon strand"); await page.goBack(); await expect(page.locator("#tab-zoeken")).toBeVisible();

  // Eén regel weg, en iets dat er niet meer is verdwijnt vanzelf.
  await lijst(page).getByRole("button", { name: "stille uren uit deze lijst halen", exact: true }).click(); await expect(vragen(page)).toHaveText(["lissabon"]);
  await open(page, "bestanden", "lissabonmap"); await leeg(page); await expect(geopend(page).first()).toContainText("Lissabonmap");
  expect((await request.delete(`/api/bestanden/${map}`, { headers: hoofd })).ok()).toBeTruthy();
  await geopend(page).first().click(); await expect(page.locator("#zoekStatus")).toContainText("is er niet meer"); await expect(lijst(page)).not.toContainText("Lissabonmap", { ignoreCase: false }); await expect(page.locator("#tab-zoeken")).toBeVisible();
});

test("wissen, niet meer onthouden, en leeg na uitloggen", async ({ page }) => {
  await open(page, "mail"); await leeg(page); await expect(geopend(page)).toHaveCount(1);
  await lijst(page).getByRole("button", { name: "Lijst wissen" }).click(); await expect(geopend(page)).toHaveCount(0); await expect(page.locator("#zoekUitleg")).toBeVisible();
  await open(page, "mail"); await leeg(page); await lijst(page).getByRole("button", { name: "Niet meer onthouden" }).click();
  await open(page, "mail"); await leeg(page); await expect(geopend(page)).toHaveCount(0);
  await lijst(page).getByRole("button", { name: "Wel onthouden" }).click(); await open(page, "mail"); await leeg(page); await expect(geopend(page)).toHaveCount(1);
  await page.locator("#logout").evaluate((b: HTMLElement) => b.click()); await expect(page.locator("#login")).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("eigen-zoek-")))).toEqual([]); expect(await page.evaluate(() => caches.has("eigen-private-lade"))).toBe(false);
});

test("werk en privé blijven uit elkaar", async ({ page, request }) => {
  await open(page, "mail"); await leeg(page); await expect(geopend(page)).toHaveCount(1);
  const { lijst: omgevingen } = await (await request.post("/api/omgevingen/begin", { headers: hoofd, data: {} })).json(), [prive, werk] = omgevingen.map((o: { id: number }) => o.id);
  const zet = async (id: number) => { await page.evaluate(async (o) => { localStorage.setItem(`eigen-omgeving:${(await (await fetch("/api/me")).json()).user.id}`, String(o)); }, id); await page.reload(); await expect(page.locator("#app")).toBeVisible(); };
  await zet(prive); await open(page, "mail"); await leeg(page); await expect(geopend(page)).toHaveCount(1); await expect(vragen(page)).toHaveCount(1);
  await zet(werk); await leeg(page); await expect(geopend(page)).toHaveCount(0); await expect(vragen(page)).toHaveCount(0);
});

test("iets dat je bewaart terwijl de vorige stand nog wordt opgehaald raakt niet kwijt", async ({ page }) => {
  const [meteen, later] = await page.evaluate(async () => {
    const lade = await import("/shared/lade.js" as string); await lade.haal("proef"); lade.zet("proef", ["a"]);
    const halen = lade.haal("proef"); lade.zet("proef", ["a", "b"]); await halen; const nu = lade.lees("proef"); lade.zet("proef", [...(nu ?? []), "c"]);
    return [nu, await lade.haal("proef")];
  });
  expect(meteen).toEqual(["a", "b"]); expect(later).toEqual(["a", "b", "c"]);
  // Ook als er intussen iets anders bewaard wordt: wat er al stond is dan niet ineens leeg.
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
  expect(await page.evaluate(async () => { const lade = await import("/shared/lade.js" as string), halen = lade.haal("proef"); lade.zet("proef-anders", 1); return halen; })).toEqual(["a", "b", "c"]);
});
