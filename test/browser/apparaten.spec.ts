/** Je telefoon en je NAS in de overzichten van je servers: Servers, Eigen servers, Alle onderdelen, Toestellen en de tekening. Met een nagebootste cloud. */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { eisen, opslagEis } from "../../src/cluster/eigeneisen.js";
import { inTaal, openOp } from "./toestel.js";
// Alles komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 }, deviceScaleFactor: process.env.SCHERM ? 2 : 1 });
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const DAG = 864e5, NU = Date.now();
const TEL = { id: "aabbccddeeff001122334455", soort: "telefoon", naam: "Google Pixel 9", versie: "1.330", laatst: NU - 60_000, beslist: { nu: true, er: true, procent: 97 }, kopie: { heel: NU - DAG, vers: true, bytes: 3.2e9, deels: true, mis: null } };
const NAS = { id: "thuiskopie", soort: "nas", naam: "Kopie thuis", versie: null, laatst: NU - DAG, beslist: null, kopie: { heel: NU - DAG, vers: true, bytes: 81e9, deels: false, mis: "verlopen" } };
const server = (id: string, kind = "data") => ({ id, status: "ready", kind, provider: "hetzner", place: id, country: "DE", monthly_cost: 5, isSelf: id === "Falkenstein", isLeader: id === "Falkenstein", lastContact: NU });
const status = (eigen: unknown) => ({ enabled: true, self: "Falkenstein", leader: "Falkenstein", lastSeq: 1, monthlyCost: 10, policy: {}, stores: [], jobs: [], events: [], dns: [], telefoon: true, eigen, nodes: [server("Falkenstein"), server("Helsinki")] });
const buiten = (page: Page, sec: string) => page.locator(sec).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

test("Servers: je telefoon staat onder je servers, met wat erop draait", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await request.post("/__test/reset");
  let eigen: unknown = [TEL, NAS]; await page.route("**/api/cluster/status", (r) => r.fulfill({ json: status(eigen) }));
  await openOp(page, "nodes"); const vak = page.locator("#eigenApparaten"), kaart = vak.locator(".node");
  await expect(page.locator("#nodeCards .node")).toHaveCount(2); await expect(kaart).toHaveCount(2); await expect(vak).toContainText("Geen servers: staat er een uit, dan werkt je cloud gewoon door.");
  await expect(kaart.first()).toContainText("Google Pixel 9"); await expect(kaart.first().getByRole("link", { name: /Beslist mee als je hoofdserver uitvalt/ })).toHaveAttribute("href", "#instellingen/meebeslissen");
  await expect(kaart.first()).toContainText("97% van de tijd bereikbaar."); await expect(kaart.first()).toContainText("3,2 GB"); await expect(kaart.first().locator(".name")).toHaveAttribute("href", `#instellingen/onderdelen/${TEL.id}`);
  await expect(kaart.nth(1).locator(".let")).toContainText("Hij heeft een nieuw wachtwoord nodig."); expect(await buiten(page, "#tab-nodes")).toEqual([]); await shot(page, "servers"); await vak.scrollIntoViewIfNeeded(); await shot(page, "servers-telefoon");
  // Zonder apparaten staat er hoe het kan, en een oudere server stuurt ze niet mee.
  eigen = []; await expect(kaart).toHaveCount(0); await expect(vak.getByRole("link", { name: "meebeslissen bij een storing" })).toBeVisible(); await shot(page, "servers-geen");
  eigen = undefined; await expect(vak).toBeHidden(); expect(errors).toEqual([]);
});

