import { test, expect } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { proefDienst } from "../helpers/dienst.js";
// Een misbruikt lek melden, op een smalle telefoon: de stappen, de tekst die klaarstaat en de termijn die pas ingaat als het herstel uit is.
// Welke termijnen er zijn en wanneer ze vervallen staat in test/gereed.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, actionTimeout: 10_000 });

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]] as const) test.describe(taal, () => {
  test.use({ locale });
  test(`een misbruikt lek melden (${taal})`, async ({ page }) => {
    const nl = taal === "nl", d = await proefDienst(), fout: string[] = [];
    const kijk = async (naam: string) => {
      if (process.env.KIJK) await page.screenshot({ path: `${process.env.KIJK}/${taal}-datalek-${naam}.png`, fullPage: true });
      for (const x of await page.evaluate(meet) as string[]) fout.push(`${naam}: ${x}`);
    };
    try {
      const wie = d.medewerker("eigenaar", taal);
      await page.addInitScript(volgLaden); await page.addInitScript((t) => sessionStorage.setItem("eigen-dienst-staff", t), wie.auth.replace("Staff ", ""));
      await page.goto(`${d.url}/beheer/#/datalekken`); await page.locator("details.panel summary").first().click();
      await page.locator("[name=titel]").fill("Een fout in de app"); await page.locator("[name=wat]").fill("Iemand kwam zonder wachtwoord binnen.");
      await page.locator("[name=software]").selectOption("lek"); await page.locator("[name=oefening]").check(); await kijk("nieuw");
      await page.locator("#f .btn.primary").click();
      const stap = page.locator("#mf > b").first(), stappen = page.locator("#root ul.list > li");
      await expect(stap).toHaveText(nl ? "Eerste melding bij het NCSC" : "First report to the NCSC"); await expect(stappen).toHaveCount(6);
      await expect(page.locator("#mf a.btn")).toHaveAttribute("href", "https://www.ncsc.nl/cra-meldformulier");
      await page.locator("#mf summary").click(); await expect(page.locator("#klaar")).toHaveValue(/Iemand kwam zonder wachtwoord binnen/); await kijk("stap");

      const eind = stappen.last(); await expect(eind).toContainText(nl ? "Binnen veertien dagen nadat het herstel uit is" : "Within fourteen days after the fix is out");
      for (const naam of nl ? ["Eerste melding bij het NCSC", "Klanten inlichten", "Melden bij de Autoriteit Persoonsgegevens", "Aanvulling bij het NCSC", "De herstelde versie is uit"]
        : ["First report to the NCSC", "Inform customers", "Report to the Dutch Data Protection Authority", "Follow-up report to the NCSC", "The fixed version is out"]) {
        await expect(stap).toHaveText(naam); await page.locator("[name=note]").fill("Gedaan bij de oefening."); await page.locator("#mf .btn.primary").click();
      }
      await expect(stap).toHaveText(nl ? "Eindverslag bij het NCSC" : "Final report to the NCSC"); await expect(eind).toContainText(nl ? "Uiterlijk" : "No later than"); await kijk("eindverslag");
      expect(fout).toEqual([]);
    } finally { await d.stop(); }
  });
});
