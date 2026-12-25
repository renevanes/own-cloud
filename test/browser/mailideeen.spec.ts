import { test, expect } from "@playwright/test";

test("uit een mail: afspraak, taak en klant met één tik", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await request.post("/api/klanten", { headers, data: { naam: "Vriend", adressen: ["vriend@outside.test"] } }); await page.setViewportSize({ width: 390, height: 780 });
  await request.post("/__test/mail", { data: { subject: "Offerte dakkapel", tekst: "Hoi,\r\n\r\nZullen we morgen om 15:00 afspreken op kantoor?\r\nKun je voor vrijdag de offerte sturen?\r\n\r\nGroet, Vriend" } });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/mi-${n}.png` }); } };
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  await page.locator("#messages").getByText("Offerte dakkapel").click(); const vak = page.locator("#reader .mailideeen"); await expect(vak.locator("button")).toHaveCount(3); await foto("mail");
  // Van een klant, dus wat je ervan maakt komt ook in het dossier.
  await expect(vak.getByText("Vriend")).toBeVisible();
  await vak.getByText("Afspraak:").click(); const agenda = page.locator("dialog[open]"); await expect(agenda).toBeVisible(); await foto("afspraak");
  await agenda.locator("button.primary").first().click(); await expect(vak.getByText("Afspraak:")).toHaveCount(0);
  await vak.getByText("Taak").click(); await expect(page.locator("dialog[open]")).toBeVisible(); await foto("taak");
  await page.locator("dialog[open] button.primary").first().click(); await expect(vak.locator("button")).toHaveCount(1);
  const klant = (await (await request.get("/api/klanten", { headers })).json()).items[0]; expect(klant.naam).toBe("Vriend");
  await vak.getByText("Vriend").click(); await expect(page).toHaveURL(new RegExp(`#werk/klant/${klant.id}`)); await foto("dossier");
  const dossier = JSON.stringify(await (await request.get(`/api/klanten/${klant.id}`, { headers })).json()); expect(dossier).toContain("offerte sturen");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});
