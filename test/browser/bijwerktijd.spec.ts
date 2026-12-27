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

test("de reserve draait proef: kiezen hoe lang, en daarna afmaken of terug", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  const gestuurd: any[] = [], update: any = { current: "1.299", latest: { version: "1.300" }, available: "1.300", window: [0, 24], plan: { dagen: [1, 2, 3, 4, 5, 6, 7], wacht: 0, pauze: 0, keer: 0, dringend: true, proef: 0, extra: "" }, past: { proef: 60, extra: "ander" }, extra: { zelfde: "Scaleway Amsterdam", ander: "UpCloud Frankfurt", kost: 0.021 }, mode: "auto", failed: null, running: null, teruggegaan: null, wacht: null, checkError: null, rustig: false, terug: [], stil: [], nodes: { een: { version: "1.299", updater: true } } };
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, self: "een", leader: "een", lastSeq: 1, monthlyCost: 5, policy: {}, stores: [], jobs: [], events: [], dns: [], update,
    nodes: [{ id: "een", status: "ready", kind: "data", provider: "hetzner", place: "een", country: "DE", monthly_cost: 5, isSelf: true, isLeader: true, lastContact: Date.now() }] } }));
  await page.route(/api\/cluster\/(update|proef)$/, (r) => { gestuurd.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, update } }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#nodes"); const knop = page.locator("[data-bijwerktijd]"), dlg = page.locator("#bijwerktijdDlg"), vak = page.locator("#updateBox");
  await expect(vak).toContainText("1.300"); if (!(await knop.isVisible())) await page.getByText("Software", { exact: true }).first().click();
  await knop.click(); await dlg.locator("summary", { hasText: "Vangnet" }).click(); await dlg.getByRole("button", { name: "Neem over" }).click(); await expect(dlg.locator("[name=extra]")).toHaveValue("ander"); await expect(dlg.locator("[name=extra]")).toContainText("ongeveer 3 cent per keer"); await page.waitForTimeout(400);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/proefdraaien.png` });
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); expect(gestuurd.pop().plan).toMatchObject({ proef: 60, extra: "ander" });
  update.running = { id: "u", version: "1.300", terug: false, current: null, proef: { tot: Date.now() + 36e5, op: "UpCloud Frankfurt", van: "Scaleway Amsterdam" } };
  await expect(vak).toContainText("draait proef op UpCloud Frankfurt", { timeout: 8000 }); await vak.scrollIntoViewIfNeeded();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/proefloopt.png` });
  await vak.getByRole("button", { name: "Nu afronden" }).click(); await expect.poll(() => gestuurd.pop()).toEqual({ keuze: "door" });
  page.once("dialog", (d) => d.accept()); await vak.getByRole("button", { name: "Vorige versie terug" }).click(); await expect.poll(() => gestuurd.pop()).toEqual({ keuze: "terug" });
  Object.assign(update, { running: null, failed: { version: "1.300", node: "x", error: "hij hield het als hoofdserver niet vol", proef: true, at: 1 } });
  await expect(vak).toContainText("Je cloud draait gewoon door op de vorige versie", { timeout: 8000 });
});

test("zo gaat een update bij jou: loopt mee met je keuzes, en wie wat koos", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  const gestuurd: any[] = [], at = Date.now() - 36e5, n = (id: string, place: string, kind: string) => ({ id, place, kind, status: "ready", provider: "x", isLeader: id === "ams", lastContact: Date.now() });
  const update: any = { current: "1.300", window: [3, 5], hoofd: "ams", extra: { zelfde: "Amsterdam", ander: null, kost: 0.02 }, plan: { dagen: [1, 2, 3, 4, 5, 6, 7], wacht: 0, pauze: 0, keer: 0, dringend: true, proef: 0, extra: "", extraElke: 7, rust: 1, alleen: 30 },
    herkomst: { wie: { "update.tijd": { door: "jij", at } }, laatst: [] } };
  await page.route("**/api/onderhoud", (r) => r.fulfill({ json: { cluster: true, stand: "regel", acties: [{ id: "bijwerken", wijze: "stil", na: 0 }], vragen: [], github: null } }));
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, nodes: [n("ams", "Amsterdam", "data"), n("fra", "Frankfurt", "data"), n("hel", "Helsinki", "witness")], update } }));
  await page.route("**/api/cluster/update", (r) => { gestuurd.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, update } }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/vanzelf"); const root = page.locator('.settings-sec[data-sec="vanzelf"]'), dlg = page.locator("#bijwerktijdDlg");
  await root.locator("summary", { hasText: "Zelf kiezen" }).click(); await root.locator("[data-actie=bijwerken]").click(); await page.locator("#vanzelfDlg").getByRole("button", { name: "Wanneer bijwerken" }).click();
  await dlg.locator("summary", { hasText: "Zo gaat een update" }).click(); const koppen = dlg.locator(".verloop li b");
  await expect(koppen).toHaveText(["Helsinki wordt bijgewerkt", "Frankfurt wordt bijgewerkt", "Frankfurt neemt het over", "Amsterdam wordt bijgewerkt", "Amsterdam neemt de leiding weer over"]);
  if (process.env.SCHERM) await dlg.screenshot({ path: `${process.env.SCHERM}/verloop.png` });
  await dlg.locator("summary", { hasText: "Vangnet" }).click(); await expect(dlg.locator("[name=extraElke]")).toBeHidden(); await dlg.locator("[name=proef]").selectOption("60"); await expect(koppen.nth(3)).toHaveText("1 uur proefdraaien");
  await dlg.locator("[name=extra]").selectOption("zelfde"); await expect(koppen).toHaveCount(8); await expect(koppen.first()).toHaveText("Er komt een extra server bij"); await dlg.locator("[name=extraElke]").selectOption("30");
  await dlg.locator("summary", { hasText: "Wie koos wat" }).click(); await expect(dlg.locator('[data-keuze="update.tijd"]')).toContainText("Door jou gekozen"); await expect(dlg.locator('[data-keuze="update.proef"]')).toContainText("Standaard.");
  if (process.env.SCHERM) { await dlg.locator('[data-keuze="update.tijd"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SCHERM}/wiekoosupdate.png` }); }
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); expect(gestuurd.pop()).toMatchObject({ window: "3-5", plan: { proef: 60, extra: "zelfde", extraElke: 30, rust: 1, alleen: 30 } });
  await root.locator("[data-actie=bijwerken]").click(); await page.locator("#vanzelfDlg").getByRole("button", { name: "Wanneer bijwerken" }).click(); await dlg.locator("summary", { hasText: "Wie koos wat" }).click();
  await dlg.getByRole("button", { name: "Alles naar standaard" }).click(); await expect(dlg.locator("[name=hoe]")).toHaveValue("meteen"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); expect(gestuurd.pop().window).toBe("0-24");
});
