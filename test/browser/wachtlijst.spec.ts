import { test, expect, type Page } from "@playwright/test";
import { setSetting, sha256 } from "../../src/broker/db.js";
import { PUNTEN } from "../../src/broker/gereed.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klantConsole, mollie, ZIN } from "../helpers/klantreis.js";
import { twoDiensten } from "../helpers/two-diensten.js";
// Van inschrijven op de site tot bestellen en betalen, op een smalle telefoon: de openbare pagina, het beheer van de aanbieder en de app van de klant.
// Wat er achter de schermen gebeurt staat in test/wachtlijst.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });
const NAAM = "Burgemeester van der Heijden-Oosterhuis", ADRES = "van.der.heijden-oosterhuis@langeklantnaam.test";

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`van wachtlijst naar klant (${taal})`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    Object.assign(process.env, Object.fromEntries(["EIGEN_DESEC_URL", "EIGEN_DIENST_URL", "EIGEN_AANBIEDERS_URL", "EIGEN_GITHUB_API", "EIGEN_DOH_URLS"].map((k) => [k, "http://127.0.0.1:9"])));
    const nl = taal === "nl", w = await twoDiensten(), { A } = w, { ctx } = A.broker, c = await klantConsole(), fout: string[] = [], echt = PUNTEN.map((p) => p.feiten);
    const kijk = async (p: Page, naam: string, lengte = 1.3) => {
      // Eerst zoals iemand het scherm ziet: meet klapt daarna alles uit.
      const hoog = await p.evaluate(() => document.documentElement.scrollHeight / innerHeight);
      if (hoog > lengte) fout.push(`${naam}: ${hoog.toFixed(2)} scherm lang`);
      if (process.env.KIJK) await p.screenshot({ path: `${process.env.KIJK}/${taal}-${naam}.png`, fullPage: true });
      for (const x of await p.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`);
    };
    try {
      // De aanbieder: het echte slot, echte betalingen (nagebootst), en de acht punten af.
      Object.assign(ctx, { zonderSlot: false }); A.cfg.mollie.apiKey = "live_mollie"; A.cfg.company.name = "Testbedrijf B.V.";
      PUNTEN.forEach((p) => { p.feiten = undefined; });
      setSetting(ctx.db, "gereed", Object.fromEntries(PUNTEN.map((p) => [p.id, { by: "x", at: 1, bewijs: "Nagelopen in de test" }])));
      setSetting(ctx.db, "brand", { contact: { email: "hallo@dienst.test" }, privacyUrl: "https://dienst.test/privacy" });
      ctx.db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('s', 'kim@dienst.test', 'Kim', 'eigenaar', 1)").run();
      ctx.db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, 's', ?, ?)").run(sha256("a".repeat(64)), Date.now(), Date.now());

      const beheer = await (await browser.newContext({ locale, viewport: { width: 360, height: 780 } })).newPage();
      await beheer.addInitScript(volgLaden); await beheer.addInitScript(() => sessionStorage.setItem("eigen-dienst-staff", "a".repeat(64)));
      const naar = async (h: string) => { await beheer.goto("about:blank"); await beheer.goto(`${A.PUBLIC}/beheer/#/${h}`); await expect(beheer.locator("#root h1")).toBeVisible(); };
      await naar("wachtlijst"); await kijk(beheer, "beheer-leeg"); await naar("wachtlijst");
      await beheer.locator("details.fold", { has: beheer.locator("#inst") }).evaluate((d) => { (d as HTMLDetailsElement).open = true; });
      await beheer.locator("#inst [name=open]").check(); await kijk(beheer, "beheer-instellen"); await beheer.locator("#inst button.primary").click();
      await expect(beheer.locator("#toast")).toHaveClass(/show/);

      await page.addInitScript(volgLaden);
      await page.goto(`${A.PUBLIC}/wachtlijst`); await expect(page.locator("h1")).toHaveText(nl ? "Zet jezelf op de wachtlijst" : "Put yourself on the waiting list"); await kijk(page, "inschrijven", 1.3);
      await expect(page.locator("[name=hoe][value=beheerd]")).toBeChecked(); await page.locator("[name=hoe][value=zelf]").check(); await page.locator("[name=naam]").fill(NAAM); await page.locator("[name=email]").fill(ADRES); await page.locator("[name=voor]").selectOption("bedrijf");
      await page.locator("details").evaluate((d) => { (d as HTMLDetailsElement).open = true; }); await page.locator("[name=bundel]").selectOption("compleet"); await page.locator("[name=tekst]").fill("Wij zijn met z'n vieren en willen graag overstappen."); await page.waitForTimeout(2100);
      await page.locator("form button").click(); await expect(page.locator("h1")).toHaveText(nl ? "Je staat op de wachtlijst" : "You are on the waiting list"); await kijk(page, "ingeschreven", 1);
      await page.goto(`${A.PUBLIC}/wachtlijst?taal=${nl ? "en" : "nl"}`); await expect(page.locator("html")).toHaveAttribute("lang", nl ? "en" : "nl");

      // De app: inloggen, en dan zie je dat je op de lijst staat in plaats van een bestelformulier.
      await c.app.listen({ port: 0, host: "127.0.0.1" });
      const url = `http://127.0.0.1:${(c.app.server.address() as { port: number }).port}`, betaal: string[] = [];
      await page.exposeFunction("geopend", (u: string) => { betaal.push(u); });
      await page.addInitScript(() => { window.open = (u) => { (window as unknown as { geopend: (u: string) => void }).geopend(String(u)); return null; }; });
      const doe = (pad: string, data: object = {}) => page.evaluate(async ([pad, data]) => { const r = await fetch(pad as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) throw new Error(await r.text()); }, [pad, data] as const);
      await page.goto(url);
      await doe("/api/setup/create", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: ADRES, passphrase: ZIN });
      await doe("/api/key/later"); await doe("/api/dienst/select", { url: A.PUBLIC });
      await page.goto("about:blank"); await page.goto(`${url}/#regelen`);
      await expect(page.locator(".note.warn a")).toHaveAttribute("href", `${A.PUBLIC}/wachtlijst`); await kijk(page, "app-kiezen", 9);
      const inloggen = async (adres: string) => { await page.locator("[data-inlog=adres] [name=email]").fill(adres); await page.locator("[data-inlog=adres] button").click(); await page.locator("[name=code]").fill(await w.code(A, adres)); await page.locator("[data-inlog=code] button.primary").click(); };
      await page.locator("[data-bundle=compleet]").click(); await inloggen(ADRES);
      await expect(page.locator("h1")).toHaveText(nl ? "Je staat op de wachtlijst" : "You are on the waiting list"); await expect(page.locator("[name=terms]")).toHaveCount(0); await kijk(page, "app-wacht");

      await naar("wachtlijst"); await expect(beheer.locator(".list")).toContainText(NAAM); await kijk(beheer, "beheer-lijst");
      await beheer.locator(".list a").first().click(); await expect(beheer.locator("h1")).toHaveText(NAAM); await kijk(beheer, "beheer-persoon");
      await beheer.locator("[data-doe=toelaten]").click(); await expect(beheer.locator("#tekst")).toHaveValue(nl ? /Je bent aan de beurt/ : /It is your turn/); await kijk(beheer, "beheer-toegelaten");
      await page.locator("#wdoe").click(); await expect(page.locator("h1")).toHaveText(nl ? "Je bent aan de beurt" : "It is your turn"); await kijk(page, "app-bijna");
      await naar("gereed"); await beheer.locator("#wie select").selectOption("wachtlijst"); await kijk(beheer, "beheer-openen"); await beheer.locator("#wie button").click(); await beheer.locator("#confirmYes").click();
      await expect(beheer.locator("p.lead")).toContainText(nl ? "Wie je toelaat van de wachtlijst, kan bestellen" : "Anyone you let in from the waiting list can order");
      await naar("overzicht"); await kijk(beheer, "beheer-overzicht", 9);

      // Nu wel: bestellen en betalen als elke andere klant.
      await page.locator("#wdoe").click(); await expect(page.locator("[name=terms]")).toBeVisible();
      await page.locator("[name=dmode][value=own]").check(); await page.locator("[name=terms]").check(); await page.locator(".next button.primary").click();
      await expect(page.locator("#betaal")).toBeVisible(); await expect.poll(() => betaal.length).toBe(1);
      const id = (await (await page.request.get(`${url}/api/config`)).json()).dienst.orderId as string;
      await mollie(w).rondAf(id); await expect(page.locator("#nx")).toBeVisible();
      await naar("wachtlijst?stand=toegelaten"); await expect(beheer.locator(".list")).toContainText(nl ? "Klant" : "Customer"); await kijk(beheer, "beheer-klant");
      expect([...new Set(fout)]).toEqual([]);
    } finally { PUNTEN.forEach((p, i) => { p.feiten = echt[i]; }); await c.stop(); await w.close(); }
  });

  test(`in de app met één tik op de wachtlijst (${taal})`, async ({ page }) => {
    test.setTimeout(90_000);
    Object.assign(process.env, Object.fromEntries(["EIGEN_DESEC_URL", "EIGEN_DIENST_URL", "EIGEN_AANBIEDERS_URL", "EIGEN_GITHUB_API", "EIGEN_DOH_URLS"].map((k) => [k, "http://127.0.0.1:9"])));
    const nl = taal === "nl", w = await twoDiensten(), { A } = w, { ctx } = A.broker, c = await klantConsole(), fout: string[] = [];
    try {
      Object.assign(ctx, { zonderSlot: false }); A.cfg.mollie.apiKey = "live_mollie"; A.cfg.company.name = "Testbedrijf B.V.";
      setSetting(ctx.db, "brand", { contact: { email: "hallo@dienst.test" }, privacyUrl: "https://dienst.test/privacy" }); setSetting(ctx.db, "wachtlijst", { open: true });
      await c.app.listen({ port: 0, host: "127.0.0.1" });
      const url = `http://127.0.0.1:${(c.app.server.address() as { port: number }).port}`;
      const doe = (pad: string, data: object = {}) => page.evaluate(async ([pad, data]) => { const r = await fetch(pad as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) throw new Error(await r.text()); }, [pad, data] as const);
      await page.addInitScript(volgLaden); await page.goto(url);
      await doe("/api/setup/create", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: ADRES, passphrase: ZIN });
      await doe("/api/key/later"); await doe("/api/dienst/select", { url: A.PUBLIC });
      await page.goto("about:blank"); await page.goto(`${url}/#regelen`); await page.locator("[data-bundle=compleet]").click();
      await page.locator("[data-inlog=adres] button").click(); await page.locator("[name=code]").fill(await w.code(A, ADRES)); await page.locator("[data-inlog=code] button.primary").click();
      await expect(page.locator("#wdoe")).toHaveText(nl ? "Zet me op de wachtlijst" : "Put me on the waiting list");
      for (const x of await page.evaluate(meet) as string[]) fout.push(x);
      await expect(page.locator("[name=beheerd]")).toBeChecked(); await page.locator("#wdoe").click(); await expect(page.locator("h1")).toHaveText(nl ? "Je staat op de wachtlijst" : "You are on the waiting list");
      expect(A.broker.ctx.db.prepare("SELECT hoe FROM wachtlijst").pluck().all()).toEqual(["beheerd"]);
      expect(ctx.db.prepare("SELECT email, via, bundel, taal FROM wachtlijst").get()).toEqual({ email: ADRES, via: "app", bundel: "compleet", taal });
      expect([...new Set(fout)]).toEqual([]);
    } finally { await c.stop(); await w.close(); }
  });
});
