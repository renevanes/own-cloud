import { test, expect } from "@playwright/test";

test("je jaar op één telefoonscherm, met per klant wat hij opleverde", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); const jaar = new Date().getFullYear() - 1;
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const doe = async (method: "put" | "post" | "patch", url: string, data: unknown) => { const r = await request[method](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await doe("put", "/api/gebruik", { soort: "zelfstandige" }); await doe("put", "/api/facturen/bedrijf", { naam: "Proefbedrijf", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  const klant = (await doe("post", "/api/klanten", { naam: "Bakkerij Jansen" })).id; await doe("put", `/api/klanten/${klant}/factuur`, { straat: "Plein 2", postcode: "1234 AB", plaats: "Utrecht" });
  const f = (await doe("post", "/api/facturen", { klant })).id; await doe("patch", `/api/facturen/${f}`, { datum: `${jaar}-05-01`, dagen: 14, regels: [{ tekst: "Ontwerp", aantal: 10000, eenheid: "stuk", prijs: 500000, btw: "hoog" }] }); await doe("post", `/api/facturen/${f}/definitief`, { vandaag: `${jaar}-05-01` });
  await doe("post", `/api/facturen/${f}/betaald`, { dag: `${jaar}-05-13` }); await doe("post", "/api/uren", { dag: `${jaar}-04-20`, minuten: 1200, klant });
  await page.setViewportSize({ width: 390, height: 780 }); const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/j-${n}.png` }); } };
  await page.goto("/#werk/geld"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await foto("geld"); await page.locator('[data-gdoe="jaar"]').click();
  await expect(page.locator("#werkTitel")).toHaveText("Je jaar"); if (!(await page.locator("#jaarCijfers").textContent())!.includes("5.000")) await page.locator('[data-jgaat="-1"]').click();
  await expect(page.locator("#jaarCijfers")).toContainText("5.000"); await expect(page.locator("#jaarLijst")).toContainText("Uren zonder factuur"); await foto("jaar"); expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
  await page.locator('[data-jdoe="klanten"]').click(); await expect(page.locator("#jaarKlanten")).toContainText("betaalt in 12 dagen"); await expect(page.locator("#jaarKlanten")).toContainText("250,00 per uur"); await foto("klanten");
  await page.locator("#jaarKlanten [data-klant]").click(); await expect(page.locator("#werkTitel")).toHaveText("Bakkerij Jansen"); expect(fouten).toEqual([]);
});
