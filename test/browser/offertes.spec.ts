import { test, expect } from "@playwright/test";

test("een offerte op de telefoon: maken, je klant gaat akkoord via de link, factuur maken en herhalen", async ({ page, request, browser }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } });
  const k = await (await request.post("/api/klanten", { headers, data: { naam: "Bakkerij <b>Jansen</b>", adressen: ["jan@outside.test"] } })).json();
  await request.put("/api/facturen/bedrijf", { headers, data: { naam: "Studio Rene", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" } });
  expect((await request.post("/api/security/file-links", { headers, data: { open: true, password: "browser-test-password" } })).ok()).toBe(true);
  await request.put("/api/producten/11111111-1111-4111-8111-111111111111", { headers, data: { naam: "Hosting {maand}", eenheid: "maand", prijs: 2500, btw: "hoog" } });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#werk/facturen"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const dlg = page.locator("#werkDlg"), klaar = async () => { await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); }, kiek = async (n: string) => { if (process.env.KIJK) await page.screenshot({ path: `${process.env.KIJK}/offerte-${n}.png` }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); };

  await page.locator('[data-odoe="lijst"]').click(); await page.locator('[data-odoe="nieuw"]').click(); await dlg.locator("[name=klant]").selectOption(k.id); await klaar();
  await page.locator('[data-odoe="regel"]').click(); await dlg.locator("[name=product]").selectOption("0"); await expect(dlg.locator("[name=prijs]")).toHaveValue("25,00"); await kiek("regel"); await klaar();
  await page.locator('[data-odoe="regel"]').click(); await dlg.locator("[name=tekst]").fill("Ontwerp"); await dlg.locator("[name=aantal]").fill("10"); await dlg.locator("[name=eenheid]").selectOption("uur"); await dlg.locator("[name=prijs]").fill("90"); await klaar();
  await expect(page.locator(".factuur-som")).toContainText("1.119,25"); await kiek("concept"); await page.locator('[data-odoe="klaar"]').click(); await expect(page.locator("#werkTitel")).toHaveText(/^O\d{4}-0001$/); await kiek("open");

  const id = page.url().split("/").at(-1), o = await (await request.get(`/api/offertes/${id}`, { headers })).json(); expect(o.link).toBeTruthy();
  const klant = await browser.newPage({ viewport: { width: 390, height: 780 } }); await klant.goto(new URL(o.link).pathname); if (process.env.KIJK) await klant.screenshot({ path: `${process.env.KIJK}/offerte-klant.png` });
  await klant.locator("[name=naam]").fill("Jan"); await klant.locator("[name=bericht]").fill("Graag in maart"); await klant.locator('[value="ja"]').click(); await expect(klant.locator("body")).toContainText("akkoord gegaan"); await klant.close();
  await expect(page.locator(".factuur-stand")).toContainText("Akkoord", { timeout: 15_000 }); await expect(page.locator("#werkVak .note")).toContainText("Graag in maart"); await kiek("akkoord");

  await page.locator('[data-odoe="project"]').click(); await expect(page.getByText("Project Hosting")).toBeVisible();
  await page.locator('[data-odoe="factuur"]').click(); await expect(page.locator("#factuurRegels li")).toHaveCount(2);
  await page.locator('.factuur-mis [data-fdoe="klant"]').click(); for (const [n, v] of [["straat", "Dorpsstraat 1"], ["postcode", "1234 AB"], ["plaats", "Zeist"]]) await dlg.locator(`[name=${n}]`).fill(v); await klaar();
  await page.locator('[data-fdoe="definitief"]').click(); await klaar(); await page.locator('[data-fdoe="herhalen"]').click(); await dlg.locator("[name=elke]").selectOption("kwartaal"); await kiek("herhalen"); await klaar(); await expect(page.locator(".factuur-kop")).toContainText("Elk kwartaal"); await kiek("herhaling");
  await page.locator('[data-odoe="haan"]').click(); await expect(page.locator(".factuur-kop")).toContainText("Staat stil"); await page.locator("#werkTerug").click(); await expect(page.locator("#herhaalLijst li")).toHaveCount(1); expect(fouten).toEqual([]);
});