test("Eigen servers: hij staat tussen wat je zelf hebt staan", async ({ page, request }) => {
  await request.post("/__test/reset");
  await page.route("**/api/cluster/eigen", (r) => r.fulfill({ json: { enabled: true, eisen: eisen(42e9, 7946), gebruikt: 42e9, adresVanzelf: false, regels: { tekst: "Wachten", backupUren: 24, proefDagen: 7 }, servers: [], apparaten: [TEL, { ...NAS, kopie: { ...NAS.kopie, mis: null } }], lopend: null, opslagEis: opslagEis(42e9), opslagMap: "/opt/x", opslag: [], opslagLopend: null, opslagVult: null } }));
  await openOp(page, "instellingen/eigenserver"); const root = page.locator('.settings-sec[data-sec="eigenserver"]'), rij = root.locator("li", { hasText: "Google Pixel 9" });
  await expect(rij).toContainText("Beslist mee als je hoofdserver uitvalt · Bewaart een kopie van je cloud"); await expect(rij).toContainText("Doet mee"); expect(await buiten(page, '.settings-sec[data-sec="eigenserver"]')).toEqual([]); await shot(page, "eigenservers");
  await root.locator("[data-tel]").click(); await expect(page).toHaveURL(/#instellingen\/meebeslissen$/);
});

test("Alle onderdelen: een eigen pagina, zonder wat alleen bij een server hoort", async ({ page, request }) => {
  await request.post("/__test/reset");
  const kort = { id: "ccccccccccc1", soort: "apparaat", naam: TEL.naam, aanbieder: "cloud", van: "cloud", plek: "", stand: null, type: null, gb: null, maand: null, hoort: "cloud", los: false, anders: 0, ip: null, rol: null, draait: ["beslist", "kopie"], wie: TEL.id, weg: null };
  await page.route("**/api/cluster/onderdelen", (r) => r.fulfill({ json: { enabled: true, beheerd: false, bezig: false, lijst: [kort], bij: [], laatst: [{ id: 1, onderdeel: kort.id, at: NU - DAG, wat: "feit:taken", oud: null, nieuw: "kopie", door: "jij", soort: "apparaat", naam: TEL.naam }] } }));
  await page.route(/\/api\/cluster\/onderdelen\/[^/?]+/, (r) => r.fulfill({ json: { ...kort, nummer: TEL.id, regio: null, kosten: { maand: null, bij: 0 }, eerst: NU - 9 * DAG, gemaakt: null, daar: null, hier: { type: null, feiten: { taken: ["beslist", "kopie"], versie: "1.330", gezien: NU - 60_000, bereikbaar: 97, "kopie-tot": NU - DAG, bezet: 3.2 } }, verschil: [], gelezen: null, aan: [], log: [], meer: false, taken: [], ruw: [], kan: { naam: null, herstart: null, groter: false, weg: null } } }));
  await openOp(page, "instellingen/onderdelen"); const root = page.locator('section[data-sec="onderdelen"]'); await expect(root.locator("[data-lijst] .ond-rij")).toContainText("Eigen apparaat · Beslist mee, Kopie van je cloud"); await shot(page, "onderdelen");
  await root.locator("[data-lijst] .ond-rij").click(); await expect(root).toContainText("Dit is geen server. Staat hij uit, dan werkt je cloud gewoon door."); await expect(root).toContainText("97% van de tijd"); await expect(root).toContainText("3,2 GB");
  await expect(root).not.toContainText("Zit vast aan"); await expect(root).not.toContainText("Nummer bij de aanbieder"); await expect(root).not.toContainText("undefined"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "onderdeel");
  await root.getByRole("link", { name: "Meebeslissen" }).click(); await expect(page).toHaveURL(/#instellingen\/meebeslissen$/);
});

test("Toestellen: je ziet welke telefoon je cloud helpt, en wat er stopt als je hem afsluit", async ({ page, request }) => {
  await request.post("/__test/reset"); const toestel = { id: TEL.id, naam: TEL.naam, model: TEL.naam, soort: "app", sinds: NU - 30 * DAG, laatst: NU - 60_000, ingelogd: true, dit: false, dicht: null };
  await page.route("**/api/toestellen", (r) => r.fulfill({ json: { toestellen: [toestel], programmas: [], blocked: null, wachtwoord: true, beheerders: [], mensen: [], keuze: null, helpt: [TEL] } }));
  await openOp(page, "instellingen/toestellen"); const rij = page.locator(`[data-toestel="${TEL.id}"]`); await expect(rij).toContainText("met de app · beslist mee · bewaart een kopie"); await rij.click();
  const dlg = page.locator("#toestelDlg"); await expect(dlg).toContainText("Deze telefoon beslist mee als een server uitvalt. Sluit je hem af, dan stopt dat."); await expect(dlg).toContainText("Op deze telefoon staat een kopie van je cloud."); await shot(page, "toestel");
});

test("Waar alles staat: de kopie op je telefoon staat in de tekening, maar telt niet als volledige back-up", async ({ page, request }) => {
  await request.post("/__test/reset"); const plek = (soort: string, stad: string | null, meer: object = {}) => ({ soort, stad, land: "NL", cloud: "scaleway", naam: "Scaleway", kaart: "scaleway/nl-ams", werkt: true, ...meer });
  const gevolg = { stad: [{ waar: "Amsterdam", uitslag: "stil" }], land: [{ waar: "NL", uitslag: "stil" }], cloud: [{ waar: "scaleway", uitslag: "stil" }] }; let vers = true;
  await page.route("**/api/zekerheid", (r) => r.fulfill({ json: { cluster: true, plekken: [plek("hoofd", "Amsterdam"), plek("kopie", "Amsterdam")], gevolgen: gevolg, blijft: "zwak", kwijt: "zwak", getest: null, terugDagen: 90, vanzelf: true, wissel: null, opTelefoon: { heel: NU - DAG, vers, deels: true }, adres: "x.nl", adresBij: 1, eigenaar: true } }));
  await openOp(page, "instellingen/zekerheid"); const root = page.locator('.settings-sec[data-sec="zekerheid"]'), ding = root.locator("#zk-tekening").getByRole("button", { name: "Je telefoon, Kopie" });
  await expect(ding).toBeVisible(); await expect(root.locator(".zk-stand")).toContainText("Al je gegevens op 1 server en in 1 back-up."); await shot(page, "tekening");
  await ding.click(); const dlg = page.locator("dialog[open]"); await expect(dlg).toContainText("als extra naast de back-ups"); await expect(dlg.getByRole("link", { name: "Hoe het ermee gaat" })).toHaveAttribute("href", "#instellingen/thuiskopie"); await expect(dlg.locator("[data-rol]")).toHaveCount(0); await dlg.getByRole("button", { name: "Sluiten" }).first().click();
  await inTaal(page, "en"); await shot(page, "tekening-en");
});
