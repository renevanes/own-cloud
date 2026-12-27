/** Wat er op dit toestel bewaard is (web/sw-slot.js zet alles op slot): zelf kijken in de verzamelingen laat alleen onleesbare plekken zien. */
import { expect, type Page } from "@playwright/test";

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
