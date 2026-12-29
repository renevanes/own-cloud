import { test, expect, type Page } from "@playwright/test";

async function begin(page: Page, width: number) {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.request.post("/__test/reset"); await page.setViewportSize({ width, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  await page.request.post("/__test/virusmail"); return errors;
}

for (const width of [390, 1280]) test(`een besmette bijlage staat op slot, en de eigenaar kan het slot eraf halen (${width})`, async ({ page }) => {
  const errors = await begin(page, width); await page.goto("/#mail"); await page.reload();
  // Vanwege de bijlage staat de mail in Spam.
  await expect(page.locator("#messages li", { hasText: "Rekening van deze maand" })).toHaveCount(0);
  if (width < 900) await page.getByRole("button", { name: "Mappen", exact: true }).click();
  await page.locator("#folders").getByRole("button", { name: /Spam/ }).click(); await page.locator("#messages li", { hasText: "Rekening van deze maand" }).click();
  const lezer = page.locator("#reader"), dicht = lezer.locator(".bijlage.dicht");
  await expect(dicht).toHaveText(/rekening-van-deze-maand\.pdf/); await expect(dicht.locator("a,button")).toHaveCount(0);
  await expect(lezer.locator(".viruszin").first()).toContainText("rekening-van-deze-maand.pdf: Dit bestand doet zich voor als een document, maar is een programma.");
  await expect(lezer.locator(".viruszin").nth(1)).toContainText("bestelling.html: Dit is een webpagina."); await expect(lezer.locator(".bijlage a")).toHaveCount(2);
  await page.screenshot({ path: `/tmp/schermen/virusmail-${width}.png` });

  await page.goto("/#instellingen/virusscanner"); const scherm = page.locator('.settings-sec[data-sec="virusscanner"]');
  await expect(scherm.getByRole("status")).toContainText("Je cloud doet nu de lichte controle"); await page.screenshot({ path: `/tmp/schermen/virusscherm-${width}.png` });
  if (width < 900) await scherm.locator("details[data-fold='Op slot'] > summary").click(); await expect(scherm.locator("li", { hasText: "rekening-van-deze-maand.pdf" })).toContainText("Een programma dat zich voordoet als een document"); await page.screenshot({ path: `/tmp/schermen/virusslot-${width}.png` });
  await scherm.getByRole("button", { name: "Slot eraf" }).click(); await expect(scherm.locator("[data-klaar]")).toHaveText("Het slot is eraf."); await expect(scherm.getByRole("button", { name: "Weer op slot" })).toBeVisible();
  if (width < 900) await scherm.locator("details[data-fold='Instellen'] > summary").click(); await scherm.getByRole("button", { name: "Alles een keer nakijken" }).click(); await expect(scherm.locator("[data-klaar]")).toContainText("Je cloud kijkt alles na");
  await expect(scherm.getByRole("status")).toContainText(/Alles nakijken loopt|Alles is nagekeken/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});

test("in Bestanden staat bij een besmet bestand waarom het niet opengaat", async ({ page }) => {
  const errors = await begin(page, 390);
  const id = await page.evaluate(async () => {
    const f = new FormData(); f.append("bestand", new File([["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].join("")], "proef.txt"));
    const r = await fetch("/api/bestanden/upload", { method: "POST", body: f }); return r.status;
  });
  expect(id).toBe(200); await page.goto("/#bestanden"); await page.reload();
  const rij = page.locator("#tab-bestanden li", { hasText: "proef.txt" }); await expect(rij).toContainText("op slot"); await rij.locator("[data-open]").click();
  const venster = page.locator("dialog.files-dlg"); await expect(venster.locator(".viruszin")).toContainText("In dit bestand zit een virus."); await expect(venster.getByText("Downloaden")).toHaveCount(0); for (const weg of ["Mailen", "Delen", "Offline bewaren"]) await expect(venster.getByText(weg, { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "/tmp/schermen/virusbestand.png" });
  await expect(venster.getByRole("button", { name: /Verwijderen|prullenbak/i })).toBeVisible(); expect(errors).toEqual([]);
});
