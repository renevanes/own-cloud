import sharp from "sharp";
import { test, expect, type Page } from "@playwright/test";
const login = async (page: Page, wie: string, woord: string) => { await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };

test("de eigenaar maakt één ondertekening, een collega vult zijn functie in en ziet hem onder zijn mail", async ({ page, context, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  await request.post("/api/users", { headers, data: { name: "Sanne", localpart: "sanne", password: "Sanne-password" } });
  await request.put("/api/huisstijl/logo", { headers: { ...headers, "content-type": "application/octet-stream" }, data: await sharp({ create: { width: 400, height: 400, channels: 3, background: "#b4541c" } }).png().toBuffer() });
  await request.put("/api/huisstijl", { headers, data: { naam: "Bakkerij <b>Jansen", kleur: "#b4541c" } });
  await page.setViewportSize({ width: 390, height: 780 }); await login(page, "owner", "browser-test-password"); await page.goto("/#instellingen/ondertekening");
  const root = page.locator('.settings-sec[data-sec="ondertekening"]'), beeld = root.frameLocator("iframe");
  await expect(beeld.getByText("Bakkerij <b>Jansen")).toBeVisible();
  await root.locator("summary", { hasText: "Wat erin staat" }).click(); await expect(root.locator("[name=naam]")).toHaveValue("Bakkerij <b>Jansen"); await root.locator("[name=adres]").fill("Dorpsstraat 1, 1234 AB Dorp"); await root.locator("[name=site]").fill("bakkerij.test"); await expect(beeld.getByText("Dorpsstraat 1, 1234 AB Dorp")).toBeVisible(); await expect(beeld.locator("img")).toBeVisible();
  await foto(page, "ondertekening"); await root.getByRole("button", { name: "In gebruik nemen" }).click(); await expect(root.getByRole("status")).toHaveText("Bewaard. Hij komt onder nieuwe mail.");

  // Sanne vult aan wat van Sanne is.
  await context.clearCookies(); await login(page, "sanne", "Sanne-password"); await page.goto("/#instellingen/mailgemak"); const eigen = page.locator("#bedrijfForm");
  await page.locator("summary", { hasText: "Ondertekening van het bedrijf" }).click(); await eigen.locator("[name=functie]").fill("Hoofd verkoop"); await eigen.getByRole("button", { name: "Opslaan" }).click();
  await expect(eigen.frameLocator("iframe").getByText("Hoofd verkoop")).toBeVisible(); await foto(page, "ondertekening-eigen");

  await page.goto("/#mail"); await page.locator("#composeFab").click(); const dlg = page.locator("#composeDlg"), rij = dlg.locator(".onderteken-rij"); await expect(rij).toContainText("Ondertekening van Bakkerij <b>Jansen"); await expect(rij.locator("input")).toBeChecked();
  await dlg.locator("[name=to]").fill("owner@browser.test"); await dlg.locator("[name=subject]").fill("Vergadering"); await dlg.locator("textarea").fill("Tot morgen"); await foto(page, "ondertekening-bericht");
  await rij.getByRole("button", { name: "Bekijken" }).click(); await expect(page.locator("#ondertekenDlg").frameLocator("iframe").getByText("Hoofd verkoop")).toBeVisible(); await foto(page, "ondertekening-bekijken"); await page.locator("#ondertekenDlg button[data-close]").click();
  await expect(dlg.locator("textarea")).toHaveValue("Tot morgen"); await page.locator("#sendBtn").click(); await expect(dlg).toBeHidden(); await page.waitForFunction(() => !history.state?.venster); // het sluiten van een venster gaat een stap terug

  // De ontvanger ziet hem met logo; er staat geen bijlage bij en er valt niets van internet te laden.
  await context.clearCookies(); await login(page, "owner", "browser-test-password"); await page.goto("/#mail"); await page.locator("#messages li", { hasText: "Vergadering" }).click({ timeout: 30_000 });
  const mail = page.locator('iframe[referrerpolicy="no-referrer"]'); await expect(mail.contentFrame().getByText("Hoofd verkoop")).toBeVisible(); await expect(mail.contentFrame().locator("img")).toHaveAttribute("src", /^data:image\/png/);
  await expect(page.locator("#imgNote")).toHaveCount(0); await expect(page.getByText(/logo\.png/)).toHaveCount(0); await foto(page, "ondertekening-ontvangen");
  expect(errors).toEqual([]);
});
