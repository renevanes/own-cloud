/** Het blok Updates op het scherm Bewaking en onderhoud (web/features/voortgang.js) met een nagebootste cloud: bezig, traag, even weg, klaar, en de updates van hiervoor. */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const MIN = 60_000, NU = Date.now();
const ID: Record<string, string> = { "UpCloud Frankfurt": "fra", "Scaleway Amsterdam": "ams", "Hetzner Helsinki": "hel" };
const stap = (soort: string, naam: string | null, rol: string | null, stand: string, duur: number | null = null) => ({ soort, naam, rol, stand, duur, ...(soort === "server" ? { server: ID[naam!] } : {}) });
const LOOPT = {
  versie: "1.264", van: "1.263", terug: false, begon: NU - 5 * MIN, bezig: 5 * MIN, procent: 46, nog: 6 * MIN, traag: false, nu: { fase: "ophalen", naam: "Scaleway Amsterdam", sinds: NU - MIN }, achter: [], fout: null, reserve: true,
  stappen: [stap("begin", null, null, "klaar", 12_000), stap("server", "Hetzner Helsinki", "scheidsrechter", "klaar", 2.4 * MIN), stap("server", "Scaleway Amsterdam", "reserve", "bezig", 40_000), stap("wissel", "Scaleway Amsterdam", null, "wacht"), stap("server", "UpCloud Frankfurt", "hoofdserver", "wacht"), stap("terug", "UpCloud Frankfurt", null, "wacht")],
};
const DELEN = [{ soort: "begin", naam: null, duur: 9000, delen: [{ fase: "begin", duur: 9000 }] }, { soort: "server", naam: "Hetzner Helsinki", duur: 130_000, delen: [{ fase: "ophalen", duur: 50_000 }, { fase: "herstart", duur: 20_000 }, { fase: "kijken", duur: 60_000 }] }, { soort: "wissel", naam: "Scaleway Amsterdam", duur: 4000, delen: [{ fase: "wissel", duur: 4000 }] }];
const eerdere = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `u${i}`, versie: `1.${263 - i}`, van: `1.${262 - i}`, terug: false, begon: NU - (i + 1) * 90 * MIN, duur: 9 * MIN, ok: i !== 2, fout: i === 2 ? "nieuwe versie kwam niet gezond op; vorige versie teruggezet" : null, stappen: i > 5 ? [] : DELEN }));
const VERSIES = {
  nodes: [["fra", "data", "UpCloud Frankfurt"], ["ams", "data", "Scaleway Amsterdam"], ["hel", "witness", "Hetzner Helsinki"]].map(([id, kind, place]) => ({ id, kind, place, isLeader: id === "fra", isSelf: id === "fra", lastContact: 0, lag: 0 })),
  update: { nodes: { fra: { version: "1.263" }, ams: { version: "1.263" }, hel: { version: "1.263" } }, running: null as object | null },
};
const RUST = { klaar: null, om: null, komt: null, wijze: "auto", wacht: null, volgt: null, mislukt: null, kijken: null };
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

async function open(page: Page, begin: { loopt?: object | null; straks?: object; eerder?: ReturnType<typeof eerdere>; versies?: typeof VERSIES }) {
  const stand = { loopt: null as object | null, straks: RUST as object, eerder: eerdere(8), weg: false, cluster: true, versie: "1.263", versies: VERSIES, ...begin };
  await page.request.post("/__test/reset"); await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: stand.cluster } }));
  await page.route("**/api/cluster/voortgang*", (r) => {
    if (stand.weg) return r.fulfill({ status: 502, body: "weg" });
    const voor = Number(new URL(r.request().url()).searchParams.get("voor") ?? Infinity), l = stand.eerder.filter((u) => u.begon < voor).slice(0, 6);
    return r.fulfill({ json: voor === Infinity ? { cluster: true, versie: stand.versie, loopt: stand.loopt, eerder: l, aantal: stand.eerder.length, straks: stand.loopt ? null : stand.straks, ...stand.versies, nodes: stand.versies.nodes.map((n) => ({ ...n, lastContact: Date.now() })) } : { cluster: true, eerder: l } });
  });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/voortgang");
  return { root: page.locator('[data-blok="voortgang"]'), stand };
}

