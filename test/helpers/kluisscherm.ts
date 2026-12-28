/** Hulp voor browsertests van de kluis: een kluis klaarzetten, openen, en de brug van de Android-app nabootsen. */
import { expect, type BrowserContext, type Page } from "@playwright/test";
export const KLUIS = "paarse-olifant-fietst-42";
type Kop = Record<string, string>;

/**
 * Zelfde vorm als KluisActivity.Bridge. localStorage "test-geen-net" doet alsof er geen verbinding is; bewaarde bestanden komen in window.__bewaard, het
 * klembord in __klembord ([tekst, seconden]) en een geopende website in __site.
 */
export async function nepApp(context: BrowserContext, auth: Kop) {
  await context.setExtraHTTPHeaders(auth);
  await context.addInitScript(() => {
    const w = window as any, antwoord = (id: number, status: number, soort = "", data = new Uint8Array()) => { let s = ""; for (const b of data) s += String.fromCharCode(b); setTimeout(() => w.__kluisAntwoord(id, status, soort, btoa(s)), 0); };
    const van64 = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    w.__bewaard = {}; let naam = "", delen: Uint8Array[] = [];
    w.EigenKluis = {
      async stuur(id: number, method: string, path: string, soort: string, data: string) {
        if (localStorage.getItem("test-geen-net")) return antwoord(id, 0);
        try { const r = await fetch(path, { method, headers: soort ? { "Content-Type": soort } : {}, body: soort ? van64(data) : undefined }); antwoord(id, r.status, r.headers.get("content-type") ?? "", new Uint8Array(await r.arrayBuffer())); } catch { antwoord(id, 0); }
      },
      vinger: () => JSON.stringify({ kan: false, aan: false }), vingerUit() {}, kopieer(t: string) { w.__klembord = [t, 0]; }, kopieerKort(t: string, na: number) { w.__klembord = [t, na]; }, openSite(adres: string) { w.__site = adres; }, sluit() {}, wekkers(json: string) { w.__wekkers = JSON.parse(json); },
      bewaarBegin(id: number, n: string) { naam = n; delen = []; antwoord(id, 200); }, bewaarDeel(id: number, d: string) { delen.push(van64(d)); antwoord(id, 200); },
      async bewaarKlaar(id: number) { w.__bewaard[naam] = Array.from(new Uint8Array(await new Blob(delen as BlobPart[]).arrayBuffer())); antwoord(id, 200); },
    };
  });
}
export const inKluis = async (page: Page) => { await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Openen", exact: true }).click(); await page.locator("#erbij").waitFor(); };
/** Een nieuwe, lege en open kluis. */
export async function kluisMaken(page: Page, _auth: Kop, hash = "") {
  await page.goto("/kluis/" + hash); await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Verder" }).click();
  const code = (await page.locator("#code").textContent())!; await page.locator("[name=c]").fill(code.slice(-4)); await page.getByRole("button", { name: "Ik heb het bewaard" }).click();
  await expect(page.locator("#code")).toHaveCount(0);
  // De kluis haalt zijn inhoud nog op. Zet een test nu de verbinding uit, dan gaat hij weer op slot.
  await expect(page.getByText("Openen…", { exact: true })).toHaveCount(0);
}
