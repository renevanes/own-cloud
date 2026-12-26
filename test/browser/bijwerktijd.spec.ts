import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block" }); // anders gaan verzoeken buiten page.route om
test("bijwerken op eigen tijden: dagen, uren, aankijken, pauze en een eigen moment", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  const update: any = { available: "1.300", window: [0, 24], plan: { dagen: [1, 2, 3, 4, 5, 6, 7], wacht: 0, pauze: 0, keer: 0, dringend: true } }, gestuurd: any[] = [];
  await page.route("**/api/onderhoud", (r) => r.fulfill({ json: { cluster: true, stand: "regel", acties: [{ id: "bijwerken", wijze: "stil", na: 0 }], vragen: [], github: null } }));
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, update } }));
  await page.route("**/api/cluster/update", (r) => { const b = r.request().postDataJSON(); gestuurd.push(b); update.window = b.window.split("-").map(Number); Object.assign(update.plan, b.plan); return r.fulfill({ json: { ok: true, update } }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/vanzelf"); const root = page.locator('.settings-sec[data-sec="vanzelf"]'), dlg = page.locator("#bijwerktijdDlg");
  const open = async () => { if (!(await root.locator("[data-actie=bijwerken]").isVisible())) await root.locator("summary", { hasText: "Zelf kiezen" }).click(); await root.locator("[data-actie=bijwerken]").click(); await page.locator("#vanzelfDlg").getByRole("button", { name: "Wanneer bijwerken" }).click(); await expect(dlg).toBeVisible(); };
  await open(); await expect(dlg.locator("[data-tijd]")).toBeHidden();
  await dlg.locator("[name=hoe]").selectOption("tijd"); for (const d of ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag"]) await dlg.getByRole("checkbox", { name: d }).uncheck();
  await dlg.locator("[name=van]").selectOption("2"); await dlg.locator("[name=tot]").selectOption("6"); await dlg.locator("[name=wacht]").selectOption("3");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/bijwerktijd.png` });
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); expect(gestuurd.pop()).toEqual({ window: "2-6", plan: { dagen: [6, 7], wacht: 3, dringend: true, pauze: 0 } });
  await open(); await expect(dlg.getByRole("checkbox", { name: "Zaterdag" })).toBeChecked(); await expect(dlg.locator("[name=van]")).toHaveValue("2");
  for (const d of ["Zaterdag", "Zondag"]) await dlg.getByRole("checkbox", { name: d }).uncheck(); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg.locator(".error")).toHaveText("Kies minstens één dag.");
  await dlg.locator("[name=hoe]").selectOption("meteen"); await dlg.locator("[name=pauze]").selectOption("14"); await dlg.locator("summary").click();
  const morgen = new Date(Date.now() + 864e5); morgen.setHours(21, 30, 0, 0); const t = `${morgen.getFullYear()}-${String(morgen.getMonth() + 1).padStart(2, "0")}-${String(morgen.getDate()).padStart(2, "0")}T21:30`;
  await dlg.locator("[name=keer]").fill(t); if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/bijwerktijd-keer.png` });
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); const b = gestuurd.pop(); expect(b.window).toBe("0-24"); expect(b.plan.keer).toBe(await page.evaluate((x) => new Date(x).getTime(), t)); expect(b.plan.pauze).toBeGreaterThan(Date.now() + 13 * 864e5);
  await open(); await expect(dlg.locator("[name=pauze]")).toHaveValue("blijft"); await expect(dlg.locator("[name=keer]")).toHaveValue(t);
  await dlg.locator("[name=pauze]").selectOption("0"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); expect(gestuurd.pop().plan).toEqual({ dagen: [1, 2, 3, 4, 5, 6, 7], wacht: 3, dringend: true, pauze: 0 });
});
