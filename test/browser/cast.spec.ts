import { test, expect } from "@playwright/test";
const GEHEIM = "browser-test-password";
test("afspelen op een Chromecast: verder vanaf je plek, bedienen, afgelopen, en weg is weer op de telefoon", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/__test/luisteren"); await request.put("/api/uitbreidingen/podcasts", { headers, data: { aan: true } });
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  // De app: Casten.java met een nagebootste televisie.
  await page.addInitScript(() => {
    const w = window as any; w.gezegd = []; w.tv = (d: any) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "cast", ...d } }));
    const A = window.Audio; w.Audio = function () { return (w.geluid = new A()); };
    w.EigenPhone = { info: () => "null", speler: (s: string) => { w.melding = JSON.parse(s); }, cast: (json: string) => {
      const o = JSON.parse(json); w.gezegd.push(o); if (o.doe === "zoek") { w.tv({ apparaten: [], zoekt: true }); setTimeout(() => w.tv({ apparaten: [{ id: "a", naam: "Woonkamer" }], zoekt: false }), 50); }
      if (o.doe === "speel") setTimeout(() => { w.tv({ staat: "laden", plek: o.stuk.plek, duur: 0, volume: 0.4 }); w.tv({ staat: "speelt", plek: o.stuk.plek, duur: 90, volume: 0.4 }); }, 50);
    } };
  });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill(GEHEIM); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "deel/podcasts/ontdekken"; }); await page.locator("[data-volg]").first().click(); await expect(page.locator(".pod-hier")).toHaveCount(1); await page.evaluate(() => { location.hash = "deel/podcasts/"; });
  await page.locator("[data-speel]").click(); await page.locator(".speler-open").click(); await page.locator("[name=plek]").fill("50"); await expect(page.locator("#spelerDlg [data-plek]")).toHaveText(/^0:5\d$/);
  await page.locator('[data-doe="cast"]').click(); await page.getByRole("button", { name: "Woonkamer" }).click(); await expect(page.locator(".speler-ver")).toHaveText("Woonkamer");
  const laatste = (doe: string) => page.evaluate((d) => (window as any).gezegd.filter((o: any) => o.doe === d).at(-1), doe), speel = await laatste("speel");
  expect(speel).toMatchObject({ id: "a", nieuw: true, stuk: { live: false, titel: "Waarom de zee zout is (24)" } }); expect(speel.stuk.url).toMatch(/^http/); expect(speel.stuk.url).not.toContain("/api/"); expect(speel.stuk.plek).toBeGreaterThanOrEqual(50);
  expect(await page.evaluate(() => (window as any).geluid.paused)).toBe(true); await expect(page.locator("[name=volume]")).toHaveValue("40"); await expect(page.locator("#spelerDlg [data-plek]")).toHaveText(/^0:5\d$/);
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/cast.png` });
  await page.locator('#spelerDlg [data-doe="speel"]').click(); expect(await laatste("pauze")).toBeTruthy(); await page.locator('#spelerDlg [data-doe="speel"]').click(); expect(await laatste("verder")).toBeTruthy();
  await page.locator("[name=volume]").fill("70"); expect(await laatste("volume")).toMatchObject({ n: 0.7 }); await page.locator("[name=plek]").fill("60"); expect(await laatste("naar")).toMatchObject({ n: 60 });
  // Iemand pauzeert op de televisie zelf: de knop klopt mee, ook op het vergrendelscherm.
  await page.evaluate(() => { const w = window as any; w.tv({ staat: "speelt", plek: 60, duur: 90, volume: 0.7 }); w.tv({ staat: "pauze", plek: 61, duur: 90, volume: 0.7 }); }); await expect(page.locator('#spelerDlg [data-doe="speel"]')).toHaveAttribute("aria-label", "Afspelen"); expect(await page.evaluate(() => (window as any).melding.speelt)).toBe(false);
  // Afgelopen: de volgende gaat naar hetzelfde apparaat.
  await page.evaluate(() => { const w = window as any; w.tv({ staat: "speelt", plek: 89, duur: 90, volume: 0.7 }); w.tv({ staat: "klaar", plek: 90, duur: 90, volume: 0.7 }); }); await expect(page.locator("#spelerDlg h2")).toHaveText("Een dag zonder klok (23)"); await expect.poll(async () => (await laatste("speel")).stuk.titel).toBe("Een dag zonder klok (23)"); expect((await laatste("speel")).nieuw).toBe(false);
  // De televisie gaat uit: gepauzeerd terug op de telefoon, op dezelfde plek.
  await page.waitForTimeout(200); await page.evaluate(() => { const w = window as any; w.tv({ staat: "speelt", plek: 33, duur: 90, volume: 0.7 }); w.tv({ staat: "weg", plek: 33, duur: 90, volume: 0.7 }); }); await expect(page.locator(".speler-ver")).toHaveCount(0); await expect(page.getByText("Woonkamer is gestopt.")).toBeVisible();
  await expect(page.locator('#spelerDlg [data-doe="speel"]')).toHaveAttribute("aria-label", "Afspelen"); await page.locator('#spelerDlg [data-doe="speel"]').click(); await expect.poll(() => page.evaluate(() => (window as any).geluid.currentTime)).toBeGreaterThan(32); expect(fouten).toEqual([]);
});
