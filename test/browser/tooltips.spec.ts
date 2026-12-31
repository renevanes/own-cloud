import { test, expect, type Page } from "@playwright/test";
// Elk icoon zonder tekst vertelt wat het doet. De schermen komen uit de app zelf, dus een nieuw scherm of onderdeel doet vanzelf mee.
test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
const inloggen = async (page: Page) => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
/** Knoppen en links in beeld waar geen woord op staat en die ook geen uitleg hebben. */
const zonderUitleg = () => (async () => {
  const { woordenOp, uitlegVan } = await import("/shared/tooltip.js" as string);
  return [...document.querySelectorAll("button, a[href], summary, [role=button], [role=tab]")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 4 && !woordenOp(e) && !uitlegVan(e) && !/[\p{L}\p{N}]/u.test(e.textContent!) && !e.closest("[aria-hidden=true]"))
    .map((e) => e.outerHTML.replace(/<svg.*?<\/svg>/gs, "<svg>").slice(0, 160));
})();
const VENSTERS: Record<string, string[]> = { mail: ["#composeFab"], agenda: ["#newEvent"], taken: ["#taskListNew"], bestanden: ["#filesNew"], fotos: ["#facesButton", "#albumButton"] };

test("elk icoon zonder tekst heeft uitleg, op elk scherm", async ({ page, context, request }) => {
  test.setTimeout(120_000); await request.post("/__test/reset"); await inloggen(page);
  await page.evaluate(async () => { for (const o of (await (await fetch("/api/uitbreidingen")).json()).pakketten.flatMap((p: any) => p.delen)) if (!o.aan) await fetch(`/api/uitbreidingen/${o.id}`, { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) }); });
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
  const rij: string[] = await page.evaluate(async () => [
    ...[...document.querySelectorAll('[id^="tab-"]')].map((t) => t.id.slice(4)).filter((t) => !["instellingen", "deel"].includes(t)),
    ...[...document.querySelectorAll<HTMLElement>("#settingsNav [data-sec]")].map((s) => `instellingen/${s.dataset.sec}`),
    ...(await (await fetch("/api/uitbreidingen")).json()).pakketten.flatMap((p: any) => p.delen).filter((o: any) => o.scherm).map((o: any) => `deel/${o.id}`)]);
  expect(rij.length).toBeGreaterThan(60); const fout: string[] = [];
  await context.route(/\/kluis\//, (r) => r.fulfill({ status: 204 })); // de Kluis is een eigen pagina
  await Promise.all(Array.from({ length: 4 }, async () => {
    const p = await context.newPage(); await p.goto("/#vandaag"); await expect(p.locator("#app")).toBeVisible();
    for (let s; (s = rij.shift()); ) {
      await p.evaluate((h) => { location.hash = h; }, s); await p.waitForTimeout(400); // de open lijn blijft openstaan, dus "geen verkeer meer" komt nooit
      await p.evaluate(() => { for (const d of document.querySelectorAll("details")) d.open = true; });
      for (const x of await p.evaluate(zonderUitleg)) fout.push(`#${s}: ${x}`);
      for (const knop of VENSTERS[s] ?? []) {
        await p.locator(knop).first().evaluate((e) => (e as HTMLElement).click()); await expect(p.locator("dialog:modal"), `${s}: ${knop} opent een venster`).toBeVisible();
        for (const x of await p.evaluate(zonderUitleg)) fout.push(`#${s}, venster ${knop}: ${x}`);
        await p.evaluate(() => { for (const d of document.querySelectorAll<HTMLDialogElement>("dialog:modal")) d.close(); });
      }
    }
    await p.close();
  }));
  expect([...new Set(fout)].sort()).toEqual([]);
});

test("het wolkje komt bij de muis en bij Tab, ook in een venster, en niet dubbel", async ({ page, request }) => {
  await request.post("/__test/reset"); await inloggen(page); await page.goto("/#bestanden"); const wolk = page.locator("#tooltip");
  // Alleen een icoon: de naam uit het aria-label. Die van het menu komt pas als het scherm open is.
  await expect(page.locator("#appMenuKnop")).toHaveAccessibleName("Menu van Bestanden");
  const knop = page.locator("#app button[aria-label]:has(svg):visible").filter({ hasNotText: /\p{L}/u }).first(), naam = (await knop.getAttribute("title")) ?? (await knop.getAttribute("aria-label"))!;
  await knop.hover(); await expect(wolk).toBeVisible(); await expect(wolk).toHaveText(naam); await expect(knop).not.toHaveAttribute("title");
  const b = (await wolk.boundingBox())!; expect(b.x >= 0 && b.x + b.width <= 1280 && b.y >= 0 && b.y + b.height <= 800).toBe(true);
  await page.mouse.move(640, 790); await expect(wolk).toBeHidden();
  // In een venster ligt hij erbovenop, en met Tab werkt het ook.
  await page.evaluate(() => { const d = document.createElement("dialog"); d.id = "proef"; d.innerHTML = '<button type="button">Gewone knop</button><button type="button" title="Een titel"><svg width="20" height="20"></svg></button><button type="button" aria-label="Alleen een naam"><svg width="20" height="20"></svg></button>'; document.body.append(d); d.showModal(); });
  const [gewoon, titel] = [page.locator("#proef button").nth(0), page.locator("#proef button").nth(1)];
  await titel.hover(); await expect(wolk).toHaveText("Een titel"); await expect(wolk).toBeVisible(); await expect(titel).toHaveAccessibleName("Een titel");
  await gewoon.hover(); await expect(wolk).toBeHidden(); await expect(titel).toHaveAttribute("title", "Een titel"); await page.waitForTimeout(500); await expect(wolk).toBeHidden();
  await titel.focus(); await page.keyboard.press("Tab"); await expect(wolk).toHaveText("Alleen een naam"); await expect(wolk).toBeVisible();
});
