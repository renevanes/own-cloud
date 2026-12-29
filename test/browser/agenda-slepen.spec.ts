import { test, expect, type Locator, type Page } from "@playwright/test";

const errors: string[] = [];
const dag = (n: number, u: number, m = 0) => new Date(2027, 2, 1 + n, u, m).getTime(); // maandag 1 maart 2027
async function klaar(page: Page, request: any, width: number, afspraken: object[], balk = true) {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install({ time: new Date(2027, 2, 3, 12) });
  await request.post("/__test/reset"); await page.setViewportSize({ width, height: 800 }); await page.goto("/");
  await page.evaluate(async (lijst) => {
    const post = (u: string, b: object) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    await post("/api/login", { password: "browser-test-password" }); for (const a of lijst) await post("/api/events", a); localStorage.setItem("agenda-weergave", "week");
  }, afspraken);
  await page.goto("/#agenda"); await page.reload(); await expect(page.locator(".week-kolom")).toHaveCount(7);
  // De regel over problemen met de cloud komt iets later en schuift de week omlaag; daarna pas meten waar iets staat.
  if (balk) await expect(page.locator("#healthBanner")).not.toHaveAttribute("hidden");
}
const alles = (page: Page) => page.evaluate(async () => (await (await fetch(`/api/events?from=${new Date(2027, 2, 1).getTime()}&to=${new Date(2027, 2, 15).getTime()}`)).json()).map((e: any) => [e.title, e.occurrence_start, e.occurrence_end])) as Promise<[string, number, number][]>;
/** Na elke wijziging tekent de week zich opnieuw. Een afspraak die net vervangen wordt heeft dan heel even geen plek: meet opnieuw. */
async function plek(el: Locator) { let b: Awaited<ReturnType<Locator["boundingBox"]>> = null; await expect.poll(async () => (b = await el.boundingBox())).not.toBeNull(); return b! as { x: number; y: number; width: number; height: number }; }
/** Sleept met de muis `dagen` kolommen en `min` minuten; `onder` pakt de onderrand. */
async function sleep(page: Page, titel: string, dagen: number, min: number, onder = false) {
  const el = page.locator(".week-kolom .week-ev", { hasText: titel }).first(), b = await plek(el), k = await plek(page.locator(".week-kolom").first());
  const x = b.x + b.width / 2, y = onder ? b.y + b.height - 3 : b.y + 10;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 8, y + 2, { steps: 3 }); await page.mouse.move(x + dagen * k.width, y + min / 1440 * k.height, { steps: 6 });
  await expect(page.locator(".week-ev.schim")).toHaveCount(1); await page.mouse.up();
}

test("met de muis: verplaatsen, terugzetten, langer maken, een reeks en Escape", async ({ page, request }) => {
  await klaar(page, request, 1280, [{ title: "Tandarts", start: dag(1, 10), end: dag(1, 11) }, { title: "Zwemles", start: dag(0, 13), end: dag(0, 14), rrule: "FREQ=DAILY;COUNT=3", tz: "Europe/Amsterdam" }]);
  await sleep(page, "Tandarts", 2, 90); const meld = page.locator("#melding"); await expect(meld).toContainText("Tandarts staat nu op donderdag 4 maart om 11:30");
  expect((await alles(page)).find((e) => e[0] === "Tandarts")).toEqual(["Tandarts", dag(3, 11, 30), dag(3, 12, 30)]); await expect(page.locator("#eventDlg")).toBeHidden(); await expect(page.locator(".schim")).toHaveCount(0);
  await meld.getByRole("button").click(); await expect(async () => expect((await alles(page)).find((e) => e[0] === "Tandarts")![1]).toBe(dag(1, 10))).toPass();
  await expect(page.locator(".week-kolom").nth(1).locator(".week-ev", { hasText: "Tandarts" })).toBeVisible();
  await sleep(page, "Tandarts", 0, 45, true); await expect(meld).toContainText("duurt nu tot 11:45"); expect((await alles(page)).find((e) => e[0] === "Tandarts")).toEqual(["Tandarts", dag(1, 10), dag(1, 11, 45)]);
  // Een reeks: Annuleren doet niets, alleen deze keer verandert er één.
  const vraag = page.locator("#reeksDlg"); await sleep(page, "Zwemles", 0, 60); await vraag.getByRole("button", { name: "Annuleren" }).click(); await expect(page.locator(".schim")).toHaveCount(0);
  await sleep(page, "Zwemles", 0, 60); await vraag.getByRole("button", { name: "Alleen deze keer" }).click(); await expect(meld).toContainText("Zwemles staat nu op");
  expect((await alles(page)).filter((e) => e[0] === "Zwemles").map((e) => e[1])).toEqual([dag(0, 14), dag(1, 13), dag(2, 13)]);
  // Escape breekt af, en een gewone klik opent nog steeds de afspraak.
  const b = await plek(page.locator(".week-ev", { hasText: "Tandarts" })); await page.mouse.move(b.x + 20, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + 300, b.y + 60, { steps: 4 }); await page.keyboard.press("Escape"); await page.mouse.up();
  await expect(page.locator(".schim")).toHaveCount(0); expect((await alles(page)).find((e) => e[0] === "Tandarts")![1]).toBe(dag(1, 10));
  await page.clock.runFor(200); await page.locator(".week-ev", { hasText: "Tandarts" }).click(); await expect(page.locator("#eventDlg")).toBeVisible(); expect(errors).toEqual([]);
});

