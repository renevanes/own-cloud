import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";

let kop: { authorization: string }; const fouten: string[] = [];
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const inloggen = async (page: Page) => { await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const accent = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
const logo = () => sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle cx="200" cy="200" r="190" fill="#1f5fbf"/><path d="M110 250 200 110l90 140z" fill="#fff"/></svg>')).png().toBuffer();

test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => d.accept());
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.delete("/api/huisstijl", { headers: kop });
});
test.afterEach(async ({ request }) => { await request.delete("/api/huisstijl", { headers: kop }); expect(fouten).toEqual([]); });

test.describe("op de telefoon", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });
  test("naam, logo en kleur kiezen, meteen in de kop, en weer terug", async ({ page, request }) => {
    await page.goto("/"); await inloggen(page);
    await expect(page.locator(".kop-naam small")).toBeHidden(); // zonder huisstijl zoals altijd
    const groen = await accent(page);
    await page.goto("/#instellingen/huisstijl");
    await page.locator("[name=naam]:visible").fill("Van der Heijden Bouwadvies"); await page.locator("[name=naam]:visible").press("Enter");
    await expect(page.locator(".kop-naam small")).toHaveText("Van der Heijden Bouwadvies· Eigen Cloud");
    await page.locator(".huis-logo input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: await logo() });
    await expect(page.locator("[data-logo-weg]")).toBeVisible();
    await expect.poll(() => accent(page)).not.toBe(groen); // de kleur komt uit het logo
    await foto(page, "huisstijl-kiezen");
    await page.locator('[data-kleur="#6741d9"]').click(); await expect(page.locator('[data-kleur="#6741d9"]')).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => accent(page)).toBe("#6741d9");
    await page.goto("/#vandaag"); await expect(page.locator(".kop-logo")).toBeVisible(); await expect(page.locator("#schermTitel")).toHaveText("Vandaag");
    expect(await page.locator(".bovenbalk").evaluate((b) => b.getBoundingClientRect().height)).toBeLessThan(54);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await expect(page).toHaveTitle(/(^| · )Van der Heijden Bouwadvies$/); await foto(page, "huisstijl-telefoon");
    await page.goto("/#instellingen"); const link = page.locator("[data-sec=begin] .werkt-op"); await expect(link).toHaveAttribute("href", /own-cloud/); await foto(page, "huisstijl-meer");
    // Ook met de knop voor omgevingen ernaast past alles in de kop.
    await request.post("/api/omgevingen/begin", { headers: kop }); await page.goto("/#vandaag"); await page.reload(); await expect(page.locator(".bovenbalk [data-omgeving-knop]")).toBeVisible();
    const rand = (s: string, k: "left" | "right") => page.locator(s).evaluate((e, k) => e.getBoundingClientRect()[k], k);
    expect(await rand(".kop-naam small b", "right")).toBeLessThanOrEqual(await rand(".bovenbalk [data-omgeving-knop]", "left")); await foto(page, "huisstijl-omgeving");
    await page.goto("/#instellingen/huisstijl"); await page.locator("[data-terugzetten]").click();
    await expect(page.locator(".kop-naam small")).toBeHidden(); await expect.poll(() => accent(page)).toBe(groen);
  });
  test("een logo dat je kiest terwijl de naam nog bewaard wordt, komt ook aan", async ({ page }) => {
    await page.goto("/"); await inloggen(page); await page.goto("/#instellingen/huisstijl"); await page.locator("[name=naam]:visible").fill("Bouwadvies");
    const [kiezer] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".huis-logo label").click()]); // de tik bewaart ook de naam
    await expect(page.locator("[data-terugzetten]")).toBeVisible(); // het scherm is opnieuw getekend
    await kiezer.setFiles({ name: "logo.png", mimeType: "image/png", buffer: await logo() }); await expect(page.locator("[data-logo-weg]")).toBeVisible();
  });
});

test("op de computer: een eigen kop, het inlogscherm en ook in het donker", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await request.put("/api/huisstijl/logo", { headers: { ...kop, "content-type": "application/octet-stream" }, data: await logo() });
  await request.put("/api/huisstijl", { headers: kop, data: { naam: "Heijden <b>Bouw</b>" } });
  await page.goto("/"); await expect(page.locator("#loginForm h1")).toHaveText("Heijden <b>Bouw</b>"); await expect(page.locator("#loginForm .werkt-op")).toBeVisible(); await foto(page, "huisstijl-inloggen");
  await inloggen(page);
  const balk = page.locator(".huisbalk"); await expect(balk.locator("b")).toHaveText("Heijden <b>Bouw</b>"); await expect(balk.getByRole("link", { name: "Werkt op Eigen Cloud" })).toBeVisible();
  await expect(page.locator("#kopTandwiel")).toBeInViewport({ ratio: 1 }); await foto(page, "huisstijl-computer");
  await page.goto("/#mail"); await foto(page, "huisstijl-mail");
  await page.emulateMedia({ colorScheme: "dark" }); expect(await accent(page)).not.toBe("#52c9a0"); await page.waitForTimeout(process.env.SHOTS ? 500 : 0); await foto(page, "huisstijl-donker");
});
