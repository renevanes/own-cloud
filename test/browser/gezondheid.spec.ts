import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

const c = (id: string, group: string, status: string, extra = {}) => ({ id, group, status, title: `Titel ${id}`, detail: `Uitleg ${id}`, ...extra });
const samen = (checks: any[]) => ({ checks, checkedAt: Date.now(), summary: { fail: checks.filter((x) => x.status === "fail").length, warn: checks.filter((x) => x.status === "warn").length, ok: checks.filter((x) => x.status === "ok").length } });

test("Gezondheid op de telefoon: wat er mis is staat meteen open bovenaan, met wat je kunt doen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const stand = samen([c("dns.x", "Mail", "ok"), c("backup.spread", "Back-up", "warn"), c("software", "Servers", "fail", { fix: { action: "update:run", label: "Opnieuw proberen" } }), c("tls", "Domein", "ok")]);
  await page.route("**/api/health*", (r) => r.fulfill({ json: stand }));
  await page.goto("/#instellingen/gezondheid"); await page.reload();
  await expect(page.locator("#healthSummary")).toContainText("1 probleem en 1 waarschuwing");
  const nu = page.locator("#healthList > .gezond-nu > li");
  await expect(nu).toHaveCount(2);
  await expect(nu.first()).toContainText("Probleem"); await expect(nu.first().getByText("Uitleg software")).toBeVisible(); await expect(nu.first().getByRole("button", { name: "Opnieuw proberen" })).toBeVisible();
  await expect(nu.nth(1)).toContainText("Waarschuwing"); await expect(nu.nth(1).getByText("Uitleg backup.spread")).toBeVisible(); await expect(nu.nth(1).locator(".gezond-raad")).toBeVisible();
  await expect(page.locator("#healthList")).not.toContainText(/let op/i);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/gezondheid.png` });
  await page.locator("#healthList summary", { hasText: "Domein" }).click(); await expect(page.getByText("Titel tls")).toBeVisible();
  await page.goto("/#instellingen/meer"); await expect(page.locator(".meer-status")).toContainText("Er is één probleem");
});

test("Gezondheid: veel punten blijft een kort scherm, en op de computer staat alles open", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.route("**/api/health*", (r) => r.fulfill({ json: samen(Array.from({ length: 7 }, (_, i) => c(`w${i}`, "Mail", "warn"))) }));
  await page.goto("/#instellingen/gezondheid"); await page.reload();
  await expect(page.locator("#healthSummary")).toContainText("7 waarschuwingen");
  await expect(page.locator("#healthList > .gezond-nu > li")).toHaveCount(3);
  await page.getByText("Nog 4 punten").click(); await expect(page.getByText("Uitleg w6")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 }); await page.reload();
  await expect(page.locator("#healthList > .gezond-nu > li")).toHaveCount(7);
});

test("Bericht als er iets misgaat: de knop brengt je naar het veld", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.route("**/api/health*", (r) => r.fulfill({ json: samen([c("alerts", "Meldingen", "warn")]) }));
  await page.goto("/#instellingen/meer"); await page.reload(); await expect(page.locator(".meer-status small")).toHaveText("Titel alerts");
  await page.goto("/#instellingen/gezondheid"); if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/adres.png` });
  await page.getByRole("button", { name: "Mailadres invullen" }).click();
  await expect(page.locator("#mailForm [name=alertEmail]")).toBeInViewport(); await expect(page.locator("#mailForm .aangewezen")).toContainText("Bericht als er iets misgaat");
});

test("is er iets mis met je cloud, dan staan de punten met hun knoppen in het venster zelf", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  let klaar = false, gedaan = "";
  await page.route("**/api/health*", (r) => r.fulfill({ json: samen(klaar ? [c("backup.drill", "Back-up", "ok")] : [c("backup.drill", "Back-up", "fail", { fix: { action: "drill:run", label: "Nu testen" } }), c("backup.store.hetzner", "Back-up", "fail"), c("tls", "Domein", "warn")]) }));
  await page.route("**/api/health/fix", (r) => { gedaan = r.request().postDataJSON().action; klaar = true; return r.fulfill({ json: { ok: true, message: "De test loopt" } }); });
  await request.post("/__test/melding", { data: { soort: "cloud.gezondheid", titel: "Er is iets mis met je cloud", tekst: "Titel backup.drill", link: "instellingen/gezondheid" } });
  await page.goto("/#meldingen"); await page.locator("#meldingList .file-row").first().click();
  const venster = page.locator("#meldingDetail"); await expect(venster.locator(".gezond-nu > li")).toHaveCount(2);
  if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/melding.png` }); }
  await expect(venster).toContainText("of de sleutel nog geldt"); // raad voor elke opslagplaats
  await venster.getByRole("button", { name: "Nu testen" }).click();
  await expect(venster).toContainText("Je hoeft niets meer te doen", { timeout: 10_000 }); expect(gedaan).toBe("drill:run");
  await venster.getByRole("button", { name: "Sluiten" }).click(); await expect(venster).toBeHidden();
});
