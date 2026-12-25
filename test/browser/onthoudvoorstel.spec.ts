import { test, expect } from "@playwright/test";

test("vertel je iets blijvends over jezelf, dan vraagt de assistent of hij dat mag onthouden; zonder ja bewaart hij niets", async ({ page, request }) => {
  const hoofd = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/__test/assistent"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#assistent"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#aiGesprek")).toContainText("Waar kan ik mee helpen?");
  const stel = async (t: string) => { await page.locator("#aiForm textarea").fill(t); await page.keyboard.press("Enter"); }, kaart = page.locator("#aiGesprek .ai-kaart"), weet = async () => (await (await request.get("/api/assistent", { headers: hoofd })).json()).mijn.onthoud;
  await stel("Ik eet geen vlees, wat kan ik koken?"); await expect(kaart).toContainText("Ik eet geen vlees"); expect(await weet()).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/onthoudvoorstel.png` });
  await kaart.getByRole("button", { name: "Nee" }).click(); await expect(kaart).toHaveCount(0); expect(await weet()).toEqual([]);
  await stel("Ik eet geen vlees. En nu een toetje?"); await expect(page.locator("#aiGesprek .ai-hij").nth(1).locator(".ai-acties")).toBeVisible(); await expect(kaart).toHaveCount(0); // niet nog eens vragen
  await stel("Mijn zoon heet Tim. Weet je een cadeau?"); await kaart.getByRole("button", { name: "Onthouden" }).click(); await expect(page.locator("#aiGesprek")).toContainText("Dat onthoud ik."); expect(await weet()).toEqual(["Mijn zoon heet Tim"]);
});
