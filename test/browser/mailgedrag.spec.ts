import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { antwoord, bewaard } from "./toestel.js";

/** Mail zoals jij het kiest: het scherm Hoe Mail werkt, en wat er dan verandert. */
let kop: Record<string, string>;
const zet = (page: Page, data: object) => page.request.put("/api/settings/mailgedrag", { headers: kop, data });
const rij = (page: Page, onderwerp: string) => page.locator("#messages li", { hasText: onderwerp });
const veld = (page: Page, naam: string) => page.locator(`[data-sec=mailgedrag] [name=${naam}]`);
test.beforeEach(async ({ request, page }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/__test/groep");
  await zet(page, Object.fromEntries(["gelezen", "daarna", "voorbeeld", "rechts", "links", "bijlage", "citaat", "ongedaan", "weergave", "afbeeldingen", "antwoord"].map((k) => [k, null])));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#messages li[data-id]")).toHaveCount(2);
});

test("een geopende mail blijft ongelezen tot je zelf op het vinkje tikt", async ({ page }) => {
  await page.locator("#kopTandwiel").click(); await page.locator(".settings-sec:not([hidden]) a[href='#instellingen/mailgedrag']").click();
  await page.locator("[data-sec=mailgedrag] summary", { hasText: "Lezen" }).click(); await expect(veld(page, "gelezen")).toHaveValue("meteen"); await veld(page, "gelezen").selectOption("zelf"); await expect(page.locator("[data-sec=mailgedrag] [role=status]")).toHaveText("Opgeslagen.");
  // Kort scherm: dicht past alles zonder lang te schuiven.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.goto("/#mail"); await page.reload(); await expect(rij(page, "Etentje")).toHaveClass(/unread/);
  await rij(page, "Etentje").click(); await expect(page.locator("#reader h2")).toHaveText("Etentje");
  await expect(rij(page, "Etentje")).toHaveClass(/unread/);
  await page.locator("#reader [data-act=read]").click(); await expect(page.locator("#reader [data-act=unread]")).toBeVisible();
  await page.locator("#reader [data-act=back]").click(); await expect(rij(page, "Etentje")).not.toHaveClass(/unread/);
});

test("na 3 seconden gelezen, maar niet als je eerder teruggaat", async ({ page }) => {
  await zet(page, { gelezen: "3" }); await page.reload();
  await rij(page, "Etentje").click(); await expect(page.locator("#reader [data-act=read]")).toBeVisible(); await page.locator("#reader [data-act=back]").click();
  await page.waitForTimeout(3500); await expect(rij(page, "Etentje")).toHaveClass(/unread/);
  await rij(page, "Etentje").click(); await expect(page.locator("#reader [data-act=unread]")).toBeVisible({ timeout: 6000 }); await expect(rij(page, "Etentje")).not.toHaveClass(/unread/);
});

test("na archiveren gaat de volgende mail open, en de lijst toont geen begin van de tekst", async ({ page }) => {
  await zet(page, { daarna: "volgende", voorbeeld: "nee" }); await page.reload();
  await expect(rij(page, "Etentje").locator(".snip")).toBeHidden();
  await rij(page, "Etentje").click(); await page.locator("#reader [data-act=archive]").click();
  await expect(page.locator("#reader h2")).toHaveText("Header safety"); await expect(page.locator("#messages li[data-id]")).toHaveCount(1);
  await page.locator("#reader [data-act=archive]").click(); await expect(page.locator("#reader")).toHaveClass(/empty/);
});

test("vegen doet wat je koos", async ({ page }) => {
  await zet(page, { rechts: "gelezen", links: "niets" }); await page.reload(); await expect(rij(page, "Etentje")).toHaveClass(/unread/);
  const veeg = (dx: number) => rij(page, "Etentje").evaluate((li, dx) => {
    const r = li.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 20;
    const p = (soort: string, cx: number) => li.dispatchEvent(new PointerEvent(soort, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "touch", clientX: cx, clientY: y }));
    li.parentElement!.setPointerCapture = () => {}; p("pointerdown", x); p("pointermove", x + dx / 2); p("pointermove", x + dx); p("pointerup", x + dx);
  }, dx);
  await veeg(200); await expect(rij(page, "Etentje")).not.toHaveClass(/unread/);
  await veeg(-200); await page.waitForTimeout(400); await expect(rij(page, "Etentje")).toBeVisible(); await expect(page.locator("#messages li[data-id]")).toHaveCount(2);
  await veeg(200); await expect(rij(page, "Etentje")).toHaveClass(/unread/);
});

