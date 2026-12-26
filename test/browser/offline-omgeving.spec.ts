/** Zonder verbinding wisselen tussen omgevingen: je ziet alleen wat daar hoort, ook als je dat nog niet eerder opende. */
import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

test("wisselen van omgeving werkt zonder verbinding", async ({ page, request, context }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const stuur = async (pad: string, data: unknown, method = "POST") => (await request.fetch(pad, { method, headers, data: data as object })).json();
  const { lijst } = await stuur("/api/omgevingen/begin", {}), werk = lijst[1], lijstWerk = await stuur(`/api/omgevingen/${werk.id}/thuis`, { soort: "takenlijst" });
  await stuur("/api/taken", { titel: "Band plakken" }); await stuur("/api/taken", { titel: "Offerte sturen", lijst: lijstWerk.id });
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]);
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await expect.poll(() => page.evaluate(async () => { for (const n of await caches.keys()) if (n.startsWith("eigen-private-") && (await (await caches.open(n)).keys()).some((k) => /\/api\/mail\/messages\/\d+$/.test(k.url))) return true; return false; }), { timeout: 20_000 }).toBe(true);

  await context.setOffline(true); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  const kies = async (naam: string) => { await page.locator("[data-omgeving-knop]:visible").click(); await page.locator("dialog[open]").getByRole("button", { name: naam, exact: true }).click(); };
  await naar(page, "taken"); await expect(page.locator("#taskList")).toContainText("Offerte sturen"); await expect(page.locator("#taskList")).toContainText("Band plakken");
  await kies(werk.naam); await expect(page.locator("#taskList")).not.toContainText("Band plakken"); await expect(page.locator("#taskList")).toContainText("Offerte sturen");
  // Iets nieuws komt in de lijst van deze omgeving, en staat dus niet bij Privé.
  await page.locator("#taskForm input[name=titel]").fill("Klant bellen"); await page.locator("#taskForm input[name=titel]").press("Enter"); await expect(page.locator("#taskList")).toContainText("Klant bellen");
  // Je eigen postvak hoort bij Privé: bij Werk is er geen mail.
  await naar(page, "mail"); await expect(page.locator("#messages li[data-id]")).toHaveCount(0);
  await kies(lijst[0].naam); await expect(page.locator("#messages li[data-id]")).not.toHaveCount(0);
  await naar(page, "taken"); await expect(page.locator("#taskList")).toContainText("Band plakken"); await expect(page.locator("#taskList")).not.toContainText("Klant bellen");

  await context.setOffline(false); await naar(page, "instellingen/offline"); await page.locator("#syncOffline").click(); await expect(page.locator("#offlineWacht")).toContainText("Alles is bijgewerkt", { timeout: 20_000 });
  const taken = (await (await request.get("/api/taken", { headers })).json()).items; expect(taken.find((t: any) => t.titel === "Klant bellen").lijst).toBe(lijstWerk.id);
});
