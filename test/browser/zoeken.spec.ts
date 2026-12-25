import { test, expect, type Page } from "@playwright/test";

const u = 36e5;
let hoofd: Record<string, string>;
test.beforeEach(async ({ request, page }) => {
  const reset = await request.post("/__test/reset"); hoofd = { authorization: `Bearer ${(await reset.json()).token}` };
  await request.post("/__test/faces");
  const post = async (url: string, data: unknown) => { const r = await request.post(url, { headers: hoofd, data }); expect(r.ok()).toBeTruthy(); return r.json(); };
  await post("/__test/mail", { subject: "Lissabon plannen" });
  const start = Date.now() + 40 * 864e5;
  for (let i = 0; i < 9; i++) await post("/api/events", { title: `Lissabon dag ${i + 1}`, start: start + i * 864e5, end: start + i * 864e5 + u });
  await post("/api/contacts", { name: "Hotel Lissabon <img src=x onerror=window.xss=1>", email: "hotel@lissabon.test" });
  const map = await post("/api/bestanden/map", { naam: "Reizen" }); await post("/api/bestanden/map", { naam: "Lissabon", map: map.id });
  await request.post(`/api/bestanden/upload?map=${map.id}`, { headers: hoofd, multipart: { file: { name: "lissabon-tickets.txt", mimeType: "text/plain", buffer: Buffer.from("stoel 12A") } } });
  for (const p of await (await request.get("/api/photos", { headers: hoofd })).json()) await request.patch(`/api/photos/${p.id}`, { headers: hoofd, data: { description: "Lissabon strand" } });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
const regel = (page: Page, soort: string, tekst: string) => page.locator(`#zoekLijst [data-soort=${soort}]`, { hasText: tekst });

test("telefoon: één zoekbalk vindt alles, elk resultaat opent op zijn plek en terug brengt je bij de resultaten", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator("#zoekKnop").click(); await expect(page.locator("#zoekQ")).toBeFocused();
  await page.locator("#zoekQ").fill("lissabon");
  for (const kop of ["Contacten", "Mail", "Agenda", "Bestanden", "Foto's"]) await expect(page.locator("#zoekLijst h3", { hasText: kop })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tel.png` });
  // Alles samen past in ongeveer één scherm.
  expect(await page.locator("#tab-zoeken").evaluate((el) => el.scrollHeight / el.clientHeight)).toBeLessThan(1.3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await regel(page, "mail", "Lissabon plannen").click(); await expect(page.locator("#reader h2")).toHaveText("Lissabon plannen");
  await page.locator("#reader [data-act=back]").click(); await expect(page.locator("#tab-zoeken")).toBeVisible(); await expect(page.locator("#zoekQ")).toHaveValue("lissabon");

  await regel(page, "agenda", "Lissabon dag 1").click(); await expect(page.locator("#eventForm input[name=title]")).toHaveValue("Lissabon dag 1");
  await page.goBack(); await expect(page.locator("#eventDlg")).toBeHidden(); await expect(page.locator("#dayList")).toContainText("Lissabon dag 1");
  await page.goBack(); await expect(page.locator("#tab-zoeken")).toBeVisible();

  await regel(page, "contacten", "Hotel Lissabon").click(); await expect(page.locator("#contactForm input[name=email]")).toHaveValue("hotel@lissabon.test");
  await page.goBack(); await expect(page.locator("#tab-zoeken")).toBeVisible();

  await page.locator("#zoekSoorten [data-kies=bestanden]").click(); await regel(page, "bestanden", "lissabon-tickets.txt").click();
  await expect(page.locator("#fileViewer")).toContainText("stoel 12A"); await page.locator("#fileViewer [data-shut]").click();
  await expect(page.locator("#filesTitle")).toHaveText("Reizen"); await page.goBack(); await expect(page.locator("#tab-zoeken")).toBeVisible();

  await page.locator("#zoekSoorten [data-kies=fotos]").click(); await expect(page.locator(".zoek-foto")).toHaveCount(3);
  await page.locator(".zoek-foto").first().click(); await expect(page.locator("#pvInfo")).toContainText("Lissabon strand"); await page.locator("#pvNext").click();
  await page.goBack(); await expect(page.locator("#photoDlg")).toBeHidden(); await expect(page.locator("#tab-zoeken")).toBeVisible();
  await page.locator(".zoek-foto").first().click(); await page.locator("#pvClose").click(); await expect(page.locator("#tab-zoeken")).toBeVisible();

  // Alles van één onderdeel gaat per bladzijde.
  await page.locator("#zoekSoorten [data-kies=agenda]").click(); await expect(page.locator("#zoekPager")).toContainText("1 van 2");
  await page.locator('#zoekPager [data-blad="1"]').click(); await expect(regel(page, "agenda", "Lissabon dag 9")).toBeVisible();
  await page.locator("#zoekQ").fill("bestaatniet"); await expect(page.locator("#zoekStatus")).toContainText("Niets gevonden");
  expect(await page.evaluate(() => (window as any).xss)).toBeUndefined(); expect(errors).toEqual([]);
});

test("computer: zoeken staat in de balk en opent met Ctrl+K", async ({ page }) => {
  await page.keyboard.press("Control+k"); await expect(page.locator("#zoekQ")).toBeFocused();
  await expect(page.locator(".tabs [data-tab=zoeken]")).toHaveClass(/active/);
  await page.locator("#zoekQ").fill("lissabon"); await expect(regel(page, "mail", "Lissabon plannen")).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pc.png` });
  await regel(page, "bestanden", "Lissabon").first().click(); await expect(page.locator("#filesTitle")).toHaveText("Lissabon");
  await page.goBack(); await expect(regel(page, "mail", "Lissabon plannen")).toBeVisible();
  await page.goBack(); await expect(page.locator("#tab-vandaag")).toBeVisible();
});

test("een album openen vanuit zoeken en vanuit een melding", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const album = (await (await request.post("/api/albums", { headers: hoofd, data: { name: "Portugal 2026" } })).json()).id, fotos = await (await request.get("/api/photos", { headers: hoofd })).json();
  expect((await request.post(`/api/albums/${album}/photos`, { headers: hoofd, data: { photo_ids: [fotos[0].id] } })).ok()).toBeTruthy();
  await page.locator("#zoekKnop").click(); await page.locator("#zoekQ").fill("portugal");
  await expect(regel(page, "albums", "Portugal 2026")).toContainText("1 foto"); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/album-zoeken.png` });
  await regel(page, "albums", "Portugal 2026").click();
  await expect(page.locator("#albumBar h2")).toContainText("Portugal 2026"); await expect(page.locator("#photoGrid .ph")).toHaveCount(1); expect(page.url()).toMatch(/#fotos$/);
  await page.locator('[data-album="terug"]').click(); await expect(page.locator("#photoGrid .ph")).toHaveCount(fotos.length);
  await page.goBack(); await expect(page.locator("#tab-zoeken")).toBeVisible();
  // Zo komt een tik op een melding binnen; de foto's zijn dan al eens geladen.
  await page.goto(`/#meldingen/fotos/album/${album}`); await expect(page.locator("#albumBar h2")).toContainText("Portugal 2026"); await expect(page.locator("#photoGrid .ph")).toHaveCount(1);
  await page.goto("/#fotos/album/999999"); await expect(page.locator("#photoGrid .ph")).toHaveCount(fotos.length); await expect(page.getByText("Dit album is er niet meer.")).toBeVisible();
});
