import { test, expect, type Page } from "@playwright/test";
import { Vault } from "../../src/console/vault.js";
import { HETZNER_BUNDLES } from "../../src/broker/config.js";
import { setSetting, sha256 } from "../../src/broker/db.js";
import { voorbeeld } from "../../src/broker/juridisch.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klantConsole, mollie, ZIN } from "../helpers/klantreis.js";
import { alleenDeze, klantscherm } from "../helpers/klantscherm.js";
import { twoDiensten } from "../helpers/two-diensten.js";
// Een jaar vast, op een smalle telefoon: de eigenaar zet het aan en neemt een lagere prijs over, de klant kiest het en ziet het bij zijn abonnement.
// Wat het mag kosten en wat er dat jaar gebeurt staat in test/dienst-jaar.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`een jaar vastleggen (${taal})`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const nl = taal === "nl", w = await twoDiensten(), { A } = w, { ctx } = A.broker, { db } = ctx, c = await klantConsole(), sluit = await alleenDeze(A), fout: string[] = [];
    const kijk = async (p: Page, naam: string) => {
      if (process.env.KIJK) await p.screenshot({ path: `${process.env.KIJK}/${taal}-jaar-${naam}.png`, fullPage: true });
      for (const x of await p.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`);
    };
    try {
      ctx.cfg.bundles = HETZNER_BUNDLES.map((b) => structuredClone(b)); ctx.cfg.hetzner.token = "t";
      db.prepare("DELETE FROM settings WHERE key = 'vaste_vergoeding'").run();
      db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('s', 'kim@dienst.test', 'Kim', 'eigenaar', 1)").run();
      db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, 's', ?, ?)").run(sha256("a".repeat(64)), Date.now(), Date.now());
      const beheer = await (await browser.newContext({ locale, viewport: { width: 360, height: 780 } })).newPage();
      await beheer.addInitScript(volgLaden); await beheer.addInitScript(() => sessionStorage.setItem("eigen-dienst-staff", "a".repeat(64)));
      const naar = async (h: string) => { await beheer.goto("about:blank"); await beheer.goto(`${A.PUBLIC}/beheer/#/${h}`); await expect(beheer.locator("#root h1")).toBeVisible(); };
      // Op de telefoon is elk kopje een blok met hooguit één open.
      const openen = async (wat: string) => { const d = beheer.locator("details.fold", { has: beheer.locator(wat) }); await expect(d).toHaveCount(1); await d.evaluate((x) => { (x as HTMLDetailsElement).open = true; }); await expect(beheer.locator(wat).first()).toBeVisible(); };

      // De eigenaar vult in wat een server kost, per maand en bij een jaar vooruit.
      await naar("kosten"); await openen("#cf"); await beheer.locator('[name="s:cx23"]').fill("4,49"); await beheer.locator('[name="j:cx23"]').fill("3,81"); await kijk(beheer, "kosten");
      await beheer.locator("#cf button.primary").click(); await expect.poll(() => ctx.cfg.costs.serversJaar?.cx23).toBe("3.81");
      // De prijs die daarbij hoort, met dezelfde vergoeding.
      await naar("prijs"); await openen("[data-over=klein]"); await expect(beheer.locator("li", { has: beheer.locator("[data-over=klein]") })).toContainText(nl ? "€ 16,13" : "€ 16.13"); await kijk(beheer, "gelijk");
      await beheer.locator("[data-over=klein]").click(); await beheer.locator("#confirmYes").click(); await expect.poll(() => ctx.cfg.bundles[0].monthly.value).toBe("16.13");
      await openen("#jaar"); await beheer.locator("#jaar [name=aan]").check(); await beheer.locator("#jaar button.primary").click();
      await expect(beheer.locator("#jaar .note.warn")).toContainText(nl ? "Klanten zien de keuze nog niet" : "Customers do not see the choice yet"); await openen("#jaar"); await kijk(beheer, "aan");
      await beheer.locator("[data-pakket=klein]").fill("1"); await beheer.locator("#jaar button.primary").click(); await expect(beheer.locator("#toast")).toContainText(nl ? "kan niet" : "not possible");
      db.prepare("INSERT INTO legal_docs (kind, version, body, created_at) VALUES ('voorwaarden', 1, ?, 1)").run(voorbeeld(ctx, "voorwaarden"));
      setSetting(db, "brand", { contact: { email: "hallo@dienst.test" }, privacyUrl: "https://dienst.test/privacy" });

      // De klant: per maand staat klaar, een jaar vast is een keuze. Van pakket wisselen houdt die keuze vast.
      await c.app.listen({ port: 0, host: "127.0.0.1" });
      const url = `http://127.0.0.1:${(c.app.server.address() as { port: number }).port}`;
      await page.addInitScript(volgLaden); await page.addInitScript(() => { window.open = () => null; }); page.on("dialog", (d) => { vragen.push(d.message()); void d.dismiss(); }); const vragen: string[] = [];
      const doe = (pad: string, data: object = {}) => page.evaluate(async ([pad, data]) => { const r = await fetch(pad as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) throw new Error(await r.text()); }, [pad, data] as const);
      const k = klantscherm(page, url, w); await k.begin(); await k.inloggen("klant@elders.test"); await k.eigenDomein("vanes.test");
      await expect(page.locator("[name=termijn][value=maand]")).toBeChecked(); await page.locator("[name=termijn][value=jaar]").check();
      await page.locator("[name=bundel][value=compleet]").check(); await expect(page.locator("[name=termijn][value=jaar]")).toBeChecked(); await kijk(page, "bestellen");
      const jaar = (await (await page.request.get(`${A.PUBLIC}/v1/info`)).json()).bundles.find((b: { id: string }) => b.id === "compleet").jaar;
      await expect(page.locator("#termijn")).toContainText(new RegExp(jaar.totaal.replace(".", "[.,]")));
      const id = await k.bestel(), m = mollie(w); expect(m.laatste(id).amount.value).toBe(jaar.totaal); await m.rondAf(id); await expect(page.locator("#kNext")).toBeVisible();
      await naar(`klant/${id}`); await expect(beheer.locator("#root")).toContainText(nl ? "vooruit betaald" : "paid in advance");

      // Bij het abonnement: tot wanneer, geen knoppen om te wijzigen, en opzeggen zegt eerlijk dat er niets terugkomt.
      await expect.poll(() => (db.prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string }).status).toBe("ready");
      await page.goto("about:blank"); await page.goto(`${url}/#wachtwoorden`); await doe("/api/lock");
      const kluis = new Vault(process.env.EIGEN_VAULT!); kluis.unlock(ZIN); Object.assign(kluis.config!.console, { done: true, step: "klaar" }); kluis.save();
      await doe("/api/unlock", { passphrase: ZIN }); await page.goto("about:blank"); await page.goto(url);
      const abo = page.locator("#abo"); await abo.locator("details.fold summary").first().click();
      await expect(abo.locator(".abo")).toContainText(nl ? "Je hebt een jaar vast tot" : "You have committed for a year until"); await expect(abo.locator("[data-a=bundle], [data-a=users]")).toHaveCount(0); await kijk(page, "abonnement");
      await abo.locator("[data-a=cancel]").click(); await expect.poll(() => vragen.length).toBe(1); expect(vragen[0]).toContain(nl ? "je krijgt geen geld terug" : "you get no money back");
      expect([...new Set(fout)]).toEqual([]);
    } finally { sluit(); await c.stop(); await w.close(); }
  });
});
