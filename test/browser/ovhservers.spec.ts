import { test, expect, type Page } from "@playwright/test";
import { getOrder, sha256 } from "../../src/broker/db.js";
import { alle, zet } from "../../src/broker/ovh/stand.js";
import { vergeetCatalogus } from "../../src/broker/ovh/winkel.js";
import { ovhRonde, reserveer } from "../../src/broker/ovh/werk.js";
import { proefDienst } from "../helpers/dienst.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { klantConsole, ZIN } from "../helpers/klantreis.js";
import { nepOvh, OVH_SLEUTELS } from "../helpers/nep-ovh.js";
// Servers voor klanten bij OVHcloud, op een smalle telefoon: de sleutels in de app, en kopen aanzetten in het beheer.
// Wat er gekocht wordt en wat er daarna mee gebeurt staat in test/dienst-ovh.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  const nl = taal === "nl", fout: string[] = [];
  const kijk = async (p: Page, naam: string) => {
    if (process.env.KIJK) await p.screenshot({ path: `${process.env.KIJK}/${taal}-ovh-${naam}.png`, fullPage: true });
    for (const x of await p.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`);
  };

  test(`de sleutels in de app (${taal})`, async ({ page }) => {
    const ovh = nepOvh(), was = process.env.EIGEN_OVH_API; process.env.EIGEN_OVH_API = await ovh.listening;
    const c = await klantConsole(); fout.length = 0;
    try {
      await c.app.listen({ port: 0, host: "127.0.0.1" }); await page.addInitScript(volgLaden);
      await page.goto(`http://127.0.0.1:${(c.app.server.address() as { port: number }).port}`); await page.locator("#provider").click();
      await page.locator("#f [name=pass]").fill(ZIN); await page.locator("#f [name=pass2]").fill(ZIN); await page.locator("#f button.primary").click();
      await page.getByRole("button", { name: nl ? "Ik heb hem bewaard" : "I have stored it" }).click();
      const rij = page.locator("[data-id=klantservers]"); await page.locator("details.kort", { has: rij }).evaluate((x) => { (x as HTMLDetailsElement).open = true; }); await rij.locator("[data-actie]").click(); await rij.locator("summary").click();
      await expect(rij.locator("[data-open*='createToken']")).toBeVisible(); await kijk(page, "sleutels");
      const vul = async (geheim: string) => { for (const [n, v] of [["ovhAppKey", "ak"], ["ovhAppSecret", geheim], ["ovhConsumerKey", "ck"]]) await rij.locator(`[name=${n}]`).fill(v); await rij.locator("form", { has: page.locator("[name=ovhAppKey]") }).locator("button.primary").click(); };
      await vul("fout"); await expect(rij.locator(".msg", { hasText: nl ? "OVHcloud herkent deze sleutels niet" : "OVHcloud" })).toBeVisible(); await kijk(page, "fout");
      await vul("as-geheim"); await expect(rij).toContainText(nl ? "je Dienst kan servers bij OVHcloud huren" : "your Service can rent servers at OVHcloud"); await kijk(page, "goed");
      expect(ovh.calls.filter((x) => x.method !== "GET")).toEqual([]);
      expect([...new Set(fout)]).toEqual([]);
    } finally { if (was === undefined) delete process.env.EIGEN_OVH_API; else process.env.EIGEN_OVH_API = was; await c.stop(); await ovh.close(); }
  });

  test(`kopen aanzetten in het beheer (${taal})`, async ({ page }) => {
    const ovh = nepOvh(); vergeetCatalogus(); fout.length = 0;
    const d = await proefDienst({ ...OVH_SLEUTELS, OVH_API_URL: await ovh.listening, BROKER_LOOP_MS: "3600000" }), { ctx } = d;
    try {
      ctx.cfg.bundles = [{ ...structuredClone(ctx.cfg.bundles[0]), id: "compleet", placement: ["GRA11", "SBG5"].map((region) => ({ provider: "ovh" as const, region, size: "vps-2027-model1", country: "FR", kind: "data" as const })) }];
      d.db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('s', 'kim@dienst.test', 'Kim', 'eigenaar', 1)").run();
      d.db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, 's', ?, ?)").run(sha256("a".repeat(64)), Date.now(), Date.now());
      await page.addInitScript(volgLaden); await page.addInitScript(() => sessionStorage.setItem("eigen-dienst-staff", "a".repeat(64)));
      const vak = page.locator("#ovhServers");
      const naar = async () => { await page.goto("about:blank"); await page.goto(`${d.url}/beheer/#/aanbod`); await expect(vak.locator("[data-kopen]")).toHaveCount(1); await page.locator("details.fold", { has: vak }).evaluate((x) => { (x as HTMLDetailsElement).open = true; }); await expect(vak.locator("[data-kopen]")).toBeVisible(); };
      await naar(); await expect(vak).toContainText(nl ? "Er staan nog geen servers" : "There are no servers yet"); await expect(vak.locator("[name=aan]")).not.toBeChecked(); await kijk(page, "uit");
      await vak.locator("[name=aan]").check(); await vak.locator("[name=hoogstens]").fill("8"); await vak.locator("button.primary").click();
      await expect(page.locator("dialog[open]")).toContainText(nl ? "je ziet af van je bedenktijd" : "you give up your withdrawal period"); await kijk(page, "vraag");
      await page.locator("#confirmYes").click(); await expect(page.locator("#toast")).toContainText(nl ? "Opgeslagen" : "Saved");
      expect((await d.ok("GET", "/v1/admin/ovh", undefined, `Staff ${"a".repeat(64)}`)).kopen).toEqual({ aan: true, hoogstens: 8 }); expect(ovh.gekocht()).toBe(0);

      // Een klant met een jaar vast: de ene server draait, van de andere is onzeker of hij gekocht is.
      const k = d.klant("vanes", { paidAt: Date.now() - 20 * 86_400_000 }); d.db.prepare("INSERT INTO prijs_jaar (order_id, per_maand, cents) VALUES (?, 2447, 29364)").run(k.order);
      await reserveer(ctx, getOrder(d.db, k.order)!); for (const nr of ovh.bestellingen.keys()) ovh.lever(nr); await ovhRonde(ctx); await ovhRonde(ctx);
      zet(d.db, alle(d.db)[1].id, { stand: "nakijken", dienst: null, fout: "We weten niet of deze bestelling is geplaatst" });
      await naar(); await expect(vak.locator("li")).toHaveCount(2);
      await expect(vak.locator("li").nth(1)).toContainText(nl ? "dat scheelt € 0,68 per maand" : "that saves € 0.68 a month"); await expect(vak.locator("li").first()).toContainText(nl ? "Kijk hiernaar" : "Look at this"); await kijk(page, "lijst");
      await vak.locator("[data-niets]").click(); await expect(page.locator("dialog[open]")).toBeVisible(); await page.locator("#confirmYes").click(); await expect(vak.locator("li")).toHaveCount(1);
      expect([...new Set(fout)]).toEqual([]);
    } finally { await d.stop(); await ovh.close(); }
  });
});