test("een update die loopt: welke server, wat hij doet, hoelang nog, en daarna klaar", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root, stand } = await open(page, { loopt: LOOPT }), stappen = root.locator(".vg-stappen > li"), nu = root.locator('[aria-current="step"]');
  await expect(root.locator(".vg-kop")).toContainText("Van versie 1.263 naar 1.264"); await expect(root.locator(".vg-kop")).toContainText("46%"); await expect(root.locator("progress")).toHaveAttribute("value", "46");
  await expect(root).toContainText("Al 5 minuten bezig. Nog ongeveer 6 minuten."); await expect(stappen).toHaveCount(6); await expect(nu).toContainText("Scaleway Amsterdam"); await expect(nu).toContainText("Nieuwe versie ophalen"); await expect(nu).toContainText("40 s");
  await expect(stappen.nth(1)).toContainText("Scheidsrechter"); await expect(stappen.nth(3)).toContainText("Scaleway Amsterdam neemt het over"); await expect(root.locator(".meer-status")).toHaveCount(0);
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '[data-blok="voortgang"]')).toEqual([]); await shot(page, "bezig");

  // Een stap duurt lang: dan staat dat er, en dat je niets hoeft te doen.
  stand.loopt = { ...LOOPT, procent: 47, bezig: 80 * MIN, traag: true };
  await expect(root.locator(".meer-status.warn")).toContainText("Deze stap duurt langer dan normaal", { timeout: 10_000 }); await expect(root).toContainText("Al 1 uur en 20 min bezig. Daarna nog ongeveer 6 minuten."); await expect(root).toContainText("Je hoeft niets te doen"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "traag");
  stand.loopt = { ...LOOPT, nu: { fase: "bijhalen", naam: "Scaleway Amsterdam", sinds: NU }, achter: [{ naam: "Scaleway Amsterdam", aantal: 23246 }] };
  await expect(nu).toContainText("Scaleway Amsterdam: nog 23.246 wijzigingen", { timeout: 10_000 }); await expect(root.locator(".meer-status")).toHaveCount(0);

  // De cloud wisselt van server: het scherm blijft staan, zegt dat het erbij hoort en gaat vanzelf verder.
  stand.weg = true; await expect(root.locator(".meer-status.warn")).toContainText("Je cloud antwoordt nu even niet", { timeout: 10_000 }); await expect(stappen).toHaveCount(6); await shot(page, "weg");
  stand.weg = false; stand.loopt = null; stand.versie = "1.264"; stand.eerder = [{ ...eerdere(1)[0], id: "nieuw", versie: "1.264", van: "1.263", begon: NU - 6 * MIN }, ...eerdere(8)];
  await expect(root.locator(".meer-status.ok")).toContainText("Je cloud is bijgewerkt", { timeout: 10_000 }); await expect(root.locator(".form-msg")).toContainText("Klaar. Je cloud draait nu versie 1.264."); await shot(page, "klaar");
  expect(errors).toEqual([]);
});

test("welke versie elke server en de app op je telefoon hebben, en een tik op het versienummer brengt je er", async ({ page }) => {
  await page.route("**/api/toestellen/apps", (r) => r.fulfill({ json: { apps: [{ naam: "Samsung SM-S911B", versie: "1.262", laatst: NU, dit: false }, { naam: "Pixel 9", versie: null, laatst: NU, dit: false }] } }));
  const { root, stand } = await open(page, {}), rij = (naam: string) => root.locator(".versielijst li", { hasText: naam });
  await expect(root.locator(".versielijst li")).toHaveCount(5); await expect(rij("Frankfurt")).toContainText("Hoofdserver. Bijgewerkt en doet mee"); await expect(rij("Amsterdam")).toContainText("Reserve"); await expect(rij("Helsinki")).toContainText("Scheidsrechter");
  await expect(rij("Helsinki").locator(".versie-nr")).toHaveText("1.263"); await expect(rij("Frankfurt").getByRole("link")).toHaveAttribute("href", "#instellingen/onderdelen/fra");
  await expect(rij("App op Samsung SM-S911B")).toContainText("Nog niet op versie 1.263"); await expect(rij("Samsung").locator(".versie-nr")).toHaveText("1.262"); await expect(rij("App op Pixel 9")).toContainText("Open de app één keer");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '[data-blok="voortgang"]')).toEqual([]); await shot(page, "versies-browser");
  await page.goto("/#instellingen"); await page.locator(".versie-voet button").click(); await expect(page).toHaveURL(/#instellingen\/voortgang$/); await expect(rij("Frankfurt")).toBeVisible();

  // Loopt er een update, dan staat de versie bij de stap van elke server.
  stand.loopt = LOOPT; stand.versies = { ...VERSIES, update: { nodes: { ...VERSIES.update.nodes, hel: { version: "1.264" } }, running: { current: "ams" } } }; await page.reload(); const bij = (naam: string) => root.locator(".vg-stappen > li", { hasText: naam }).first();
  await expect(bij("Helsinki")).toContainText("Scheidsrechter. Versie 1.264"); await expect(bij("Frankfurt")).toContainText("Hoofdserver. Versie 1.263"); await expect(root.locator(".versielijst")).toHaveCount(0); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "versies-bezig");
});

