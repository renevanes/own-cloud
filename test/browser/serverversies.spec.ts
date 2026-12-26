import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

test("bij Software staat per server wat hij draait, ook de scheidsrechter", async ({ page, request }) => {
  await request.post("/__test/reset");
  const server = (id: string, kind: string, place: string, extra = {}) => ({ id, status: "ready", kind, provider: "x", place, country: "NL", monthly_cost: 5, lastContact: Date.now(), lag: 0, ...extra });
  const nodes = [server("a", "data", "Scaleway Amsterdam", { isSelf: true, isLeader: true }), server("f", "data", "UpCloud Frankfurt"), server("h", "witness", "Hetzner Helsinki", { lag: null })];
  const update: any = { current: "1.299", latest: { version: "1.300" }, available: "1.300", window: [0, 24], mode: "auto", failed: null, running: { id: "u", version: "1.300", current: "f", terug: false, proef: null }, teruggegaan: null, wacht: null, checkError: null, rustig: false, terug: [], stil: [],
    nodes: { a: { version: "1.299", updater: true }, f: { version: "1.299", updater: true }, h: { version: "1.300", updater: true } } };
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, self: "a", leader: "a", lastSeq: 1, monthlyCost: 5, policy: {}, stores: [], jobs: [], events: [], dns: [], update, nodes: nodes.map((n: any) => ({ ...n, lastContact: n.weg ? 1 : Date.now() })) } }));
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#nodes"); const vak = page.locator("#serverVersies"), rij = (naam: string) => vak.locator("li", { hasText: naam });
  await expect(vak).toHaveCount(1); await expect(vak.locator("li")).toHaveCount(3); if (!(await vak.isVisible())) await page.getByText("Software", { exact: true }).first().click();
  await expect(vak).toContainText("1 van de 3 servers zijn klaar"); await expect(rij("Helsinki")).toContainText("Scheidsrechter. Bijgewerkt en doet mee"); await expect(rij("Helsinki")).toContainText("1.300");
  await expect(rij("Frankfurt")).toContainText("Wordt nu bijgewerkt"); await expect(rij("Amsterdam")).toContainText("Nog niet op versie 1.300");
  Object.assign(update, { running: null, available: null, current: "1.300" }); for (const n of Object.values<any>(update.nodes)) n.version = "1.300";
  await expect(vak).toContainText("Alle 3 servers zijn bijgewerkt en doen mee", { timeout: 8000 });
  if (process.env.SCHERM) { await vak.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SCHERM}/serverversies.png` }); }
  Object.assign(nodes[1], { weg: true, lag: 5000 });
  await expect(rij("Frankfurt")).toContainText("Reserve. Antwoordt niet. Nog 5000 wijzigingen op te halen", { timeout: 8000 });
});
