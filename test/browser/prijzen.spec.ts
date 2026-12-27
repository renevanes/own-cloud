import { test, expect } from "@playwright/test";
import { formaten, prijzenStand } from "./prijzenstand.js";
// De prijslijst komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

test("prijzen op de telefoon: wat je gebruikt, alle formaten per plek, nakijken en hoe vaak", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  const stand = prijzenStand(), gestuurd: unknown[] = [], gevraagd: string[] = [];
  stand.nagekeken = null;
  await page.route(/\/api\/cluster\/prijzen(\/.*)?$/, (r) => {
    const q = r.request(), pad = new URL(q.url()).pathname.split("/api/cluster/prijzen")[1]; gevraagd.push(`${q.method()} ${pad}`);
    if (q.method() === "PUT") { gestuurd.push(q.postDataJSON()); stand.uren = q.postDataJSON().uren; return r.fulfill({ json: { ok: true } }); }
    if (pad === "/nu") { stand.nagekeken = Date.now(); stand.mis = ["UpCloud"]; return r.fulfill({ json: stand }); }
    return r.fulfill({ json: pad ? { nagekeken: Date.now(), formaten: [...formaten] } : stand });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/prijzen");
  const root = page.locator('.settings-sec[data-sec="prijzen"]'), dlg = page.locator("dialog[open]");
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  const breed = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  await expect(root).toContainText("haalt de prijzen voor het eerst op"); await expect(root).toContainText("Scaleway, Amsterdam"); await expect(root).toContainText("11,62");
  await shot("prijzen");
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThan(1.3); expect(await breed()).toBe(true);
  await root.locator("summary", { hasText: "Je opslag" }).click(); await expect(root).toContainText("Per 250 GB per maand"); await shot("opslag");
  await root.locator("[data-nu]").click(); await expect(root).toContainText("Bij UpCloud lukte nakijken niet"); await expect(root).toContainText("Nagekeken op"); await expect(root.locator("[data-nu]")).toBeEnabled();

  // Alle formaten van één plek, de goedkoopste eerst en in bladen; een andere plek vraagt alleen onze eigen lijst.
  await root.locator("summary", { hasText: "Alle prijzen" }).click(); await expect(root.locator("[data-aanbieder]")).toHaveCount(4); await root.locator('[data-aanbieder="scaleway"]').click();
  await expect(dlg.locator("[data-lijst] li")).toHaveCount(8); await expect(dlg.locator("[data-lijst] li").first()).toContainText("10,00"); await shot("formaten");
  await dlg.locator("[data-meer]").click(); await expect(dlg.locator("[data-lijst] li")).toHaveCount(12); await expect(dlg.locator("[data-lijst] li").last()).toContainText("Onbekend");
  await dlg.locator("select").selectOption("fr-par-1"); await expect(dlg.locator("[data-lijst] li")).toHaveCount(8); expect(gevraagd).toContain("GET /scaleway/fr-par-1");
  await dlg.locator("[data-dicht]").click(); await expect(dlg).toHaveCount(0);

  await root.locator("summary", { hasText: "Wat er veranderde" }).click(); await expect(root).toContainText("Was € 6,42"); await shot("veranderd");
  await root.locator("summary", { hasText: "Hoe vaak nakijken" }).click(); await root.locator("select[name=uren]").selectOption("6"); await expect.poll(() => gestuurd).toEqual([{ uren: 6 }]);
  expect(errors).toEqual([]);
});

test("prijzen zonder aanbieder: er valt niets bij te houden", async ({ page, request }) => {
  await request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/prijzen"); await expect(page.locator('.settings-sec[data-sec="prijzen"]')).toContainText("draait op een eigen server");
});
