import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block" });

test("servers: een mislukte poging staat niet tussen de servers die draaien", async ({ page, request }) => {
  await request.post("/__test/reset");
  const s = (id: string, status: string, kind = "data") => ({ id, status, kind, provider: "hetzner", place: id, country: "DE", monthly_cost: 5, isSelf: id === "een", isLeader: id === "een", lastContact: Date.now() });
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, self: "een", leader: "een", lastSeq: 1, monthlyCost: 10, policy: {}, stores: [], jobs: [], events: [], dns: [], nodes: [s("een", "ready"), s("getuige", "ready", "witness"), s("poging", "failed", "witness")] } }));
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#nodes");
  await expect(page.locator("#nodeCards .node")).toHaveCount(2);
  await expect(page.locator("#nodeCards")).not.toContainText("poging");
});
