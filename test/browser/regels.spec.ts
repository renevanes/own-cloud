import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" }); // anders ziet de proef de nagebootste voorstellen niet

test("een mailregel in gewone woorden, op de telefoon", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.route("**/api/mail/rules/voorstellen", (r) => r.fulfill({ json: [{ adres: "nieuws@winkel.test", naam: "Winkel", aantal: 8, folder: "trash", label: null }] }));
  await page.setViewportSize({ width: 390, height: 780 }); const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/r-${n}.png` }); } };
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await page.getByRole("button", { name: "Mappen" }).click(); await page.locator('.side-tools [data-kind="rules"]').click();
  await expect(page.locator("#regelIdee")).toContainText("Je gooide de laatste 8 berichten weg."); await foto("lijst");
  await page.locator("#regelIdee [data-idee=ja]").click(); await expect(page.locator("#mailRuleForm [name=from]")).toHaveValue("nieuws@winkel.test"); await expect(page.locator("#mailRuleForm [name=folder]")).toHaveValue("trash"); await page.locator("[data-back]").click();
  const zin = page.locator("#regelZin input"); await zin.fill("doe iets handigs"); await zin.press("Enter"); await expect(page.locator(".error").filter({ hasText: "Zeg erbij van wie" })).toBeVisible();
  await zin.fill("Mail van KPN met een bijlage naar archief met label Telefoon"); await zin.press("Enter");
  const f = page.locator("#mailRuleForm"); await expect(f.locator("[name=from]")).toHaveValue("KPN"); await expect(f.locator("[name=attachment]")).toBeChecked(); await expect(f.locator("[name=label]")).toHaveValue("Telefoon"); await foto("vorm");
  await f.locator("button.primary").click(); await expect(page.locator(".feature-list").filter({ hasText: "KPN" })).toContainText("Van bevat “KPN” en met een bijlage");
  const rij = (await (await request.get("/api/mail/rules", { headers })).json())[0]; expect([rij.folder, rij.label, rij.conditions.length]).toEqual(["archive", "Telefoon", 2]); expect(fouten).toEqual([]);
});
