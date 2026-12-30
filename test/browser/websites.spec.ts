import { test, expect } from "@playwright/test";

test("facturen ophalen bij een website: toevoegen, wachtwoord in de app, en wat er misging", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } });
  await page.setViewportSize({ width: 390, height: 780 });
  // De app: onthoudt wat de pagina vraagt. Het wachtwoord zelf komt hier nooit langs.
  await page.addInitScript(() => { const w = window as unknown as Record<string, unknown>; w.app = []; const bekend: string[] = JSON.parse(sessionStorage.zonder ?? "[]");
    w.EigenPhone = { info: () => "null", websites: () => JSON.stringify({ bekend, zonder: JSON.parse(sessionStorage.zonder ?? "[]"), bezig: null }), websiteOphalen: (id: string, kijk: boolean) => (w.app as unknown[]).push(["ophalen", kijk]), websiteVergeet: () => (w.app as unknown[]).push(["vergeet"]),
      websiteGegevens: (id: string, naam: string, domeinen: string) => { (w.app as unknown[]).push(["gegevens", naam, domeinen]); bekend.push(id); setTimeout(() => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "website", id } })), 50); } }; });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/w-${n}.png` }); } };
  await page.goto("/#werk/inkoop"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.locator("#werkNieuw").click(); await foto("erbij"); await page.locator('[data-bij="website"]').click(); await expect(page).toHaveURL(/#werk\/inkoop\/websites$/); await expect(page.locator("#werkTitel")).toHaveText("Websites"); await foto("leeg");
  await page.locator('[data-website-doe="erbij"]').click(); await foto("kies"); await page.locator('#werkDlg [data-v="-1"]').click();
  const f = page.locator("#werkDlg form"); await f.locator("[name=naam]").fill("Ziggo Zakelijk"); await foto("nieuw"); expect(await f.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await f.locator("summary").click(); await f.locator("[name=domeinen]").fill("vodafone.nl vodafoneziggo.nl"); await f.locator("summary").click();
  await f.locator("[name=adres]").fill("http://ziggo.nl"); await f.locator("button.primary").click(); await expect(f.locator(".error")).toContainText("https");
  await f.locator("[name=adres]").fill("https://www.ziggo.nl/mijn"); await f.locator("[name=schema]").selectOption("week"); await f.locator("[name=dag]").selectOption("3"); await f.locator("button.primary").click();
  await expect(page.locator("#werkDlg [data-w=kijk]")).toBeVisible(); await foto("een");
  expect(await page.evaluate("window.app")).toEqual([["gegevens", "Ziggo Zakelijk", '["ziggo.nl","vodafone.nl","vodafoneziggo.nl"]']]);
  await page.locator("#werkDlg [data-w=kijk]").click(); expect(await page.evaluate("window.app.at(-1)")).toEqual(["ophalen", true]);
  const id = (await (await request.get("/api/inkoop-websites", { headers })).json()).items[0].id;
  await request.post(`/api/inkoop-websites/${id}/klaar`, { headers, data: { reden: "code", nieuw: 0, gehad: [], volledig: false } });
  await page.reload(); await expect(page.locator("#websiteLijst")).toContainText("Log nog één keer in op deze telefoon"); await foto("lijst");
  await page.locator("[data-website]").click(); await expect(page.locator("#werkDlg")).toContainText("De website vraagt een code"); await page.locator("#werkDlg [data-w=gegevens]").click(); await expect(page.locator("#websiteLijst")).toContainText("zelf even inloggen"); await foto("fout");
  // Een extra adres: de app vraagt het wachtwoord opnieuw. Alleen de naam wijzigen: niet.
  const wijzig = async (wat: (v: typeof f) => Promise<void>) => { if (!(await page.locator("#werkDlg").evaluate((d: HTMLDialogElement) => d.open))) await page.locator("[data-website]").click(); await page.locator("#werkDlg [data-w=wijzig]").click(); await wat(f); await f.locator("button.primary").click(); };
  const vragen = () => page.evaluate("window.app.filter((a) => a[0] === 'gegevens').length"), eerst = await vragen() as number;
  await wijzig(async (v) => { await v.locator("[name=naam]").fill("Ziggo"); }); await expect(page.locator("#websiteLijst")).toContainText("Ziggo"); await expect(page.locator("#werkDlg")).not.toBeVisible(); expect(await vragen()).toBe(eerst);
  await wijzig(async (v) => { await v.locator("summary").click(); await foto("meer"); await v.locator("[name=domeinen]").fill("vodafone.nl, login.voorbeeld.nl"); }); await expect.poll(vragen).toBe(eerst + 1); expect(await page.evaluate("window.app.at(-1)[2]")).toBe('["ziggo.nl","vodafone.nl","voorbeeld.nl"]');
  await expect(page.locator("#werkDlg [data-w=wijzig]")).toBeVisible(); page.once("dialog", (d) => void d.accept()); await page.locator("#werkDlg [data-w=wijzig]").click(); await f.locator("[data-weg]").click(); await expect(page.locator('[data-website-doe="erbij"]')).toHaveClass(/primary/); expect(await page.evaluate("window.app.at(-1)")).toEqual(["vergeet"]);
  expect(fouten).toEqual([]);
});

test("KPN, Ziggo en Cursor: aantikken en alleen nog inloggen, met of zonder wachtwoord in de app", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers, data: { soort: "zelfstandige" } }); await page.setViewportSize({ width: 390, height: 780 });
  await page.addInitScript(() => { const w = window as unknown as Record<string, unknown>, zonder = JSON.parse(sessionStorage.zonder ?? "[]"); w.app = [];
    w.EigenPhone = { info: () => "null", websites: () => JSON.stringify({ bekend: zonder, zonder, bezig: null }), websiteOphalen: (id: string, kijk: boolean) => { (w.app as unknown[]).push(["ophalen", kijk]); zonder.push(id); sessionStorage.zonder = JSON.stringify(zonder); }, websiteVergeet: () => {}, websiteGegevens: (_: string, naam: string) => (w.app as unknown[]).push(["gegevens", naam]) }; });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/w3-${n}.png` }); } }, dlg = page.locator("#werkDlg");
  await page.goto("/#werk/inkoop/websites"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const erbij = async (naam: string) => { await page.locator('[data-website-doe="erbij"]').click(); await dlg.locator("[data-v]").filter({ has: page.locator("b", { hasText: new RegExp(`^${naam}$`) }) }).click(); await expect(dlg.locator("h3")).toHaveText(naam); await foto(naam); };
  await erbij("KPN"); await expect(dlg).toContainText("stuurt je een code"); await expect(dlg.locator(".werk-acties button.primary")).toHaveText("Wachtwoord invullen"); await dlg.locator("[data-w=gegevens]").click(); expect(await page.evaluate("window.app")).toEqual([["gegevens", "KPN"]]);
  await erbij("KPN Zakelijk"); await expect(dlg).toContainText("ook mailen"); await dlg.locator("[data-close]").first().click();
  await erbij("Ziggo"); await dlg.locator("[data-close]").first().click(); await erbij("Ziggo"); await dlg.locator("[data-close]").first().click();
  await erbij("Cursor"); await expect(dlg).toContainText("De knop van Google"); await expect(dlg.locator(".werk-acties button.primary")).toHaveText("Inloggen op de website"); await dlg.locator(".werk-acties button.primary").click(); expect(await page.evaluate("window.app.at(-1)")).toEqual(["ophalen", true]);
  const items = (await (await request.get("/api/inkoop-websites", { headers })).json()).items; expect(items.map((w: { naam: string }) => w.naam)).toEqual(["Cursor", "KPN", "KPN Zakelijk", "Ziggo"]); expect(items[0].alleDomeinen).toEqual(["cursor.com", "grok.com", "x.ai", "spacexsi.com", "cursor.sh"]);
  // Terug uit de app: de lijst weet meteen dat je hier zelf inlogt. Later uitgelogd: dan zegt hij dat, en vraagt hij niet om een wachtwoord.
  const rij = page.locator(`[data-website="${items[0].id}"]`); await expect(rij).toContainText("Log nog één keer in"); await page.evaluate((id) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "website", id } })), items[0].id); await expect(rij).toContainText("Nog niet opgehaald"); await foto("lijst");
  await request.post(`/api/inkoop-websites/${items[0].id}/klaar`, { headers, data: { reden: "gegevens", nieuw: 0, gehad: [], volledig: false } }); await page.reload(); await rij.click(); await expect(dlg).toContainText("De website heeft je uitgelogd"); await expect(dlg.locator(".werk-acties button.primary")).toHaveText("Meekijken"); await foto("uitgelogd");
  expect(fouten).toEqual([]);
});