test.describe("met je vinger", () => {
  test.use({ hasTouch: true });
  test("even vasthouden en slepen verplaatst; vegen bladert gewoon", async ({ page, request }) => {
    await klaar(page, request, 390, [{ title: "Kapper", start: dag(1, 10), end: dag(1, 11) }]);
    const cdp = await page.context().newCDPSession(page), raak = (type: string, x?: number, y?: number) => cdp.send("Input.dispatchTouchEvent", { type: type as any, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
    const ev = page.locator(".week-ev", { hasText: "Kapper" }), b = await plek(ev), k = await plek(page.locator(".week-kolom").first()), x = b.x + b.width / 2, y = b.y + 12;
    await raak("touchStart", x, y); await page.clock.runFor(500); await expect(page.locator(".schim")).toHaveCount(1); const boven = await page.locator(".week-uren").evaluate((el) => el.scrollTop);
    for (let i = 1; i <= 6; i++) await raak("touchMove", x + i * k.width * 3 / 6, y + i * 20 / 6 * 2.2); await raak("touchEnd");
    await expect(page.locator("#melding")).toContainText("Kapper staat nu op vrijdag 5 maart om 11:00"); expect((await alles(page))[0][1]).toBe(dag(4, 11));
    expect(await page.locator(".week-uren").evaluate((el) => el.scrollTop)).toBe(boven); await expect(page.locator("#calTitle")).toContainText("1 – 7"); await expect(page.locator("#eventDlg")).toBeHidden();
    await page.clock.runFor(200); await raak("touchStart", 300, 400); for (let i = 1; i <= 5; i++) await raak("touchMove", 300 - i * 40, 400); await raak("touchEnd"); await expect(page.locator("#calTitle")).toContainText("8 – 14"); expect(errors).toEqual([]);
  });
});

for (const width of [390, 1280]) test(`de agenda afdrukken (${width})`, async ({ page, request }) => {
  await klaar(page, request, width, [{ title: "Tandarts", start: dag(1, 10), end: dag(1, 11), location: "Dorp" }]);
  await page.evaluate(() => { (window as any).gedrukt = []; new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n: any) => { if (n.id === "afdrukvel") (window as any).gedrukt.push(n.srcdoc); }))).observe(document.body, { childList: true }); });
  if (width < 900) { await expect(page.locator("#calPrint")).toBeHidden(); await page.locator("#calMode").click(); await page.locator("#agendaWeergaveDlg [data-weergave=maand]").click(); await page.locator("#dayList [data-agendas]").click(); await page.locator("#gezinDlg [data-afdruk]").click(); } else await page.locator("#calPrint").click();
  const dlg = page.locator("#agendaAfdrukDlg"); await expect(dlg.locator("[data-soort]").first()).toContainText(width < 900 ? "maart 2027" : "Week 9"); await dlg.locator("[data-soort=maand]").click(); await expect(dlg).toBeHidden();
  const vel = await page.evaluate(() => (window as any).gedrukt[0] as string); expect(vel).toContain("<h1>maart 2027"); expect(vel).toContain("Tandarts"); expect(vel).toContain("size:A4 landscape");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});

test.describe("met nagebootste gezondheid", () => {
  test.use({ serviceWorkers: "block" }); // die haalt de gezondheid soms zelf op, en slaat dan het nagebootste antwoord over
  test("de regel over problemen schuift de agenda niet weg terwijl je sleept", async ({ page, request }) => {
    let fail = 0; await page.route("**/api/health", async (route) => { const r = await route.fetch(), j = await r.json(); await route.fulfill({ response: r, json: { ...j, summary: { ...j.summary, fail } } }); });
    const eerste = page.waitForResponse("**/api/health"); await klaar(page, request, 1280, [{ title: "Tandarts", start: dag(1, 10), end: dag(1, 11) }], false);
    await eerste; // anders loopt die vraag op een drukke machine nog als de volgende begint, en is hij soms onderweg als de proef al klaar is
    const balk = page.locator("#healthBanner"), ev = page.locator(".week-ev", { hasText: "Tandarts" }), b = (await ev.boundingBox())!, k = (await page.locator(".week-kolom").first().boundingBox())!, x = b.x + 20, y = b.y + 10;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 8, y + 2, { steps: 3 }); await expect(page.locator(".schim")).toHaveCount(1);
    fail = 1; const gekeken = page.waitForResponse("**/api/health"); await page.clock.runFor(5 * 60_000); await gekeken; await expect(balk).toBeHidden();
    await page.mouse.move(x + 2 * k.width, y + 90 / 1440 * k.height, { steps: 6 }); await expect(balk).toBeHidden(); await page.mouse.up();
    await expect(page.locator("#melding")).toContainText("Tandarts staat nu op donderdag 4 maart om 11:30");
    await expect(async () => { await page.clock.runFor(1000); await expect(balk).toBeVisible({ timeout: 200 }); }).toPass(); expect(errors).toEqual([]);
  });
});
