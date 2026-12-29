import { test, expect } from "@playwright/test";
import { appInstellingen } from "./toestel.js";
test("later lezen: bewaren, lezen, bladwijzers overnemen en zonder internet verder", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, { basis } = await (await request.post("/__test/luisteren")).json();
  await request.put("/api/uitbreidingen/later-lezen", { headers, data: { aan: true } });
  const fouten: string[] = [], naarBuiten: string[] = [], foto = (n: string) => process.env.FOTO && page.screenshot({ path: `${process.env.FOTO}/later-${n}.png` }); page.on("pageerror", (e) => fouten.push(e.message)); page.on("request", (r) => { if (r.url().startsWith(basis)) naarBuiten.push(r.url()); });
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const veld = page.locator("[data-deel=later-lezen] [name=q]"), rij = page.locator("[data-pagina]"), bewaar = page.locator(".later-veld button"), naar = (sub: string) => page.evaluate((s) => { location.hash = `deel/later-lezen/${s}`; }, sub);
  await naar(""); await expect(page.getByText("Plak hierboven het adres")).toBeVisible(); await expect(bewaar).toBeHidden(); await foto("leeg");
  for (const n of [1, 2, 3]) { await veld.fill(`${basis}/lang/${n}`); await bewaar.click(); await expect(rij).toHaveCount(n); }
  await expect(rij.first()).toContainText("Verhaal 3"); await expect(rij.first()).toContainText("min lezen"); await foto("lijst");
  expect(await page.evaluate(() => { const t = document.querySelector("#tab-deel")!; return t.scrollHeight - t.clientHeight; })).toBeLessThan(60);
  // Zoeken gebeurt in hetzelfde veld.
  await veld.fill("MUSEUM kelder"); await expect(rij).toHaveCount(1); await veld.fill(""); await expect(rij).toHaveCount(3);
  // Lezen, en later verder waar je was.
  await rij.first().click(); await expect(page.locator(".nieuws-tekst p")).toHaveCount(60); await expect(page.locator(".nieuws-beeld")).toBeVisible(); await foto("pagina");
  await page.evaluate(() => document.querySelectorAll(".nieuws-tekst p")[30].scrollIntoView()); await page.waitForTimeout(200);
  await page.goBack(); await expect(rij).toHaveCount(3); await expect.poll(async () => (await (await request.get("/api/later-lezen", { headers })).json()).items.length).toBe(3); await rij.first().click(); await expect(page.locator(".nieuws-tekst p").nth(31)).toBeInViewport(); await expect(page.locator(".nieuws-tekst p").first()).not.toBeInViewport();
  await page.locator('[data-doe="bladwijzer"]').click(); await expect(page.locator('[data-doe="bladwijzer"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-doe="meer"]').click(); await page.locator("#later-lezenDlg [name=map]").fill("Zee"); await page.locator("#later-lezenDlg button.primary").click(); await expect(page.locator("#later-lezenDlg")).toBeHidden();
  await page.locator('[data-doe="klaar"]').first().click(); await expect(rij).toHaveCount(2); await expect(page.getByText("Klaar. Je vindt hem terug")).toBeVisible();
  // Bladwijzers uit de browser.
  await appInstellingen(page); const kies = page.waitForEvent("filechooser"); await foto("keuzes"); await page.getByRole("button", { name: "Bladwijzers overnemen" }).click();
  await (await kies).setFiles({ name: "bladwijzers.html", mimeType: "text/html", buffer: Buffer.from(`<DL><p><DT><H3>Koken</H3><DL><p><DT><A HREF="${basis}/lang/9" ICON="data:image/png;base64,AAAA">Soep</A></DL></DL>`) });
  await expect(rij).toHaveCount(2); await expect(page.locator("[data-map]")).toHaveText(["Alles", "Koken", "Zee"]); await page.locator('[data-map="Koken"]').click(); await expect(rij).toHaveCount(1); await foto("bladwijzers");
  await rij.click(); await expect(page.locator(".nieuws-tekst p").first()).toBeVisible(); await expect(page.locator(".nieuws-bericht h2")).toHaveText("Soep");
  await page.locator('[data-doe="meer"]').click(); await page.getByRole("button", { name: "Weggooien" }).click(); await page.getByRole("button", { name: "Ongedaan maken" }).click(); await naar("bladwijzers"); await page.locator('[data-map=""]').click(); await expect(rij).toHaveCount(2);
  // Op dit toestel, en dan zonder internet: lezen, zoeken en afvinken.
  await appInstellingen(page); await page.locator("[name=mee]").check(); await expect(page.getByText("staat nu ook op dit apparaat")).toBeVisible(); await page.locator("#later-lezenDlg [data-close]").click(); await page.waitForTimeout(500);
  await page.context().setOffline(true); await naar(""); await expect(page.getByText("Geen verbinding. Dit zijn")).toBeVisible(); await expect(rij).toHaveCount(2); await foto("zonder-internet");
  await rij.first().click(); await expect(page.locator(".nieuws-tekst p")).toHaveCount(60); await page.locator('[data-doe="klaar"]').first().click(); await expect(rij).toHaveCount(1);
  // Ook als je de app zonder verbinding opnieuw opent.
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); await naar(""); await expect(rij).toHaveCount(1);
  await page.context().setOffline(false); await expect.poll(async () => { await naar("gelezen"); await naar(""); return (await (await request.get("/api/later-lezen", { headers })).json()).totaal; }, { timeout: 15_000 }).toBe(1);
  await page.evaluate(() => document.querySelector<HTMLButtonElement>("#logout")!.click()); await expect(page.locator("#loginForm")).toBeVisible(); await expect.poll(() => page.evaluate(() => caches.keys())).not.toContain("eigen-private-later-lezen");
  expect(naarBuiten, "het toestel gaat zelf nooit naar de site").toEqual([]); expect(fouten).toEqual([]);
});
