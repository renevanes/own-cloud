/** Wat er op dit toestel bewaard is (web/sw-slot.js zet alles op slot): zelf kijken in de verzamelingen laat alleen onleesbare plekken zien. */
import { expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { ADRES } from "./adres.js";

/** De adressen die nu bewaard zijn, over alle vakken heen. */
export const bewaard = (page: Page): Promise<string[]> => page.evaluate(async () => {
  const { vak } = await import("/shared/vak.js" as string), uit: string[] = [];
  for (const naam of await caches.keys()) if (naam.startsWith("eigen-private-")) uit.push(...(await (await vak(naam)).keys()).map((k: { url: string }) => k.url));
  return uit;
});
/** Staat er iets waarvan het adres hierbij past? */
export const staatEr = async (page: Page, adres: RegExp) => (await bewaard(page)).some((url) => adres.test(url));
/** Het bewaarde antwoord van één adres. */
export const antwoord = (page: Page, adres: string): Promise<any> => page.evaluate(async (a) => {
  const { vak } = await import("/shared/vak.js" as string);
  for (const naam of await caches.keys()) if (naam.startsWith("eigen-private-")) { const r = await (await vak(naam)).match(a); if (r) return r.json(); }
  return null;
}, adres);
/** Alles is klaargezet om zonder verbinding te openen (web/sw-voorraad.js). Pas daarna is het zinnig om de verbinding weg te halen. */
export const klaargezet = (page: Page) => expect.poll(() => page.evaluate(() => new Promise((klaar) => {
  const k = new MessageChannel(); k.port1.onmessage = (e) => { const v = e.data.value?.voorraad; klaar(!!v?.klaar && !v.bezig); }; navigator.serviceWorker.controller ? navigator.serviceWorker.controller.postMessage({ type: "status" }, [k.port2]) : klaar(false);
})), { timeout: 30_000 }).toBe(true);
/**
 * Dezelfde persoon op een tweede toestel, dat meteen in een andere taal staat. Wissel de taal niet op een pagina die je daarna nog een paar keer ververst: de browser haalt
 * dan een nieuwe service worker op, en onder Playwright blijft de oude soms hangen. De pagina komt dan leeg of niet terug (28-12-2026; in een gewone browser zagen we dat niet).
 */
export const inTaal = async (page: Page, taal: string) => {
  const nu = page.context(), nieuw = await nu.browser()!.newContext({ baseURL: ADRES, viewport: page.viewportSize(), locale: "nl-NL", timezoneId: "Europe/Amsterdam", storageState: { cookies: await nu.cookies(), origins: [] } });
  await nieuw.addCookies([{ name: "taal", value: taal, url: ADRES }]); const p = await nieuw.newPage(); await p.addInitScript(volgLaden);
  await p.goto("/"); await expect(p.locator("html")).toHaveAttribute("lang", taal); return p;
};
/** Een andere weergave kiezen met de knop boven een lijst (web/shared/weergavekiezer.js). */
export const kiesWeergave = async (page: Page, knop: string, naam: string) => { await page.locator(knop).click(); await page.locator("dialog:modal").getByRole("button", { name: naam }).click(); await expect(page.locator("dialog:modal")).toHaveCount(0); };
/** Aanmelden en meteen naar een scherm. */
export const openOp = async (page: Page, hash: string) => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); await naar(page, hash); };
export const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
/**
 * Naar een scherm, en verder zodra daar niets meer binnenkomt en verandert. Zet eerst `volgLaden` klaar (test/helpers/kaders.ts). Neem dit in plaats van een
 * vaste tijd wachten: op een rustige machine is dat te lang, op een drukke te kort. Een kleur of venster dat nog beweegt, staat meteen op zijn eind.
 */
export const naarRust = (page: Page, hash: string) => page.evaluate(async (h) => {
  if (location.hash !== h) { const om = new Promise((r) => addEventListener("hashchange", r, { once: true })); location.hash = h; await om; }
  await (window as any).stil(); for (const a of document.getAnimations()) try { a.finish(); } catch { /* draait eindeloos */ }
}, hash);
/** De instellingen van de app waar je bent en verversen: het menu achter zijn naam, linksboven (web/features/appmenu.js). Uitloggen staat onderaan het begin van Instellingen. */
const uitMenu = async (page: Page, knop: string) => { await page.locator("#appMenuKnop").click(); await page.locator(`#appMenu ${knop}`).click(); };
export const appInstellingen = (page: Page) => uitMenu(page, "#appInstellen");
export const uitloggen = async (page: Page) => { await naar(page, "#instellingen"); await page.locator("#logout").click(); };
export const ververs = (page: Page) => uitMenu(page, "[data-ververs]");
/** Een stijl op de plank bij Meer. Op de telefoon staan ze per blad: blader door tot hij er is. */
export const opPlank = async (page: Page, id: string) => { const tegel = page.locator(`#meerStijlen .stijl-plank a[href="#meer/stijl-${id}"]`); await expect(page.locator("#meerStijlen .stijl-plank a").first()).toBeVisible(); for (const kant of ["-1", "1"]) { const knop = page.locator(`#meerStijlen [data-blad="${kant}"]:enabled`); while (!await tegel.count() && await knop.count()) await knop.click(); } return tegel; };
/** Niets buiten zijn kader, ook met langere teksten. Zet eerst `volgLaden` klaar (test/helpers/kaders.ts). */
export const past = async (page: Page, wat: string) => expect(await page.evaluate(meet), wat).toEqual([]);
