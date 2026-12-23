import { test, expect } from "@playwright/test";

const URL = "http://127.0.0.1:4137";

test("de app laat zien hoe ver zijn update is, en waar hij op wacht", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json();
  const context = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await context.addCookies([{ name: "session", value: token, url: URL }]);
  await context.addInitScript(() => {
    const w = window as any;
    w.getikt = 0;
    w.EigenPhone = { info: () => JSON.stringify({ version: "1.0", updates: { on: true, status: { available: "2.0", voortgang: { versie: "2.0", fase: "wifi", procent: 42 } } } }), installUpdate: () => { w.getikt++; } };
  });
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const stand = (voortgang: unknown) => page.evaluate((v) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "updateStand", voortgang: v } })), voortgang);
  await page.goto(URL);
  const balk = page.locator("#bijwerkBalk");
  await expect(balk).toContainText("wacht op wifi. 42% is binnen");
  await balk.getByRole("button", { name: "Nu verder" }).click();
  expect(await page.evaluate(() => (window as any).getikt)).toBe(1);
  await stand({ versie: "2.0", fase: "ophalen", procent: 63 });
  await expect(balk).toContainText("Nieuwe versie van de app ophalen: 63%"); await expect(balk.locator("progress")).toHaveAttribute("value", "63");
  await expect(balk.getByRole("button")).toHaveCount(0);
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/app-ophalen.png` });
  await stand({ versie: "2.0", fase: "wacht", procent: 63 }); await expect(balk).toContainText("Even geen verbinding");
  await stand({ versie: "2.0", fase: "installeren", procent: 100 }); await expect(balk).toContainText("wordt geïnstalleerd"); await expect(balk.locator("progress")).not.toHaveAttribute("value");
  await stand(null); await expect(balk).toBeHidden();
  expect(fouten).toEqual([]);
  await context.close();
});

test("de cloud die zichzelf bijwerkt: bezig, even weg, en daarna klaar", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json();
  const context = await browser.newContext({ serviceWorkers: "block" }); await context.addCookies([{ name: "session", value: token, url: URL }]);
  const page = await context.newPage();
  let antwoord: object | null = { multiUser: false, version: "1.0", bijwerken: true };
  await page.route("**/api/login/info", (r) => (antwoord ? r.fulfill({ json: antwoord }) : r.fulfill({ status: 502, body: "weg" })));
  await page.goto(URL);
  const balk = page.locator("#bijwerkBalk");
  await expect(balk).toContainText("Je cloud wordt bijgewerkt");
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/cloud-bezig.png` });
  antwoord = null; await expect(balk).toContainText("start opnieuw op", { timeout: 8000 });
  antwoord = { multiUser: false, version: "1.1" }; await expect(balk).toContainText("bijgewerkt naar versie 1.1", { timeout: 8000 });
  await expect(balk.getByRole("button", { name: "Vernieuwen" })).toBeVisible();
  await context.close();
});
