import { test, expect, type Page } from "@playwright/test";
import { Vault } from "../../src/console/vault.js";
import { suspendOrder } from "../../src/broker/ops.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klantConsole, mollie, ZIN } from "../helpers/klantreis.js";
import { twoDiensten } from "../helpers/two-diensten.js";
// Wat een klant ziet van bestellen tot opzeggen, op een smalle telefoon: de echte console en Dienst, nagebootste betalingen. Wat er per maand gebeurt
// staat in test/klantreis.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });
const KLANT = "klant@elders.test";

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`de klantreis op het scherm (${taal})`, async ({ page }) => {
    test.setTimeout(120_000);
    // Nooit naar buiten: elke dienst die Beheer kent staat hier op een poort waar niets luistert.
    Object.assign(process.env, Object.fromEntries(["EIGEN_DESEC_URL", "EIGEN_DIENST_URL", "EIGEN_AANBIEDERS_URL", "EIGEN_GITHUB_API", "EIGEN_DOH_URLS"].map((k) => [k, "http://127.0.0.1:9"])));
    const w = await twoDiensten(), { A } = w, m = mollie(w), c = await klantConsole(), fout: string[] = [];
    try {
      await c.app.listen({ port: 0, host: "127.0.0.1" });
      const url = `http://127.0.0.1:${(c.app.server.address() as { port: number }).port}`;
      await page.addInitScript(volgLaden);
      page.on("dialog", (d) => void d.accept());
      const betaalpaginas: string[] = [];
      await page.exposeFunction("geopend", (u: string) => { betaalpaginas.push(u); });
      await page.addInitScript(() => { window.open = (u) => { (window as unknown as { geopend: (u: string) => void }).geopend(String(u)); return null; }; });
      const doe = (pad: string, data: object = {}) => page.evaluate(async ([pad, data]) => { const r = await fetch(pad as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) throw new Error(await r.text()); }, [pad, data] as const);
      const kijk = async (naam: string) => { for (const x of await page.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`); };
      const bestelling = async (p: Page) => (await (await p.request.get(`${url}/api/config`)).json()).dienst.orderId as string;
      const bestel = async () => {
        await page.locator("[name=dmode][value=own]").check(); await page.locator("[name=terms]").check();
        await page.locator(".next button.primary").click(); await expect(page.locator("#betaal")).toBeVisible();
        return bestelling(page);
      };

      await page.goto(url);
      await doe("/api/setup/create", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: KLANT, passphrase: ZIN });
      await doe("/api/key/later"); await doe("/api/dienst/select", { url: A.PUBLIC });
      await page.goto("about:blank"); await page.goto(`${url}/#regelen`);
      await page.locator("[data-bundle=compleet]").click(); await kijk("inloggen");
      await page.locator("[data-inlog=adres] button").click(); await page.locator("[name=code]").fill(await w.code(A, KLANT)); await page.locator("[data-inlog=code] button.primary").click();
      await expect(page.locator("[name=terms]")).toBeVisible(); await kijk("bestellen");

      // Afgebroken bij de bank: het scherm zegt het en je kunt verder.
      const eerste = await bestel(); await kijk("wachten op de betaling");
      await m.rondAf(eerste, "canceled");
      await expect(page.locator("h1")).toHaveText(taal === "nl" ? "De betaling is niet afgerond" : "The payment was not completed"); await kijk("afgebroken");
      const paginas = betaalpaginas.length; await page.locator("#betaal").click();
      await expect.poll(() => betaalpaginas.length, { message: "een nieuwe betaalpagina" }).toBe(paginas + 1);
      await page.locator("#anders").click(); await expect(page.locator("[data-bundle=compleet]")).toBeVisible();
      await page.locator("[data-bundle=compleet]").click();
      const id = await bestel(); expect(id).not.toBe(eerste);
      await m.rondAf(id); await expect(page.locator("#nx")).toBeVisible(); await kijk("klaar");

      // Doen alsof de cloud draait; met een echte staat het in test/klantreis-cloud.test.ts.
      await page.goto("about:blank"); await page.goto(url); await doe("/api/lock");
      const kluis = new Vault(process.env.EIGEN_VAULT!); kluis.unlock(ZIN); Object.assign(kluis.config!.console, { done: true, step: "klaar" }); kluis.save();
      await doe("/api/unlock", { passphrase: ZIN });
      const abo = page.locator("#abo"), knop = (a: string) => abo.locator(`[data-a=${a}]`);
      const open = async (naam: string, zelfOpen = false) => {
        await page.goto("about:blank"); await page.goto(url);
        const vak = abo.locator("details.fold").first(); await expect(vak).toBeAttached();
        if (!zelfOpen) await vak.locator("summary").first().click();
        await expect(abo.locator(".panel").first()).toBeVisible(); await kijk(naam);
      };
      await open("abonnement"); await expect(knop("cancel")).toBeVisible(); await expect(knop("settle")).toHaveCount(0);

      // Is er iets met betalen, dan staat het vanzelf open.
      m.lopend()[0].nextPaymentDate = new Date().toISOString().slice(0, 10); await m.incasso("failed");
      await open("niet gelukt", true); await expect(knop("settle")).toBeVisible();
      await suspendOrder(A.broker.ctx, id); await open("opgeschort", true);
      await expect(knop("bundle")).toHaveCount(0); await expect(knop("overstap")).toHaveCount(0);
      await knop("settle").click(); await expect.poll(() => betaalpaginas.length).toBeGreaterThan(paginas + 2);
      await m.rondAf(id);
      await expect(abo.locator("#amsg")).toHaveText(taal === "nl" ? "Je betaling is binnen." : "Your payment has arrived."); await expect(knop("settle")).toHaveCount(0);

      await knop("bundle").click(); await kijk("ander pakket"); await abo.locator("#bf [value=ruim]").check(); await abo.locator("#bf button").click();
      await expect(abo.locator("#amsg")).toContainText("Ruim");
      await knop("cancel").click(); await expect(knop("resume")).toBeVisible(); await kijk("opgezegd");
      await expect(abo.locator("a[data-cloud]")).toHaveAttribute("href", "https://cloud.vanes.test/#instellingen/gegevens");

      // Lang niet geweest: inloggen op dezelfde plek, en dan verder.
      A.broker.ctx.db.prepare("DELETE FROM sessions").run();
      await open("opnieuw inloggen"); await expect(abo.locator("[data-inlog=adres]")).toContainText(KLANT);
      await abo.locator("[data-inlog=adres] button").click(); await abo.locator("[name=code]").fill(await w.code(A, KLANT)); await abo.locator("[data-inlog=code] button.primary").click();
      await knop("resume").click(); await expect(knop("cancel")).toBeVisible();
      expect([...new Set(fout)]).toEqual([]);
    } finally { await c.stop(); await w.close(); }
  });
});
