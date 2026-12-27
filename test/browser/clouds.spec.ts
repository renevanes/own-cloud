import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

test("mijn clouds op de telefoon: kort scherm, stappen en een sleutel invullen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  let ingevuld: any = null;
  await page.route("**/api/cluster/clouds", async (r) => {
    const j = await (await r.fetch()).json(), zet = (id: string, w: object) => Object.assign(j.clouds.find((c: { id: string }) => c.id === id), w);
    zet("scaleway", { rollen: [{ soort: "hoofd", plek: "Amsterdam" }, { soort: "opslag", plek: "Amsterdam" }, { soort: "opslag", plek: "Parijs" }] });
    zet("upcloud", { sleutel: true }); if (ingevuld) zet("hetzner", { sleutel: true });
    await r.fulfill({ json: { ...j, enabled: true } });
  });
  await page.route("**/api/cluster/clouds/*/controle", (r) => r.fulfill({ json: { at: 1, controles: [{ wat: "servers", id: "login", label: "Inloggen lukt", ok: !r.request().url().includes("upcloud"), detail: "" }, ...(ingevuld && r.request().url().includes("hetzner") ? [{ wat: "servers", id: "verbruik-mag-niet", label: "Verbruik lezen", ok: null, detail: "Deze sleutel mag je verbruik niet lezen." }] : [])] } }));
  await page.route("**/api/security/clouds/hetzner", (r) => { ingevuld = r.request().postDataJSON(); return r.fulfill({ json: { ok: true, magVerbruik: false } }); });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/clouds");
  const root = page.locator('.settings-sec[data-sec="clouds"]'), dlg = page.locator("dialog[open]");
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  await expect(root.locator('[data-cloud="scaleway"]')).toContainText("Hoofdcloud in Amsterdam, Opslag in Amsterdam, Opslag in Parijs");
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThan(1.15); await shot("lijst");
  await root.locator("summary", { hasText: "Klaar om te gebruiken" }).click(); await expect(root.locator('[data-cloud="upcloud"]')).toContainText("Sleutel werkt niet");
  await root.locator("summary", { hasText: "Nog niet ingesteld" }).click(); await shot("niet");
  await root.locator('[data-cloud="hetzner"]').click();
  await expect(dlg).toContainText("Read & Write"); await expect(dlg.locator("ol a").first()).toHaveAttribute("href", "https://console.hetzner.com"); await shot("hetzner");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dlg.locator("input[name=token]").fill("een-token"); await dlg.locator("input[name=wachtwoord]").fill("browser-test-password"); await dlg.locator("button.primary").click();
  // Mag de sleutel je verbruik niet lezen, dan staat meteen in beeld wat je nog aanzet.
  await expect(dlg.locator(".note")).toContainText("mag je verbruik niet lezen"); await expect(dlg.locator(".note")).toContainText("rekent je cloud het zelf uit"); await shot("verbruik-mag-niet"); await dlg.locator("[data-dicht]").click();
  await expect(dlg).toHaveCount(0); expect(ingevuld).toEqual({ velden: { token: "een-token" }, password: "browser-test-password", code: "" });
  await root.locator("summary", { hasText: "Klaar om te gebruiken" }).click(); await root.locator('[data-cloud="hetzner"]').click();
  await expect(dlg).toContainText("kost nog niets"); await shot("klaar"); await dlg.locator("[data-dicht]").click();
  await root.locator("summary", { hasText: "In gebruik" }).click(); await root.locator('[data-cloud="scaleway"]').click(); await expect(dlg).toContainText("Je gebruikt dit voor"); await shot("scaleway"); await dlg.locator("[data-dicht]").click();
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1100, height: 1000 }); await page.reload(); await expect(root.locator('[data-cloud="hetzner"]')).toBeVisible(); await shot("computer"); }
  expect(errors).toEqual([]);
});
