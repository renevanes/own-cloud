/** Een server die bijna vol is: wat er bij Opslag en kosten en Gezondheid staat over wat eraf ging, en waar niets meer af kan. */
import { expect, test, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { openOp, past } from "./toestel.js";
// De nagebootste stand van het cluster komt via route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const T = Date.now() - 26 * 3600e3, werk = { at: T, aantal: 0, bytes: 0, genoeg: false, doel: 3e9 };
const AF = { id: "a", naam: "Server Praag", een: 0, vast: false, werk: { ...werk, aantal: 14, bytes: 3.2e9, genoeg: true } };
const VAST = { id: "b", naam: "Server Wenen met een nogal lange eigen naam", een: 3, vast: true, werk: { ...werk, waarom: "plek" }, herstel: { at: T, aantal: 9, bytes: 6.4e9, genoeg: true, een: 9 } };
const DUUR = { id: "c", naam: "Server Gent", een: 0, vast: true, werk: { ...werk, waarom: "betaald" } };
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SCHERM}/bijna-vol-${naam}.png` }); } };

async function scherm(page: Page, request: { post: (u: string) => Promise<unknown> }, nood?: object[]) {
  const nul = { gewoon: 0, zuinig: 0, archief: 0 }, leeg = { lagen: [], scheelt: 0 };
  await request.post("/__test/reset"); await page.addInitScript(volgLaden); await page.setViewportSize({ width: 390, height: 780 });
  await page.context().route(/\/api\/cluster\/opslagsoorten$/, (r) => r.fulfill({ json: { enabled: true, opties: { slim: true, oud: true, inpakken: true, koppelen: true, opslagInpakken: false }, log: [], dagen: [30, 90, 365], profiel: null, eenKopie: false, werkopslag: true, gemeten: 214, klein: 0, vast: [],
    vanzelf: { stand: "uit", vanaf: null, bezig: false, telt: true, kan: true, reden: null }, nood, soorten: ["fotos", "mail", "bestanden"].map((id) => ({ id, wijze: "profiel", dagen: 90, geldt: null, wacht: null })), wijzen: { profiel: leeg, snel: leeg, goedkoop: leeg, archief: leeg },
    opslagen: [{ naam: "scaleway-nl-ams", doel: "replica", bedrijf: "Scaleway", plek: "Amsterdam", stap: null, prijs: { gewoon: 0.016, zuinig: 0.0075, archief: null }, heeft: { zuinig: true, archief: false } }],
    stand: { at: 1, server: { bytes: 0, aantal: 0 }, opslag: [{ naam: "scaleway-nl-ams", doel: "replica", bytes: { ...nul, gewoon: 52e9 }, kosten: 0.8, zonder: 0.8, soorten: { fotos: { ...nul, gewoon: 41e9 }, mail: nul, bestanden: nul } }] } } }));
  await openOp(page, "#instellingen/opslagsoorten");
  return page.locator('.settings-sec[data-sec="opslagsoorten"] details', { hasText: "Als een server bijna helemaal vol is" });
}

test("wat er van een volle server af ging, met welke regel, en waar niets meer af kan", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const blok = await scherm(page, request, [AF, VAST, DUUR]); await expect(blok).toContainText("Vraagt aandacht"); await blok.locator("summary").click();
  for (const zin of ["minder dan 5% vrij", "ook als hij niet meedoet, of als vanzelf ruimte maken uit staat of op eerst vragen", "Eraf gehaald: 14 grote bestanden, samen 3,2 GB", "Er ging niets af", "Al je opslag staat op één plek", "waar lezen geld kost", "grotere server", "Bij 9 daarvan", "van die ene plek afhangen: 3"]) await expect(blok).toContainText(zin);
  await past(page, "bijna vol"); await blok.locator("h4").last().scrollIntoViewIfNeeded(); await shot(page, "soorten-opslag"); expect(errors).toEqual([]);
});

test("er is nog niets gebeurd, of een oudere server geeft het niet door", async ({ page, request }) => {
  const blok = await scherm(page, request, []); await expect(blok).toContainText("Niet nodig geweest"); await expect(blok.locator("h4")).toHaveCount(0);
  await page.context().unrouteAll(); await expect(await scherm(page, request)).toHaveCount(0);
});

test("Gezondheid brengt je van het probleem naar het scherm met uitleg", async ({ page, request }) => {
  await page.context().route("**/api/health*", (r) => r.fulfill({ json: { checkedAt: Date.now(), summary: { fail: 0, warn: 1, ok: 0 }, checks: [{ id: "noodkopie.b", group: "Back-up", title: "Grote bestanden met kopieën op maar één plek", status: "warn", detail: "Grote bestanden die van Server Wenen af gingen en nu alleen nog in je opslag op één plek staan: 3." }] } }));
  const blok = await scherm(page, request, [VAST]); await page.evaluate(() => { location.hash = "#instellingen/gezondheid"; });
  const punt = page.locator('.settings-sec[data-sec="gezondheid"]'); await expect(punt).toContainText("Koppel opslag op een andere plek"); await past(page, "gezondheid"); await shot(page, "gezondheid");
  await punt.getByRole("button", { name: "Bekijken bij Opslag en kosten" }).or(punt.getByRole("link", { name: "Bekijken bij Opslag en kosten" })).click(); await expect(blok).toBeVisible();
});
