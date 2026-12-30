import { test, expect } from "@playwright/test";
import { GEKOZEN } from "../../web/shared/cra.js";
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

test("bij Software staat of de versie echt is, wie dat naging, en wat je doet als er een is tegengehouden", async ({ page, request }) => {
  await request.post("/__test/reset");
  const nu = Date.now(), server = (id: string, kind: string, place: string, extra = {}) => ({ id, status: "ready", kind, provider: "x", place, country: "NL", monthly_cost: 5, lastContact: nu, lag: 0, ...extra });
  const nodes = [server("a", "data", "Scaleway Amsterdam", { isSelf: true, isLeader: true }), server("f", "data", "UpCloud Frankfurt"), server("h", "witness", "Hetzner Helsinki", { lag: null })];
  const echt = (door = "sleutel", zelf = true) => ({ door, at: zelf ? nu - 60_000 : null, gemaakt: nu - 3600_000, sleutel: door === "sleutel" ? "0123456789abcdef" : null, commit: "c0ffee".padEnd(40, "0"), zelf });
  const update: any = { current: "1.300", latest: { version: "1.300" }, available: null, window: [0, 24], mode: "auto", failed: null, running: null, teruggegaan: null, wacht: null, checkError: null, rustig: false, terug: [], stil: [],
    nodes: { a: { version: "1.300", updater: true, echt: echt() }, f: { version: "1.300", updater: true, echt: echt("github") }, h: { version: "1.300", updater: true, echt: null } }, echt: { eigen: false, onecht: null } };
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, self: "a", leader: "a", lastSeq: 1, monthlyCost: 5, policy: {}, stores: [], jobs: [], events: [], dns: [], update, nodes } }));
  const gevraagd: any[] = [];
  await page.route("**/api/cluster/update", (r) => { const b = r.request().postDataJSON(); gevraagd.push(b); if (b.toch) Object.assign(update, { available: b.toch, echt: { eigen: false, onecht: null } }); return r.fulfill({ json: { ok: true, update } }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#nodes"); const vak = page.locator("#echtheid"); await expect(vak.locator("button")).toHaveCount(1); if (!(await vak.isVisible())) await page.getByText("Software", { exact: true }).first().click();

  await expect(vak).toContainText("Deze versie is echt"); await expect(vak).toContainText("Dat staat vast bij 2 van de 3 servers");
  Object.assign(update.nodes.h, { echt: echt("sleutel", false) }); await expect(vak).toContainText("Al je servers zijn nagekeken", { timeout: 8000 });
  // Naar de openbare pagina over veiligheid en updates. Tot wanneer er updates komen staat er pas als de maker dat heeft vastgesteld (web/shared/cra.js).
  await expect(page.locator("#updateBox a", { hasText: "Veiligheid en updates" })).toHaveAttribute("href", /\/own-cloud\/veiligheid\.html$/); await expect(page.locator("#updateBox")).toContainText(GEKOZEN ? "in elk geval tot en met" : "Versie 1.300");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/software.png` });
  const venster = page.locator("#echtDlg"); await vak.locator("button").click(); await expect(venster).toBeVisible();
  await expect(venster.locator("li")).toHaveCount(3); await expect(venster.locator("li", { hasText: "Frankfurt" })).toContainText("Zelf nagekeken"); await expect(venster.locator("li", { hasText: "Helsinki" })).toContainText("Begonnen met een versie die je cloud had nagekeken");
  if (process.env.SCHERM) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SCHERM}/echt-venster.png` }); }
  await venster.getByText("Hoe dat werkt").click(); await expect(venster).toContainText("Raakt onze sleutel kwijt, dan werkt je cloud dus toch door");
  await venster.getByText("Gegevens van dit kenmerk").click(); await expect(venster).toContainText("0123456789abcdef"); await expect(venster.locator("a")).toHaveAttribute("href", /own-cloud\/commit\/c0ffee0+$/);
  await venster.locator("[data-close]").click(); await expect(venster).toBeHidden();

  update.echt.onecht = { version: "1.301", image: "x", waarom: "Het echtheidskenmerk van deze versie klopt niet", sinds: nu };
  await expect(vak).toContainText("Versie 1.301 is tegengehouden", { timeout: 8000 }); await expect(vak).toContainText("klopt niet. Daarom is hij niet geïnstalleerd. Je cloud draait gewoon door op versie 1.300");
  if (process.env.SCHERM) { await vak.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SCHERM}/echt-tegengehouden.png` }); }
  await expect(page.locator("#updateBox")).not.toContainText("Dat is de nieuwste versie"); await expect(page.locator("#updateNow")).toBeHidden();
  await vak.getByRole("button", { name: "Opnieuw kijken" }).click(); await expect(page.locator("#melding")).toContainText("blijft tegengehouden"); expect(gevraagd).toEqual([{ check: true }]);
  page.once("dialog", (d) => d.dismiss()); await vak.getByRole("button", { name: "Toch installeren" }).click(); expect(gevraagd).toHaveLength(1);
  page.once("dialog", (d) => { expect(d.message()).toContain("niet nagaan of deze versie echt van Eigen Cloud is"); void d.accept(); });
  await vak.getByRole("button", { name: "Toch installeren" }).click(); await expect(vak).not.toContainText("tegengehouden"); expect(gevraagd[1]).toEqual({ toch: "1.301" });
});

test("een cloud met een eigen bouw krijgt geen belofte die we niet kunnen waarmaken", async ({ page, request }) => {
  await request.post("/__test/reset");
  const update = { current: "1.300", available: null, window: [0, 24], mode: "auto", failed: null, running: null, checkError: null, terug: [], stil: [], nodes: { a: { version: "1.300", updater: true, echt: null } }, echt: { eigen: true, onecht: null } };
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, self: "a", leader: "a", lastSeq: 1, monthlyCost: 5, policy: {}, stores: [], jobs: [], events: [], dns: [], update, nodes: [{ id: "a", status: "ready", kind: "data", provider: "x", place: "Thuis", isSelf: true, isLeader: true, lastContact: Date.now(), lag: 0 }] } }));
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#nodes"); const vak = page.locator("#echtheid"); await expect(vak.locator("button")).toHaveCount(1); if (!(await vak.isVisible())) await page.getByText("Software", { exact: true }).first().click();
  await expect(vak).toContainText("Eigen bouw"); await vak.locator("button").click(); await expect(page.locator("#echtDlg")).toContainText("Wie hem daar maakt, zorgt er zelf voor dat hij klopt"); await expect(page.locator("#echtDlg li")).toHaveCount(0);
});
