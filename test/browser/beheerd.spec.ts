import { test, expect, type Page } from "@playwright/test";
import { Vault } from "../../src/console/vault.js";
import { getOrder, orderState, setSetting, sha256 } from "../../src/broker/db.js";
import { PUNTEN } from "../../src/broker/gereed.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klantConsole, mollie, ZIN } from "../helpers/klantreis.js";
import { twoDiensten } from "../helpers/two-diensten.js";
// Een cloud die de aanbieder beheert, op een smalle telefoon: de klant kiest het, bestelt en betaalt in de app; de aanbieder volgt het in zijn beheer.
// Wat er achter de schermen gebeurt staat in test/beheerd.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });
const ADRES = "van.der.heijden-oosterhuis@langeklantnaam.test";

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`een cloud die de aanbieder beheert (${taal})`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    Object.assign(process.env, Object.fromEntries(["EIGEN_DESEC_URL", "EIGEN_DIENST_URL", "EIGEN_AANBIEDERS_URL", "EIGEN_GITHUB_API", "EIGEN_DOH_URLS"].map((k) => [k, "http://127.0.0.1:9"])));
    const nl = taal === "nl", w = await twoDiensten(), { A } = w, { ctx } = A.broker, { db } = ctx, c = await klantConsole(), fout: string[] = [], echt = PUNTEN.map((p) => p.feiten);
    const kijk = async (p: Page, naam: string) => {
      if (process.env.KIJK) await p.screenshot({ path: `${process.env.KIJK}/${taal}-beheerd-${naam}.png`, fullPage: true });
      for (const x of await p.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`);
    };
    try {
      Object.assign(ctx, { zonderSlot: false }); A.cfg.mollie.apiKey = "live_mollie"; A.cfg.company.name = "Testbedrijf B.V.";
      PUNTEN.forEach((p) => { p.feiten = undefined; });
      setSetting(db, "gereed", Object.fromEntries(PUNTEN.map((p) => [p.id, { by: "x", at: 1, bewijs: "Nagelopen in de test" }])));
      setSetting(db, "brand", { contact: { email: "hallo@dienst.test" }, privacyUrl: "https://dienst.test/privacy" }); setSetting(db, "bestellen", { open: true, wie: "wachtlijst", at: 1, by: "s" });
      db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('s', 'kim@dienst.test', 'Kim', 'eigenaar', 1)").run();
      db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, 's', ?, ?)").run(sha256("a".repeat(64)), Date.now(), Date.now());
      db.prepare("INSERT INTO wachtlijst (id, email, naam, hoe, taal, via, stand, created_at, besluit_at) VALUES ('w1', ?, 'Burgemeester van der Heijden-Oosterhuis', 'beheerd', ?, 'web', 'toegelaten', 1, ?)").run(ADRES, taal, Date.now());

      const beheer = await (await browser.newContext({ locale, viewport: { width: 360, height: 780 } })).newPage();
      await beheer.addInitScript(volgLaden); await beheer.addInitScript(() => sessionStorage.setItem("eigen-dienst-staff", "a".repeat(64)));
      const naar = async (h: string) => { await beheer.goto("about:blank"); await beheer.goto(`${A.PUBLIC}/beheer/#/${h}`); await expect(beheer.locator("#root h1")).toBeVisible(); };
      // Op de telefoon is elk kopje een blok met hooguit één open; ze komen er pas als alles is opgehaald.
      const openen = async (wat: string) => { const d = beheer.locator("details.fold", { has: beheer.locator(wat) }); await expect(d).toHaveCount(1); await d.evaluate((x) => { (x as HTMLDetailsElement).open = true; }); await expect(beheer.locator(wat)).toBeVisible(); };
      await naar("clouds"); await openen('a[href="#/wachtlijst/w1"]'); await expect(beheer.locator("#root")).toContainText(nl ? "Toegelaten, nog niet besteld" : "Let in, not ordered yet"); await kijk(beheer, "onderweg");
      await naar("aanbod"); await openen("#beheerAanbod"); await expect(beheer.locator("#beheerAanbod [name=aan]")).toBeChecked(); await kijk(beheer, "aanbod");

      // De app: de keuze van de wachtlijst staat al aan.
      await c.app.listen({ port: 0, host: "127.0.0.1" });
      const url = `http://127.0.0.1:${(c.app.server.address() as { port: number }).port}`;
      await page.addInitScript(volgLaden); await page.addInitScript(() => { window.open = () => null; });
      const doe = (pad: string, data: object = {}) => page.evaluate(async ([pad, data]) => { const r = await fetch(pad as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) throw new Error(await r.text()); }, [pad, data] as const);
      await page.goto(url);
      await doe("/api/setup/create", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: ADRES, passphrase: ZIN });
      await doe("/api/key/later"); await doe("/api/dienst/select", { url: A.PUBLIC });
      await page.goto("about:blank"); await page.goto(`${url}/#regelen`); await page.locator("[data-bundle=compleet]").click();
      await page.locator("[data-inlog=adres] button").click(); await page.locator("[name=code]").fill(await w.code(A, ADRES)); await page.locator("[data-inlog=code] button.primary").click();
      await expect(page.locator("[name=beheerd]")).toBeChecked(); await page.locator("[name=dmode][value=own]").check(); await kijk(page, "bestellen");
      await page.locator("[name=terms]").check(); await page.locator(".next button.primary").click(); await expect(page.locator("#betaal")).toBeVisible();
      const id = (await (await page.request.get(`${url}/api/config`)).json()).dienst.orderId as string;
      await naar("clouds"); await openen(`a[href="#/klant/${id}"]`); await expect(beheer.locator("#root")).toContainText(nl ? "Heeft besteld, nog niet betaald" : "Ordered, not paid yet");
      await mollie(w).rondAf(id); await expect(page.locator("#nx")).toBeVisible();
      // Doen alsof de cloud draait en zich meldt.
      db.prepare("INSERT INTO health (order_id, healthy, problems, nodes, version, reported_at) VALUES (?, 1, '[]', '[]', '1.240', ?)").run(id, Date.now());
      await naar("clouds?toon=beheerd"); await expect(beheer.locator("nav.tabs [aria-current]")).toHaveText(nl ? "Wij beheren (1)" : /\(1\)/); await expect(beheer.locator(`a[href="#/klant/${id}"]`)).toHaveCount(1); await kijk(beheer, "clouds");

      // Bij de klant: een server opnieuw starten, en wie beheert.
      w.up.st.scw.servers.push({ id: "srv-1", name: "vanes-1", zone: "nl-ams-1", project: orderState(getOrder(db, id)!).projectId, state: "running", commercial_type: "DEV1-S", creation_date: "2026-12-01T00:00:00Z" });
      await naar(`klant/${id}`); await openen("#beheerWissel"); await kijk(beheer, "klant"); await naar(`klant/${id}`); await openen("#servers");
      await beheer.locator("#servers").click(); await expect(beheer.locator("[data-herstart]")).toBeVisible(); await kijk(beheer, "servers"); await openen("#servers");
      await beheer.locator("[data-herstart]").click(); await expect(beheer.locator("#confirmYes")).toBeVisible(); await beheer.locator("#confirmYes").click();
      await expect(beheer.locator("#toast")).toHaveText(nl ? "De server herstart" : "The server is restarting");
      expect(w.up.calls.some((x) => x.path.endsWith("/srv-1/action") && x.body.action === "reboot")).toBe(true);

      // De klant ziet bij Abonnement wat het inhoudt, en kan het zelf gaan doen.
      await page.goto("about:blank"); await page.goto(url); await doe("/api/lock");
      const kluis = new Vault(process.env.EIGEN_VAULT!); kluis.unlock(ZIN); Object.assign(kluis.config!.console, { done: true, step: "klaar" }); kluis.save();
      await doe("/api/unlock", { passphrase: ZIN }); await page.goto("about:blank"); await page.goto(url);
      const abo = page.locator("#abo"); await abo.locator("details.fold summary").first().click();
      await expect(abo.locator(".abo")).toContainText(nl ? "Je aanbieder beheert je cloud" : "Your provider manages your cloud");
      await abo.locator("[data-a=beheer]").click(); await expect(abo.locator("#aboExtra")).toContainText(nl ? "De herstelsleutel heb jij alleen" : "Only you have the recovery key"); await kijk(page, "abonnement");
      await abo.locator("#bwissel").click(); await expect(abo.locator("#amsg")).toHaveText(nl ? "Je beheert je cloud nu zelf." : "You now manage your cloud yourself.");
      expect(orderState(getOrder(db, id)!).beheerd).toBe(false);
      await naar(`klant/${id}`); await openen("#beheerWissel"); await beheer.locator("#beheerWissel").click(); await beheer.locator("#confirmYes").click();
      await expect.poll(() => orderState(getOrder(db, id)!).beheerd).toBe(true);
      expect([...new Set(fout)]).toEqual([]);
    } finally { PUNTEN.forEach((p, i) => { p.feiten = echt[i]; }); await c.stop(); await w.close(); }
  });
});