test("in de app staat de app op deze telefoon erbij, met wat hij zelf zegt", async ({ page }) => {
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => JSON.stringify({ version: "1.263", backgroundLogin: true, updates: { on: true, status: {} }, notify: { all: false }, backup: {}, calendar: {} }), checkUpdate() {} }; });
  await page.route("**/api/toestellen/apps", (r) => r.fulfill({ json: { apps: [{ naam: "Samsung SM-S911B", versie: "1.1", laatst: NU, dit: true }, { naam: "Tablet", versie: "1.263", laatst: NU, dit: false }] } }));
  const { root } = await open(page, {}), rij = (naam: string) => root.locator(".versielijst li", { hasText: naam });
  await expect(root.locator(".versielijst li")).toHaveCount(5); await expect(rij("App op deze telefoon")).toContainText("Bijgewerkt"); await expect(rij("App op deze telefoon").locator(".versie-nr")).toHaveText("1.263"); await expect(rij("App op Tablet")).toBeVisible(); await expect(rij("Samsung")).toHaveCount(0);
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "versies-app");
  // Vanaf daar naar het blok App, en vanaf dat blok weer terug naar de lijst.
  await rij("App op deze telefoon").getByRole("link").click(); await expect(page.locator("#phoneApp")).toContainText("Versie van de app: 1.263"); await page.locator("#phoneApp").getByRole("link", { name: "Versie van elke server bekijken" }).click(); await expect(rij("App op deze telefoon")).toBeVisible();
});

test("eerdere updates, en waar de tijd in ging", async ({ page }) => {
  const { root } = await open(page, {}), dlg = page.locator("#voortgangDlg"), rijen = root.locator("[data-update]");
  await expect(root.locator(".meer-status.ok")).toContainText("Versie 1.263, sinds"); await root.locator("summary", { hasText: "Eerdere updates" }).click(); await expect(rijen).toHaveCount(4);
  await expect(root.locator("details.fold[open]")).toHaveCount(1); await expect(root.locator(".meer-status")).toBeHidden(); await expect(rijen.nth(2)).toContainText("Gestopt"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "eerder");
  await rijen.first().click(); for (const t of ["Vanaf versie 1.262.", "Duurde 9 minuten.", "Hetzner Helsinki", "Nieuwe versie ophalen: 50 s", "Even kijken of alles goed blijft gaan: 1 min"]) await expect(dlg).toContainText(t);
  expect(await past(page, "#voortgangDlg")).toEqual([]); await shot(page, "eerder-open"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await rijen.nth(2).click(); await expect(dlg).toContainText("Melding: nieuwe versie kwam niet gezond op"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await root.getByRole("button", { name: "Meer laten zien" }).click(); await expect(rijen).toHaveCount(8); await expect(root.getByRole("button", { name: "Meer laten zien" })).toHaveCount(0);
  await rijen.nth(7).click(); await expect(dlg).toContainText("Van deze update is niet bijgehouden hoelang elke stap duurde.");
});

test("er staat een versie klaar, of het lukte niet: een knop, en daarna zie je hem lopen", async ({ page }) => {
  const { root, stand } = await open(page, { straks: { ...RUST, klaar: "1.264", komt: "1.264", om: NU } }); let gevraagd: unknown = null;
  await page.route("**/api/cluster/update", (r) => { gevraagd = r.request().postDataJSON(); stand.loopt = LOOPT; return r.fulfill({ json: { ok: true, update: {} } }); });
  await expect(root.locator(".meer-status.warn")).toContainText("Versie 1.264 staat klaar"); await expect(root).toContainText("Komt vanzelf, binnen een paar minuten. Nu draait versie 1.263."); await shot(page, "staat-klaar");
  await root.getByRole("button", { name: "Nu bijwerken" }).click(); await expect(root.locator(".vg-kop")).toBeVisible(); expect(gevraagd).toEqual({ now: true });
  stand.loopt = null; stand.straks = { ...RUST, klaar: "1.264", mislukt: { versie: "1.264", fout: "duurde te lang" } }; await page.reload();
  await expect(root.locator(".meer-status.fail")).toContainText("Je cloud werkt gewoon door op versie 1.263. Melding: duurde te lang"); await expect(root.getByRole("button", { name: "Opnieuw proberen" })).toBeVisible(); await expect(root.getByRole("button", { name: "Probleem kopiëren" })).toBeVisible(); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  // Eén losse server: dan is er niets om bij te werken vanuit de app, en begint het scherm gewoon bij het overzicht.
  stand.cluster = false; await page.unroute("**/api/cluster/voortgang*"); await page.reload(); await expect(page.locator('[data-blok="achtergrond"]')).toBeVisible(); await expect(root).toBeHidden(); await expect(page.locator(".bewaak-meters")).toBeVisible();
});

test("op de computer", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 }); const { root } = await open(page, { loopt: LOOPT }); await expect(root.locator(".vg-stappen > li")).toHaveCount(6); await expect(root.getByRole("heading", { name: "Eerdere updates" })).toBeVisible(); await shot(page, "computer");
});
