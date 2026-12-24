import { test, expect } from "@playwright/test";

test("een oude versie van een bestand bekijken, terugzetten en wissen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => void d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.locator('[data-tab="bestanden"]').click(); await expect(page.locator("#fileList")).toContainText("Nog geen bestanden");
  const brief = (tekst: string) => ({ name: "brief.txt", mimeType: "text/plain", buffer: Buffer.from(tekst) });
  await page.locator("#filesInput").setInputFiles(brief("eerste")); await expect(page.locator("#filesBusy")).toContainText("in je cloud");
  const inhoud = () => page.evaluate(async () => { const { items } = await (await fetch("/api/bestanden")).json(); return (await fetch(`/api/bestanden/${items[0].id}/inhoud/brief.txt`)).text(); });

  await page.getByLabel("Meer voor brief.txt").click(); await page.locator(".files-dlg").getByText("Oude versies", { exact: true }).click();
  const venster = page.locator(".files-dlg");
  await expect(venster).toContainText("Er zijn nog geen oude versies.");
  await venster.locator("input[type=file]").setInputFiles(brief("tweede"));
  await expect(venster.locator("[data-bericht]")).toHaveText("De nieuwe versie staat erin."); expect(await inhoud()).toBe("tweede");
  await venster.locator("input[type=file]").setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(venster.locator("[data-bericht].error")).not.toBeEmpty(); expect(await inhoud()).toBe("tweede");

  await expect(venster.locator("[data-terug]")).toHaveCount(1); await venster.locator("[data-terug]").click();
  await expect(venster.locator("[data-bericht]")).toContainText("Teruggezet"); expect(await inhoud()).toBe("eerste");
  await expect(venster.locator("[data-terug]")).toHaveCount(1); // wat erin stond, is nu de oude versie
  expect(await venster.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/versies.png" });
  await venster.locator("[data-wis]").click(); await expect(venster).toContainText("Er zijn nog geen oude versies."); expect(await inhoud()).toBe("eerste");
  expect(errors).toEqual([]);
});
