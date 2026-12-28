import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
// Alleen met het toetsenbord: lijsten en rasters met de pijltjes, sneltoetsen, en waar je staat nadat er iets verdween.
test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 850 } });
const hier = (page: Page) => page.evaluate(() => document.activeElement!.getAttribute("aria-label") ?? document.activeElement!.textContent!.replace(/\s+/g, " ").trim());
const toets = async (page: Page, ...rij: string[]) => { for (const t of rij) await page.keyboard.press(t); };

test("met alleen het toetsenbord door Mail, Agenda en Foto's", async ({ page, request }) => {
  await request.post("/__test/reset");
  for (const [i, subject] of ["Eerste bericht", "Tweede bericht", "Derde bericht"].entries()) await request.post("/__test/mail", { data: { subject, tekst: "Hallo", op: Date.now() - (10 - i) * 60_000 } });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(async () => { const dag = new Date(); dag.setHours(12, 0, 0, 0); await fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ title: "Overleg", start: +dag, end: +dag + 36e5 }) }); });
  expect((await page.request.post("/__test/faces", { data: {} })).ok()).toBe(true);

  // Het overzicht, en naar een ander scherm. Tijdens het typen zijn het gewone letters.
  await toets(page, "?"); const dlg = page.getByRole("dialog", { name: "Sneltoetsen" }); await expect(dlg).toBeVisible(); await expect(dlg).toContainText("Volgend bericht"); await toets(page, "Escape"); await vensterDicht(page);
  await toets(page, "g", "m"); await expect(page.locator("#tab-mail")).toBeVisible(); await expect(page).toHaveTitle(/^Mail · /);
  await toets(page, "/"); await page.keyboard.type("gmc?"); await expect(page.locator("#mailQ")).toHaveValue("gmc?"); await page.locator("#mailQ").fill(""); await page.locator("#mailQ").blur();

  // De lijst: één plek waar Tab stopt, pijltjes, openen en terug op dezelfde regel.
  const rijen = page.locator("#messages [role=button]"); await expect(rijen.filter({ hasText: "Eerste bericht" })).toBeVisible(); const aantal = await rijen.count();
  await expect(page.locator("#messages [tabindex='0']")).toHaveCount(1); await page.locator("#messages [tabindex='0']").focus(); await toets(page, "Home"); const eerste = await hier(page);
  await toets(page, "ArrowDown"); expect(await hier(page)).toContain("Derde bericht"); await toets(page, "ArrowUp"); expect(await hier(page)).toBe(eerste); await toets(page, "ArrowDown", "ArrowDown"); expect(await hier(page)).toMatch(/^.?\s*Ongelezen, .*Tweede bericht/);
  await toets(page, "Enter"); await expect(page.locator("#reader h2")).toBeFocused(); await expect(page.locator("#reader h2")).toHaveText("Tweede bericht"); await toets(page, "Escape"); expect(await hier(page)).toContain("Tweede bericht");
  await toets(page, "e"); await expect(rijen).toHaveCount(aantal - 1); await expect.poll(() => hier(page), { message: "na archiveren sta je op het volgende bericht" }).toContain("Eerste bericht");
  await toets(page, "c"); await expect(page.getByRole("dialog", { name: "Nieuw bericht" })).toBeVisible(); await toets(page, "Escape"); await vensterDicht(page);

  // De maand: elke dag zegt welke dag het is en hoeveel erin staat.
  await toets(page, "g", "a"); await expect(page.locator("#tab-agenda")).toBeVisible(); await toets(page, "m"); const vandaag = page.locator("#calGrid [aria-current=date]"); await expect(vandaag).toHaveAttribute("aria-label", /\d+ \w+, 1 afspraak$/);
  await vandaag.focus(); const was = await hier(page); await toets(page, "ArrowRight"); expect(await hier(page)).not.toBe(was); await toets(page, "w"); await expect(page.locator("#tab-agenda")).toHaveAttribute("data-weergave", "week");

  // Een foto openen, favoriet maken, en een letter die niets mag doen terwijl er een ander venster openstaat.
  await toets(page, "g", "f"); const foto = page.locator("#photoGrid [role=button]"); await expect(foto.first()).toBeVisible(); await page.locator("#photoGrid [tabindex='0']").focus(); expect(await hier(page)).toMatch(/^Foto, /);
  await toets(page, "Enter"); await expect(page.locator("#photoDlg")).toBeVisible(); const af = page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes("/api/photos/")); await toets(page, "s"); await af;
  await toets(page, "Escape"); await vensterDicht(page);

  // Uitzetten: dan zijn het nergens meer toetsen. Zoeken met Ctrl+K blijft.
  await page.goto("/#instellingen/sneltoetsen"); await page.locator("select[name=letters]").selectOption("nee"); await expect(page.locator('[data-sec="sneltoetsen"] [role=status]')).not.toBeEmpty(); await page.locator("select[name=letters]").blur();
  await toets(page, "g", "m"); await expect(page).toHaveURL(/sneltoetsen$/); await toets(page, "Control+k"); await expect(page.locator("#zoekQ")).toBeFocused();
});
