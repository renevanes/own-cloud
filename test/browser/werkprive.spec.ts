import { test, expect } from "@playwright/test";

test("een agenda privé zetten en alleen werk laten zien", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await request.post("/api/calendars", { headers, data: { name: "Thuis", color: "#10b981" } }); await request.post("/api/calendars", { headers, data: { name: "Zaak", color: "#3b82f6" } });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#agenda"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await page.getByRole("button", { name: "Agenda's", exact: true }).click(); const d = page.locator("dialog[open]");
  await expect(d.locator("[data-deel]")).toHaveCount(0); await d.getByRole("button", { name: "Meer over Thuis" }).click(); await d.getByRole("button", { name: "Privé, niet in Werk" }).click();
  await d.locator("[data-deel=werk]").click(); const thuis = d.locator("li", { hasText: "Thuis" }).locator("input"); await expect(thuis).not.toBeChecked(); await expect(d.locator("input:checked")).not.toHaveCount(0);
  if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/p.png` }); }
  await d.locator("[data-deel=prive]").click(); await expect(thuis).toBeChecked(); await expect(d.locator("input:checked")).toHaveCount(1); await d.locator("[data-deel=alles]").click(); await expect(d.locator("input:not(:checked)")).toHaveCount(0); expect(fouten).toEqual([]);
});

test("met één tik alleen werk of alleen privé, en je werktijd", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/wp-${n}.png` }); } };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } });
  const zaak = (await (await request.get("/api/calendars", { headers })).json())[0].id, thuis = (await (await request.post("/api/calendars", { headers, data: { name: "Thuis", color: "#10b981" } })).json()).id;
  const om = new Date().setHours(34, 0, 0, 0); for (const [calendar_id, title] of [[zaak, "Klant bellen"], [thuis, "Zwemles"]]) expect((await request.post("/api/events", { headers, data: { calendar_id, title, start: om, end: om + 36e5 } })).ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#instellingen/werkprive"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const sec = page.locator('.settings-sec[data-sec="werkprive"]'); await expect(page.locator("#tab-vandaag .werkprive")).toBeHidden(); await sec.getByLabel("Thuis").check();
  await sec.locator("[name=uren]").check(); await expect(sec.locator("[name=van]")).toBeVisible(); await sec.locator('[data-dag="5"]').click(); await expect(sec.locator('[data-dag="5"]')).toHaveAttribute("aria-pressed", "false"); await foto("instellen");
  expect((await (await request.get("/api/werk-prive", { headers })).json()).uren).toEqual({ aan: true, van: "08:00", tot: "18:00", dagen: [1, 2, 3, 4] });
  await page.evaluate(() => { location.hash = "vandaag"; }); const dag = page.locator("#dagAgenda"), balk = page.locator("#tab-vandaag .werkprive"); await expect(dag).toContainText("Zwemles"); await expect(dag).toContainText("Klant bellen");
  await balk.getByText("Werk").click(); await expect(dag).not.toContainText("Zwemles"); await expect(dag).toContainText("Klant bellen"); await foto("werk");
  await balk.getByText("Privé").click(); await expect(dag).toContainText("Zwemles"); await expect(dag).not.toContainText("Klant bellen");
  // Wat je nu maakt, komt in je privéagenda. De keuze blijft na opnieuw openen.
  await page.locator("#snelForm input").fill("Morgen 15 uur tandarts"); await page.locator("#snelForm button").click(); await expect.poll(async () => (await (await request.get(`/api/events?from=${Date.now()}&to=${Date.now() + 3 * 864e5}`, { headers })).json()).find((e: { title: string }) => /tandarts/i.test(e.title))?.calendar_id).toBe(thuis);
  await page.reload(); await expect(balk.locator('[data-stand="prive"]')).toHaveAttribute("aria-pressed", "true"); await page.evaluate(() => { location.hash = "agenda"; });
  await expect(page.locator("#tab-agenda .werkprive")).toBeVisible(); await foto("agenda"); await page.locator("#newEvent").click(); await expect(page.locator("#calSelect")).toHaveValue(String(thuis));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
