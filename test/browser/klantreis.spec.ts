import { test, expect } from "@playwright/test";
import { Vault } from "../../src/console/vault.js";
import { suspendOrder } from "../../src/broker/ops.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klantConsole, mollie, ZIN } from "../helpers/klantreis.js";
import { alleenDeze, klantscherm } from "../helpers/klantscherm.js";
import { twoDiensten } from "../helpers/two-diensten.js";
// Wat een klant ziet van bestellen tot opzeggen, op een smalle telefoon: de echte console en Dienst, nagebootste betalingen. Wat er per maand gebeurt
// staat in test/klantreis.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });
const KLANT = "klant@elders.test";

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`de klantreis op het scherm (${taal})`, async ({ page }) => {
    test.setTimeout(120_000);
    const w = await twoDiensten(), { A } = w, sluit = await alleenDeze(A), m = mollie(w), c = await klantConsole(), fout: string[] = [];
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
      const k = klantscherm(page, url, w), kop = (nl: string, en: string) => expect(page.locator("h1")).toHaveText(taal === "nl" ? nl : en), staat = async (pad: string) => (await page.request.get(url + pad)).json();

      // Van het eerste scherm tot bestellen: je e-mailadres, je adres (met een vrije naam vast ingevuld) en je pakket.
      await k.begin(kijk); await kijk("inloggen"); await k.inloggen(KLANT);
      await expect(page.locator("[name=naam]")).toHaveValue("klant"); await expect(page.locator("#vrij")).toHaveClass(/ok/); await kijk("adres");
      await page.locator("[name=soort][value=buy]").check(); await page.locator("[name=domein]").fill("vanes.test"); await kijk("nieuw domein"); await page.locator(".next button.primary").click();
      await kop("Op wiens naam?", "In whose name?"); await kijk("houder"); await page.locator("[data-back]").click();
      await k.eigenDomein("vanes.test"); await kijk("bestellen"); expect((await staat("/api/config")).alertEmail).toBe(KLANT);
      await page.reload(); await expect(page.locator("[name=terms]")).toBeVisible(); // onderbroken: je gaat verder waar je was

      // Afgebroken bij de bank: het scherm zegt het en je kunt verder.
      const eerste = await k.bestel(); await kijk("wachten op de betaling");
      await m.rondAf(eerste, "canceled");
      await expect(page.locator("h1")).toHaveText(taal === "nl" ? "De betaling is niet afgerond" : "The payment was not completed"); await kijk("afgebroken");
      const paginas = betaalpaginas.length; await page.locator("#betaal").click();
      await expect.poll(() => betaalpaginas.length, { message: "een nieuwe betaalpagina" }).toBe(paginas + 1);
      await page.locator("#anders").click(); await expect(page.locator("[name=terms]")).toBeVisible();
      const id = await k.bestel(); expect(id).not.toBe(eerste);

      // Na het betalen bewaar je je herstelsleutel. Daarna start de cloud zonder dat je nog iets doet.
      let gestart = 0; await page.route("**/api/launch", (r) => { gestart++; return gestart === 1 ? r.fulfill({ status: 503, json: { error: taal === "nl" ? "Bij Hetzner Falkenstein zijn nu geen servers van dit formaat over" : "Hetzner Falkenstein has no servers of this size left right now" } }) : r.fulfill({ json: { ok: true } }); });
      await m.rondAf(id); await kop("Bewaar je herstelsleutel", "Save your recovery key"); await kijk("herstelsleutel"); expect(gestart).toBe(0);
      await page.locator("#kNext").click(); await expect.poll(() => gestart, { message: "de cloud start vanzelf" }).toBe(1);
      // Even geen servers over: de klant leest dat wachten genoeg is, en gaat verder als hij de app weer opent.
      await expect(page.locator("#dmsg")).toContainText(taal === "nl" ? "van dit formaat over. Dat gaat vanzelf voorbij" : "left right now. This passes by itself"); await kijk("geen-voorraad");
      await page.reload(); await expect.poll(() => gestart, { message: "bij het openen meteen opnieuw" }).toBe(2);

      // Doen alsof de cloud draait; met een echte staat het in test/klantreis-cloud.test.ts.
      await page.goto("about:blank"); await page.goto(`${url}/#wachtwoorden`); await doe("/api/lock");
      const kluis = new Vault(process.env.EIGEN_VAULT!); kluis.unlock(ZIN); Object.assign(kluis.config!.console, { done: true, step: "klaar" }); kluis.save();
      await doe("/api/unlock", { passphrase: ZIN });
      const abo = page.locator("#abo"), knop = (a: string) => abo.locator(`[data-a=${a}]`);
      const open = async (naam: string, zelfOpen = false) => {
        await page.goto("about:blank"); await page.goto(url); await expect(page.locator(".dash.huur h1")).toBeVisible();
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
    } finally { sluit(); await c.stop(); await w.close(); }
  });
});
