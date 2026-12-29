import { test, expect } from "@playwright/test";
test.beforeEach(async ({ request, page }) => {
  const { token } = await (await request.post("/__test/reset")).json();
  await request.post("/api/users", { headers: { authorization: `Bearer ${token}` }, data: { name: "Sanne <b>", localpart: "sanne", password: "sanne-password" } });
  await request.post("/__test/kosten");
  await page.goto("/"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("kosten op de telefoon: kort scherm, budget, vaste kosten en budget per persoon", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator("#kopTandwiel").click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/mijncloud"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/kosten"]').click();
  const root = page.locator('.settings-sec[data-sec="kosten"]');
  await expect(root.locator(".kosten-kop")).toContainText("18,00 per maand"); await expect(root.locator(".note")).toContainText("nog 10 dagen");
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight <= innerHeight * 1.15)).toBe(true);
  await root.locator("summary", { hasText: "Budget" }).click(); await root.locator("#budgetForm input").fill("veel"); await root.locator("#budgetForm button").click(); await expect(root.locator("#budgetForm .error")).toContainText("Vul een bedrag in");
  await root.locator("#budgetForm input").fill("20"); await root.locator("#budgetForm button").click();
  await expect(root.locator('[role="meter"]')).toHaveAttribute("aria-valuenow", "90"); await expect(root.locator(".kosten-kop")).toContainText("2,00 over van je budget");
  await root.locator("summary", { hasText: "Vaste kosten" }).click(); await root.locator("#postForm input[name=naam]").fill("Domein <i>"); await root.locator("#postForm input[name=bedrag]").fill("36"); await root.locator("#postForm button").click();
  await expect(root.locator(".kosten-kop")).toContainText("1,00 boven je budget"); await expect(root).toContainText("Domein <i>");
  // Alles waar je voor betaalt op een rij, met het verkeer per server en opslag, en de btw.
  await root.locator("summary", { hasText: "Wat er meetelt" }).click(); const rij = (naam: string) => root.locator("details[open] li", { hasText: naam });
  await expect(rij("Verkeer naar buiten")).toContainText("1,70"); await expect(rij("Verkeer naar buiten")).toContainText("ook tussen je clouds"); await expect(rij("Verkeer naar binnen")).toContainText("Gratis"); await expect(rij("Oude versies")).toContainText("0,50"); await expect(rij("Domeinnaam")).toContainText("3,00");
  await expect(rij("niet meer gebruikt")).toContainText("3 schijven, kopieën, adressen of servers zijn achtergebleven. Van een deel weten we de prijs niet."); await expect(rij("niet meer gebruikt")).toContainText("0,88"); await expect(rij("niet meer gebruikt").getByRole("link")).toHaveAttribute("href", "#instellingen/onderdelen/kwijt");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/meetelt.png`, fullPage: true });
  await root.locator("[data-delen=verkeer]").click(); const venster = page.locator("dialog[open]");
  await expect(venster).toContainText("Naar je andere servers 21"); await expect(venster).toContainText("De eerste 75 GB per maand is gratis voor al je opslag daar samen, daarna € 1,00 per 100 GB"); await expect(venster).toContainText("De eerste 20.000 GB per maand is gratis, daarna € 0,10 per 100 GB"); await expect(venster).toContainText("We weten niet wat deze aanbieder hiervoor rekent");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/verkeer.png` });
  await venster.getByRole("button", { name: "Sluiten" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  const btw = async (n: string) => { await root.locator("[data-delen=btw]").click(); await venster.locator("input").fill(n); await venster.locator("button.primary").click(); };
  await btw("99"); await expect(venster.locator(".error")).toContainText("tussen 0 en 30"); await venster.locator("input").fill("21"); await venster.locator("button.primary").click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(root.locator(".kosten-kop")).toContainText("24,78 per maand, met btw"); await expect(rij("Btw")).toContainText("21% zit bij de bedragen"); await btw(""); await expect(root.locator(".kosten-kop")).toContainText("21,00 per maand, zonder btw");
  // Het verbruik bij één aanbieder, per maand en per soort.
  await root.locator("summary", { hasText: "Per aanbieder" }).click(); await root.locator('[data-aanbieder="upcloud"]').click();
  await expect(page.locator("dialog[open] [data-maand]")).toContainText("Opslag"); await expect(page.locator("dialog[open] [data-maand]")).toContainText("4,50"); await expect(page.locator("dialog[open]")).toContainText("Je tegoed is € 6,00");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/verbruik.png` });
  await page.locator("dialog[open] select").selectOption({ index: 1 }); await expect(page.locator("dialog[open] [data-maand]")).toContainText("17,25"); await page.locator("dialog[open]").getByRole("button", { name: "Sluiten" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await root.locator("summary", { hasText: "Eerdere maanden" }).click(); await expect(root).toContainText("Volgens UpCloud");
  await root.locator("summary", { hasText: "Per persoon" }).click(); await root.getByRole("button", { name: "Budget voor Sanne <b>" }).click();
  await page.locator("dialog input[name=budget]").fill("5,50"); await page.locator("dialog[open] button.primary").click();
  await expect(page.locator("dialog[open]")).toHaveCount(0); await expect(root).toContainText("budget € 5,50");
  if (process.env.SCHERM) { await page.screenshot({ path: `${process.env.SCHERM}/telefoon.png` }); await page.setViewportSize({ width: 1100, height: 900 }); await page.reload(); await expect(root.locator(".kosten-kop")).toBeVisible(); await page.screenshot({ path: `${process.env.SCHERM}/computer.png`, fullPage: true }); }
  expect(errors).toEqual([]);
});