test("beantwoorden zonder het oude bericht, en een waarschuwing bij een vergeten bijlage", async ({ page }) => {
  await zet(page, { citaat: "nee", bijlage: "ja", ongedaan: "0", weergave: "tekst" }); await page.reload();
  await rij(page, "Etentje").click(); await page.locator("#reader [data-act=reply]").click(); const f = page.locator("#composeForm");
  await expect(f.locator("[name=text]")).toHaveValue(""); await f.locator("[name=to]").fill("owner@browser.test"); await f.locator("[name=text]").fill("Zie de bijlage.");
  const vragen: string[] = []; page.on("dialog", (d) => { vragen.push(d.message()); void (vragen.length === 1 ? d.dismiss() : d.accept()); });
  await page.locator("#sendBtn").click(); await expect.poll(() => vragen.length).toBe(1); expect(vragen[0]).toContain("bijlage"); await expect(page.locator("#composeDlg")).toBeVisible();
  await page.locator("#sendBtn").click(); await expect(page.locator("#composeDlg")).toBeHidden(); await expect(page.locator("#melding")).toContainText("Bericht verstuurd."); await expect(page.locator("#melding button")).toHaveCount(0);
});

test("afbeeldingen van internet: standaard dicht, en open als je dat koos", async ({ page, request }) => {
  await rij(page, "Header safety").click(); await expect(page.locator("#reader iframe")).toBeVisible(); await expect(page.locator("#imgNote")).toHaveCount(0); // niets van internet, dus ook niets te laden
  await request.post("/__test/mail", { data: { subject: "Aanbieding", opmaak: '<p>Kijk eens</p><img src="https://plaatjes.outside.test/a.png" alt="">' } }); await page.goto("/#mail"); await page.reload();
  await rij(page, "Aanbieding").click(); await expect(page.locator("#imgNote")).toBeVisible(); await page.locator("#reader [data-act=back]").click();
  await zet(page, { afbeeldingen: "contacten" }); await page.reload(); await rij(page, "Aanbieding").click(); await expect(page.locator("#reader iframe")).toBeVisible(); await expect(page.locator("#imgNote")).toBeVisible();
  await zet(page, { afbeeldingen: "altijd" }); await page.goto("/#mail"); await page.reload(); await rij(page, "Aanbieding").click(); await expect(page.locator("#reader iframe")).toBeVisible(); await expect(page.locator("#imgNote")).toHaveCount(0);
});

test("terug naar standaard, met een weg terug", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 }); await zet(page, { ongedaan: "30" }); await page.goto("/#instellingen/mailgedrag"); await page.reload();
  await expect(veld(page, "ongedaan")).toHaveValue("30"); await page.locator("[data-sec=mailgedrag] [data-standaard]").click(); await expect(veld(page, "ongedaan")).toHaveValue("10");
  await page.locator("#melding button").click(); await expect(veld(page, "ongedaan")).toHaveValue("30");
});

for (const [keuze, gelezen] of [["zelf", 0], ["meteen", 1]] as const) test(`zonder verbinding: een geopende mail is daarna ${gelezen ? "gelezen" : "nog ongelezen"} (${keuze})`, async ({ page }) => {
  const storing = (soort: "" | "fout") => page.request.post("/__test/storing", { data: { soort } });
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]);
  await page.addInitScript(() => { (window as unknown as Record<string, unknown>).EigenPhone = { info: () => "null" }; }); // de app zet je mail vast klaar
  await page.goto("/#instellingen/mailgedrag"); await page.reload(); await page.locator("[data-sec=mailgedrag] summary", { hasText: "Lezen" }).click(); await veld(page, "gelezen").selectOption("3"); await veld(page, "gelezen").selectOption(keuze); await expect(page.locator("[data-sec=mailgedrag] [role=status]")).toHaveText("Opgeslagen.");
  await expect.poll(async () => (await antwoord(page, "/api/me"))?.user.mailgedrag?.gelezen === keuze && (await bewaard(page)).filter((url) => /\/api\/mail\/messages\/\d+$/.test(url)).length > 1, { timeout: 30_000 }).toBe(true);
  await storing("fout");
  try {
    await page.goto("/#mail"); await rij(page, "Etentje").click(); await expect(page.locator("#reader h2")).toHaveText("Etentje");
    await expect(page.locator(`#reader [data-act=${gelezen ? "unread" : "read"}]`)).toBeVisible();
  } finally { await storing(""); }
  await page.setViewportSize({ width: 1200, height: 900 }); await page.goto("/#instellingen/offline"); await page.reload(); await page.locator("#syncOffline").click(); await expect(page.locator("#offlineWacht")).toContainText("Alles is bijgewerkt", { timeout: 20_000 });
  const lijst = await (await page.request.get("/api/mail/messages?folder=inbox", { headers: kop })).json(); expect(lijst.find((m: { subject: string }) => m.subject === "Etentje").is_read).toBe(gelezen);
});
