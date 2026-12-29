import { test, expect, type Page } from "@playwright/test";
import { getOrder, sha256 } from "../../src/broker/db.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klantConsole } from "../helpers/klantreis.js";
import { alleenDeze, klantscherm } from "../helpers/klantscherm.js";
import { REGISTRANT, twoDiensten } from "../helpers/two-diensten.js";
// Goedkoper inkopen, op een smalle telefoon: back-ups in goedkope opslag en de domeinnaam apart, en wat een klant met een domeinnaam dan ziet en betaalt.
// Het rekenwerk staat in test/dienst-domeinapart.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`een domeinnaam apart rekenen (${taal})`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const nl = taal === "nl", w = await twoDiensten(), { A } = w, { ctx } = A.broker, { db } = ctx, c = await klantConsole(), sluit = await alleenDeze(A), fout: string[] = [];
    const kijk = async (p: Page, naam: string) => {
      if (process.env.KIJK) await p.screenshot({ path: `${process.env.KIJK}/${taal}-domein-${naam}.png`, fullPage: true });
      for (const x of await p.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`);
    };
    try {
      // Een prijs boven de kosten: anders is er geen vergoeding die gelijk kan blijven.
      ctx.cfg.bundles[0].monthly.value = "149.95"; db.prepare("DELETE FROM settings WHERE key = 'vaste_vergoeding'").run();
      db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('s', 'kim@dienst.test', 'Kim', 'eigenaar', 1)").run();
      db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, 's', ?, ?)").run(sha256("a".repeat(64)), Date.now(), Date.now());
      const beheer = await (await browser.newContext({ locale, viewport: { width: 360, height: 780 } })).newPage();
      await beheer.addInitScript(volgLaden); await beheer.addInitScript(() => sessionStorage.setItem("eigen-dienst-staff", "a".repeat(64)));
      const naar = async (h: string) => { await beheer.goto("about:blank"); await beheer.goto(`${A.PUBLIC}/beheer/#/${h}`); await expect(beheer.locator("#root h1")).toBeVisible(); };
      const openen = async (wat: string) => { const d = beheer.locator("details.fold", { has: beheer.locator(wat) }); await expect(d).toHaveCount(1); await d.evaluate((x) => { (x as HTMLDetailsElement).open = true; }); await expect(beheer.locator(wat)).toBeVisible(); };

      // Wat goedkope opslag en een domeinnaam kosten, en de back-ups van een pakket daarheen.
      await naar("kosten"); await openen("#cf"); await beheer.locator("#cf [name=gbz]").fill("0,0080"); await beheer.locator("#cf [name=dom]").fill("0,90"); await kijk(beheer, "kosten");
      await beheer.locator("#cf button.primary").click(); await expect.poll(() => [ctx.cfg.costs.storageZuinigGbMonthly, ctx.cfg.costs.domeinMonthly]).toEqual(["0.0080", "0.90"]);
      await naar("aanbod"); const eerste = ctx.cfg.bundles[0]; await openen(`form.bundle[data-id=${eerste.id}]`); await beheer.locator(`[data-place=${eerste.id}]`).click();
      const zuinig = beheer.locator(`#pl-${eerste.id} [data-zuinig]`); await expect(zuinig).not.toBeChecked(); await zuinig.check(); await kijk(beheer, "opslag");
      await beheer.locator(`#pl-${eerste.id} [data-save]`).click(); await expect.poll(() => ctx.cfg.bundles[0].storage.map((s) => !!s.zuinig)).toEqual(ctx.cfg.bundles[0].storage.map((s) => s.purpose === "backup"));

      // De domeinnaam apart: te laag kan niet, en daarna staat er welke lagere prijs past.
      await naar("prijs"); await openen("#domeinnaam"); await kijk(beheer, "uit"); await beheer.locator("#domeinnaam [name=aan]").check(); await beheer.locator("#domeinnaam [name=prijs]").fill("0,50");
      await beheer.locator("#domeinnaam button.primary").click(); await expect(beheer.locator("#toast")).toContainText(nl ? "kan niet" : "not possible");
      await beheer.locator("#domeinnaam [name=prijs]").fill("1,50"); await beheer.locator("#domeinnaam button.primary").click(); await expect(beheer.locator("#toast")).toContainText(nl ? "welke prijzen nu passen" : "which prices fit now");
      await openen("#domeinnaam"); await expect(beheer.locator("#domeinnaam [name=prijs]")).toHaveValue(nl ? "1,50" : "1.50"); await kijk(beheer, "aan"); await openen(`[data-over=${eerste.id}]`);

      // De klant met een nieuwe domeinnaam ziet de hele prijs en betaalt precies die; met een eigen domeinnaam is het minder.
      await c.app.listen({ port: 0, host: "127.0.0.1" }); await page.addInitScript(volgLaden); await page.addInitScript(() => { window.open = () => null; });
      const k = klantscherm(page, `http://127.0.0.1:${(c.app.server.address() as { port: number }).port}`, w), los = Number(eerste.monthly.value), geld = (n: number) => n.toFixed(2).replace(".", nl ? "," : ".");
      await k.begin(); await k.inloggen("klant@elders.test"); await k.eigenDomein("vanes.test");
      const pakket = page.locator("label.pakket", { has: page.locator(`[name=bundel][value=${eerste.id}]`) }); await expect(pakket).toContainText(geld(los));
      await page.locator("#wijzig").click(); await page.locator("[name=soort][value=buy]").check(); await page.locator("[name=domein]").fill("vanes.nl"); await page.locator(".next button.primary").click();
      for (const n of ["firstName", "lastName", "street", "number", "zipcode", "city", "phone"] as const) await page.locator(`[name=${n}]`).fill(REGISTRANT[n]);
      await page.locator(".next button.primary").click(); await expect(pakket).toContainText(geld(los + 1.5)); await expect(page.locator("#f")).toContainText(nl ? "Je domeinnaam kost € 1,50 per maand" : "Your domain name costs"); await kijk(page, "bestellen");
      await pakket.locator("input").check(); expect(getOrder(db, await k.bestel())!.amount).toBe((los + 1.5).toFixed(2));
      expect([...new Set(fout)]).toEqual([]);
    } finally { sluit(); await c.stop(); await w.close(); }
  });
});
