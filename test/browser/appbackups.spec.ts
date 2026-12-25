import crypto from "node:crypto";
import { test, expect, type Page } from "@playwright/test";

const inloggen = async (page: Page) => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
async function zet(page: Page, pad: string, inhoud: string) {
  const id = crypto.randomUUID(), data = Buffer.from(inhoud), url = `/api/appbackups/items/${id}`;
  expect((await page.request.put(url, { data: { pad, grootte: data.length, gewijzigd: Date.now() } })).ok()).toBeTruthy();
  expect((await page.request.put(`${url}/delen/0`, { data, headers: { "content-type": "application/octet-stream", "x-sha256": crypto.createHash("sha256").update(data).digest("hex") } })).ok()).toBeTruthy();
  return id;
}

test("back-ups van andere apps: aanzetten op de telefoon, bekijken, terughalen en wissen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page);
  await page.evaluate(() => { location.hash = "#instellingen/appbackups"; });
  const plek = page.locator("section[data-sec=appbackups]");
  await expect(plek).toContainText("Er staat nog niets."); await expect(plek).toContainText("Aanzetten doe je op je Android-telefoon");

  await zet(page, "Pixel 8/SMS backup/sms.xml", "<smses/>"); await zet(page, "Pixel 8/instellingen.json", "{}"); await zet(page, "Pixel 8/Versleuteld/a.rtb", "RTB1xxxx");
  const weg = await zet(page, "Pixel 8/SMS backup/oud.xml", "oud"); expect((await page.request.delete(`/api/appbackups/items/${weg}`)).ok()).toBeTruthy();

  // In de app: het scherm praat met Bewaarplek.java.
  await page.addInitScript(() => {
    const stand = { aan: false, wifi: true, telefoon: "Pixel 8", wacht: 2, bezig: false, fout: null, laatst: 0 };
    (window as any).EigenPhone = { info: () => "null", bewaarplek: (doe: string) => {
      if (doe.startsWith("aan:")) stand.aan = doe.endsWith("1"); if (doe.startsWith("wifi:")) stand.wifi = doe.endsWith("1");
      if (doe === "proef") setTimeout(() => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "bewaarplek", error: null } })), 50);
      return JSON.stringify(stand);
    } };
  });
  await page.reload(); await plek.locator("[data-doe=aan]").check();
  await expect(plek.locator("[data-stand]")).toHaveText("Wacht op wifi: 2 bestanden.");
  await plek.locator("[data-doe=wifi]").uncheck(); await expect(plek.locator("[data-stand]")).toHaveText("Wacht op internet: 2 bestanden.");
  await plek.locator("[data-doe=proef]").click(); await expect(page.getByText("De proef is gelukt")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.PLAAT) await page.screenshot({ path: `${process.env.PLAAT}/telefoons.png`, fullPage: true });

  await plek.getByRole("button", { name: /Pixel 8/ }).first().click(); await expect(plek).toContainText("instellingen.json"); await expect(plek).toContainText("Versleuteld");
  if (process.env.PLAAT) await page.screenshot({ path: `${process.env.PLAAT}/map.png`, fullPage: true });
  await plek.getByRole("button", { name: /SMS backup/ }).click(); await expect(plek).toContainText("sms.xml"); await expect(plek).not.toContainText("oud.xml");
  const [download] = await Promise.all([page.waitForEvent("download"), plek.getByRole("link", { name: "Downloaden: sms.xml" }).click()]); expect(download.suggestedFilename()).toBe("sms.xml");
  await plek.locator("[data-op]").click(); await plek.locator("[data-weg]").click(); await plek.getByRole("button", { name: "Terugzetten" }).click(); await expect(plek).toContainText("Er is niets opgeruimd.");
  await plek.locator("[data-op]").click(); await expect(plek).toContainText("2 bestanden");
  await plek.locator("[data-wis=alles]").click(); await expect(plek).toContainText("Er staat nog niets.");
  expect(errors).toEqual([]);
});
