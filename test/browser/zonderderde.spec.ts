import { test, expect } from "@playwright/test";
import { sha256 } from "../../src/broker/db.js";
import { proefDienst } from "../helpers/dienst.js";
import { meet, volgLaden } from "../helpers/kaders.js";
// Een pakket zonder derde server kiezen, op een smalle telefoon: wat het scheelt, wat er dan nog mag uitvallen, en welke prijs daarna past.
// De regels staan in test/dienst-zonderderde.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`een pakket zonder derde server (${taal})`, async ({ page }) => {
    const nl = taal === "nl", d = await proefDienst({ HETZNER_TOKEN: "t", BROKER_LOOP_MS: "3600000" }), { ctx } = d, fout: string[] = [];
    const kijk = async (naam: string) => {
      if (process.env.KIJK) await page.screenshot({ path: `${process.env.KIJK}/${taal}-derde-${naam}.png` });
      for (const x of await page.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`);
    };
    try {
      d.db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('s', 'kim@dienst.test', 'Kim', 'eigenaar', 1)").run();
      d.db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, 's', ?, ?)").run(sha256("a".repeat(64)), Date.now(), Date.now());
      await page.addInitScript(volgLaden); await page.addInitScript(() => sessionStorage.setItem("eigen-dienst-staff", "a".repeat(64)));
      const vak = (id: string) => page.locator(`form.bundle[data-id=${id}]`), open = async (id: string) => { await page.locator("details.fold", { has: vak(id) }).evaluate((x) => { (x as HTMLDetailsElement).open = true; }); await expect(vak(id)).toBeVisible(); };
      await page.goto(`${d.url}/beheer/#/aanbod`); await expect(page.locator("form.bundle")).toHaveCount(3);
      await open("klein"); await expect(vak("klein").locator("[data-derde]")).toHaveCount(0); await expect(vak("klein").locator("[data-zonder]")).toHaveCount(0);
      await open("compleet"); await expect(vak("compleet").locator("[data-derde]")).toContainText(nl ? "€ 5,99 per klant" : "5.99 per customer"); await vak("compleet").locator("[data-zonder]").scrollIntoViewIfNeeded(); await kijk("aanbod");

      // Eerst vragen, met wat er dan verandert. Annuleren verandert niets.
      const vraag = page.locator("#confirm"); await vak("compleet").locator("[data-zonder]").click(); await expect(vraag).toContainText(nl ? "alles in één stad uitvalt" : "everything in one city fails");
      await expect(vraag).toContainText(nl ? "Wie al klant is houdt zijn servers" : "Existing customers keep their servers"); await kijk("vraag");
      await page.keyboard.press("Escape"); await expect(vraag).toBeHidden(); expect(ctx.cfg.bundles[1].placement).toHaveLength(3);

      await vak("compleet").locator("[data-zonder]").click(); await page.locator("#confirmYes").click(); await expect(page.locator("#toast")).toContainText(nl ? "Bewaard voor nieuwe klanten" : "Saved for new customers");
      expect(ctx.cfg.bundles[1].placement.map((p) => p.kind)).toEqual(["data", "data"]); expect(ctx.cfg.bundles[1].monthly.value).toBe("34.95");
      await open("compleet"); await expect(vak("compleet").locator("[data-derde]")).toContainText(nl ? "de opslag beslist mee" : "the storage helps decide"); await expect(vak("compleet").locator("[data-zonder]")).toHaveCount(0); await kijk("daarna");
      expect([...new Set(fout)]).toEqual([]);
    } finally { await d.stop(); }
  });
});
