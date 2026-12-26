import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

test("terug naar een eerdere versie: kiezen, bezig, en daarna wachten met bijwerken", async ({ page, request }) => {
  await request.post("/__test/reset");
  const update: any = { current: "1.182", latest: { version: "1.182" }, available: null, mode: "auto", window: [0, 24], failed: null, running: null, teruggegaan: null, wacht: null, checkError: null, rustig: false,
    nodes: { een: { version: "1.182", updater: true } }, terug: [{ version: "1.181", laatst: Date.now() - 3600_000 }, { version: "1.179", laatst: Date.now() - 86400_000 }] };
  let gevraagd: unknown = null;
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, self: "een", leader: "een", lastSeq: 1, monthlyCost: 5, policy: {}, stores: [], jobs: [], events: [], dns: [], update,
    nodes: [{ id: "een", status: "ready", kind: "data", provider: "hetzner", place: "een", country: "DE", monthly_cost: 5, isSelf: true, isLeader: true, lastContact: Date.now() }] } }));
  await page.route("**/api/cluster/terug", (r) => { gevraagd = r.request().postDataJSON(); update.running = { id: "j", current: null, version: "1.179", terug: true }; return r.fulfill({ json: { ok: true, update } }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#nodes");
  // Op de telefoon staat Software in een uitklapblok.
  const blok = page.locator("#vorigeVersie details"), kop = page.getByText("Software", { exact: true });
  await expect(blok).toHaveCount(1);
  if (!(await blok.isVisible())) await kop.first().click();
  await blok.locator("summary").click();
  await blok.locator("select").selectOption("1.179");
  await page.waitForTimeout(3500); // het scherm ververst elke drie tellen
  await expect(blok.locator("select")).toHaveValue("1.179");
  if (process.env.BEELD) { await blok.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.BEELD}/keuze.png` }); }
  page.once("dialog", (d) => d.accept());
  await blok.getByRole("button", { name: "Teruggaan" }).click();
  await expect(page.locator("#updateBox")).toContainText("gaat terug naar versie 1.179");
  expect(gevraagd).toEqual({ version: "1.179" });
  await expect(blok).toHaveCount(0);
  // De back-up vooraf lukte niet: dan kan het zonder, met een apart vinkje. En een stille server staat in de vraag.
  Object.assign(update, { running: null, stil: ["Amsterdam"], failed: { version: "1.179", terug: true, backup: true, node: "", error: "x", at: 1 } });
  await expect(page.locator("#updateBox")).toContainText("de back-up vooraf lukte niet", { timeout: 8000 });
  await blok.locator("summary").click(); await blok.getByLabel("Doorgaan zonder back-up").check();
  let vraag = ""; page.once("dialog", (d) => { vraag = d.message(); return d.accept(); });
  await blok.getByRole("button", { name: "Teruggaan" }).click();
  await expect.poll(() => gevraagd).toEqual({ version: "1.181", zonderBackup: true });
  expect(vraag).toContain("Er komt vooraf geen back-up"); expect(vraag).toContain("Amsterdam antwoordt nu niet");
  update.failed = null;
  Object.assign(update, { running: null, current: "1.179", available: "1.182", nodes: { een: { version: "1.179", updater: true } }, teruggegaan: { van: "1.182", tot: Date.now() + 7 * 86400_000 }, terug: [] });
  await expect(page.locator("#updateBox")).toContainText("Je ging terug van versie 1.182", { timeout: 8000 });
  await expect(page.locator("#updateBox")).not.toContainText("binnen een paar minuten");
  await expect(page.locator("#updateNow")).toBeVisible();
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/wacht.png` });
});
