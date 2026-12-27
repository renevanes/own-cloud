import { expect, test } from "@playwright/test";
import { inKluis, kluisMaken } from "../helpers/kluisscherm.js";
import { schermen } from "../helpers/hoogte.js";

/** Een onderdeel dat er een versie later niet meer is: zijn gegevens blijven staan, zonder de oude naam, en je kunt ze zelf weggooien. */
const DEEL = `export const proef = { deel: 1, id: "proefdeel", naam: "Proefdeel", icoon: "gezond", soorten: ["proefdeel"], maak: () => ({ toon() {} }), async open(k) {
  const i = await k.schrijf(null, { soort: "proefdeel", naam: "Oude naam 2026-12" }); await k.bewaarBestand(new Blob(["inhoud"]), "oude-naam.txt", { bij: i.id }); document.title = "klaar"; } };`;

test("oude gegevens van een onderdeel dat weg is: één regel zonder de oude naam, en weg als jij dat wilt", async ({ browser, page: eerst, request }) => {
  const fouten: string[] = []; eerst.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/reset");
  await eerst.goto("/"); await eerst.locator("#password").fill("browser-test-password"); await eerst.locator("#loginForm button.primary").click(); await eerst.locator("#app").waitFor();
  await eerst.context().route("**/kluis/delen.js", async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, body: `${await a.text()}\n${DEEL}` }); });
  await kluisMaken(eerst, {}); await expect(eerst).toHaveTitle("klaar");

  // De versie zonder dat onderdeel, in een schone browser: dezelfde hield soms het nagemaakte bestand vast.
  const later = await browser.newContext({ storageState: await eerst.context().storageState(), viewport: { width: 390, height: 780 } }), page = await later.newPage(); page.on("pageerror", (e) => fouten.push(e.message));
  await page.goto("/kluis/"); await inKluis(page); await expect(page.getByText("Proefdeel")).toHaveCount(0); const regels = page.locator(".lijst .regel"), oud = page.locator("#rest");
  await expect(regels).toHaveCount(1); await expect(oud).toContainText("Oude gegevens"); expect(await schermen(page)).toBeLessThan(1.05);
  await page.locator("#zoek").fill("oude"); await expect(regels).toHaveCount(0); await page.locator("#zoek").fill("");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/kluis-rest.png` });
  await oud.click(); await expect(page.locator("dialog[open]")).toContainText("niet meer in je kluis zit"); if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/kluis-rest-venster.png` });
  expect((await page.content()).toLowerCase()).not.toMatch(/oude.naam/);
  await page.getByRole("button", { name: "Naar de prullenbak" }).click(); await expect(oud).toHaveCount(0); await expect(page.locator(".leeg")).toContainText("nog leeg");
  await page.locator("#bak").click(); await expect(page.locator("h1")).toHaveText("Prullenbak"); await expect(page.locator(".lijst .regel b")).toHaveText(["Oude gegevens", "Oude gegevens"]);
  expect((await page.content()).toLowerCase()).not.toMatch(/oude.naam/); expect(fouten).toEqual([]); await later.close();
});
