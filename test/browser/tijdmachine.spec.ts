import { test, expect } from "@playwright/test";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const DAG = 864e5, dag = (t: number) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });

test("tijdmachine: is de back-up van dagen eerder, dan staat dat erbij", async ({ page }) => {
  const terug = Date.now() - 170 * DAG; let mails: object[] = [], eerder = 20 * DAG;
  await page.request.post("/__test/reset");
  await page.route("**/api/timemachine", (r) => r.fulfill({ json: { available: true, oldest: Date.now() - 200 * DAG } }));
  await page.route("**/api/timemachine/preview", (r) => {
    const items = { messages: mails, events: [], photos: [], files: [], contacts: [], notes: [], tasks: [] };
    return r.fulfill({ json: { id: "p1", at: terug, restoredTo: terug - eerder, items, counts: { messages: mails.length } } });
  });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/tijdmachine"); const uit = page.locator("#tmResult"), bekijk = () => page.getByRole("button", { name: "Bekijken" }).click();
  await bekijk(); await expect(uit).toContainText("was alles hetzelfde als nu"); await expect(uit).toContainText(dag(terug - eerder));
  mails = [{ id: 7, subject: "Offerte dak", from_name: "Bouwbedrijf", from_addr: "a@b.nl", date: terug - 30 * DAG, reason: "weg" }];
  await bekijk(); await expect(uit).toContainText("De laatste back-up van vóór dat moment is van"); await expect(uit).toContainText("Offerte dak"); await expect(uit).not.toContainText(dag(terug));
  eerder = 60_000; await bekijk(); await expect(uit).toContainText(dag(terug)); await expect(uit).not.toContainText("De laatste back-up van vóór");
});
