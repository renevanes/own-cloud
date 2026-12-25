import { expect, test } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
import { FOTO, verhuisInhoud } from "../helpers/verhuis.js";
let auth: Record<string, string>;
test.beforeEach(async ({ request, context, page }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "alleen" } }); await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 });
});
test("stamgegevens uit René Tools: bekijken, overzetten, natellen, en een tweede keer niets dubbel", async ({ page }) => {
  const { maakVerhuis } = await import(pathToFileURL(`${process.cwd()}/web/kluis/overzetten/bestand.js`).href), buffer = Buffer.from(await maakVerhuis(verhuisInhoud(), FOTO, "ABCDEFGH", 200_000));
  const past = async (wat: string) => expect(await page.evaluate(() => [document.documentElement.scrollHeight / innerHeight, document.documentElement.scrollWidth / innerWidth].map((x) => Math.round(x * 100) / 100)), wat).toEqual([1, 1]);
  const kies = async (code: string) => { const w = page.waitForEvent("filechooser"); await page.locator("#kies").click(); await (await w).setFiles({ name: "stamgegevens.eigencloud", mimeType: "application/octet-stream", buffer }); await page.locator("[name=code]").fill(code); await page.getByRole("button", { name: "Bekijken" }).click(); };
  await kluisMaken(page, auth, "#stamgegevens/tools"); await page.locator("#kies").waitFor(); await past("begin");
  await kies("FOUTFOUT"); await expect(page.locator("form .fout")).toContainText("code klopt niet"); await kies("abcd-efgh");
  await expect(page.locator("h1")).toHaveText("Dit zit erin"); await expect(page.locator(".telling")).toContainText("Mensen"); await expect(page.locator("summary")).toContainText("1 gegeven klopt niet"); await past("vooraf");
  await page.getByRole("button", { name: "Overzetten", exact: true }).click(); await expect(page.locator("h1")).toHaveText("Alles is over", { timeout: 20_000 }); await expect(page.locator(".telling")).toContainText("2/2"); await past("uitslag");
  await page.getByRole("button", { name: "Klaar", exact: true }).click(); await expect(page.locator(".lijst")).toContainText("Dit ben jij"); await expect(page.locator(".lijst")).toContainText("Mijn meisje"); expect(await page.evaluate(() => (window as any).__wekkers.length)).toBeGreaterThan(0);
  await page.getByRole("tab", { name: "Documenten" }).click(); await page.getByRole("button", { name: /Paspoort Anna/ }).click(); await expect(page.locator(".feiten")).toContainText("Foto van de achterkant");
  await page.goto("/kluis/#stamgegevens/tools"); await page.locator("#kies").waitFor(); await kies("ABCDEFGH"); await expect(page.locator(".telling")).toContainText("0 nieuw, 2 staan hier al");
});
test("vanuit de cloud zelf kom je meteen in je kluis", async ({ page }) => {
  await kluisMaken(page, auth); await page.goto("/#deel/stamgegevens"); await expect(page).toHaveURL(/\/kluis\/#stamgegevens/);
});
