import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { buitenKader, volgLaden } from "../helpers/kaders.js";
// Onder een scherm van Instellingen staat wat ermee samenhangt (web/shared/verband.js). De stand van het cluster is nagebootst; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const plek = (soort: string, stad: string, land: string, cloud: string, naam: string, kaart: string) => ({ soort, stad, land, cloud, naam, kaart, werkt: true });
const HOOFD = plek("hoofd", "Amsterdam", "NL", "scaleway", "Scaleway", "scaleway/nl-ams-1"), KOPIE = plek("kopie", "Parijs", "FR", "scaleway", "Scaleway", "scaleway/fr-par"), RESERVE = plek("reserve", "Helsinki", "FI", "hetzner", "Hetzner", "hetzner/hel1"), GETUIGE = plek("getuige", "Frankfurt", "DE", "upcloud", "UpCloud", "upcloud/de-fra1");
const WAAR = { cluster: true, blijft: "zwak", kwijt: "kan", getest: Date.UTC(2026, 11, 20, 12), terugDagen: 30, vanzelf: true, wissel: null, adres: "wolk.voorbeeld", adresBij: 1, eigenaar: true, plekken: [HOOFD, KOPIE], gevolgen: { stad: [{ waar: "Amsterdam", uitslag: "terug" }], land: [{ waar: "NL", uitslag: "terug" }], cloud: [{ waar: "scaleway", uitslag: "weg" }] } };
const server = (kind: string, naam: string, stad: string, country: string, nodeId: string | null) => ({ kind, provider: naam.toLowerCase(), naam, region: stad, stad, country, size: "s", bedrag: 5, nodeId });
const [A, H, F] = [server("data", "Scaleway", "Amsterdam", "NL", "n1"), server("data", "Hetzner", "Helsinki", "FI", null), server("witness", "UpCloud", "Frankfurt", "DE", null)];
const PLAN = { niveau: 2, gehaald: true, servers: [A, H, F], erbij: [H, F], weg: [], los: [], weer: [], bedrag: 21, nu: 11, onbekend: false, waarom: ["Je cloud werkt dan door als een stad uitvalt."], letOp: [], nodig: true, vanzelf: null, wat: "x" };
const STRAKS = { blijft: "sterk", plekken: [HOOFD, RESERVE, GETUIGE, KOPIE] };
const V = { uitval: 2, kopie: 2, eigendom: 0, prijs: 0, rust: 1, backup: 1, opslag: 0, kracht: 0, ruimte: 0, kleiner: 0 };
const profiel = (gekozen: boolean, klaar = false) => ({ enabled: true, voorkeur: gekozen ? { profiel: "gewoon", ...V, max: null, zelf: false } : null, treden: [], max: null, profielen: [{ id: "gewoon", naam: "Goede balans", uitleg: "Voor de meeste mensen.", aanrader: true, v: V, bedrag: 21, gehaald: true, kort: ["3 servers", "3 steden"] }],
  plan: gekozen ? { ...PLAN, ...(klaar ? { erbij: [], servers: [A] } : {}) } : null, straks: gekozen ? STRAKS : null, gevolgen: null, vooraf: null, werk: null, terug: false, losgekoppeld: [], verdeling: null, aanbieders: [], adresVanzelf: true, adres: null, sleutels: 3, prijzen: null });
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };
const blok = (page: Page) => page.locator(".verband"), rij = (page: Page, sec: string) => page.locator(`.verband [data-verband="${sec}"]`);
async function begin(page: Page, breed: number, hoog: number, p: () => unknown = () => profiel(true)) {
  await page.request.post("/__test/reset"); await page.addInitScript(volgLaden);
  await page.route("**/api/zekerheid", (r) => r.fulfill({ json: WAAR })); await page.route(/\/api\/cluster\/profiel$/, (r) => r.fulfill({ json: p() }));
  await page.route("**/api/cluster/profiel/voorbeeld", (r) => r.fulfill({ json: { plan: PLAN, straks: STRAKS, kort: ["3 servers"], gevolgen: [{ naam: "Servers", waarde: "2 met al je gegevens, en een scheidsrechter", nu: "1 server" }] } }));
  await page.setViewportSize({ width: breed, height: hoog }); await page.goto("/");
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
const ga = async (page: Page, naar: string) => { await page.goto(`/#${naar}`); await page.evaluate("window.stil()"); };

test("op de telefoon: één dichte regel onder het scherm, die zegt waarom ze samenhangen en hoe het daar staat", async ({ page }) => {
  await begin(page, 390, 780); let vragen = 0;
  await page.route("**/api/verband", (r) => { vragen++; return r.fulfill({ json: { schermen: [{ sec: "zekerheid", nu: "1 server, 1 back-up" }, { sec: "kosten", nu: "€ 11,00 per maand" }] } }); });
  await ga(page, "instellingen/profiel"); const kop = blok(page).locator("summary");
  await expect(kop).toContainText("Hangt samen met"); await expect(kop).toContainText("Waar alles staat"); expect(vragen, "pas als je kijkt").toBe(0); await shot(page, "verband-dicht");
  expect(await schermen(page)).toBeLessThan(1.3);
  // Open: de rest van het scherm gaat dicht, en andersom.
  await kop.click(); await expect(rij(page, "zekerheid")).toContainText("hoeveel servers en back-ups je hebt"); await expect(rij(page, "zekerheid").locator(".val")).toHaveText("1 server, 1 back-up"); await expect(rij(page, "beoordeling").locator(".val")).toBeHidden();
  await expect(page.locator('[data-sec="profiel"] details.fold[open]')).toHaveCount(0); await expect(blok(page).locator("h4")).toHaveText(["Dit bepaalt mee", "Dit verandert mee"]); await shot(page, "verband-open");
  expect(await page.evaluate(buitenKader)).toEqual([]); expect(vragen).toBe(1);
  await page.locator('[data-sec="profiel"] summary', { hasText: "Advies" }).click(); await expect(blok(page).locator("details")).not.toHaveAttribute("open", "");
  // Naar het andere scherm, en van daar weer terug.
  await kop.click(); await rij(page, "opslagsoorten").click(); await expect(page).toHaveURL(/#instellingen\/opslagsoorten$/); await expect(blok(page).locator("details")).not.toHaveAttribute("open", "");
  await kop.click(); await expect(rij(page, "profiel")).toContainText("Je profiel bepaalt wanneer oude bestanden"); await rij(page, "profiel").click(); await expect(page).toHaveURL(/#instellingen\/profiel$/);
  // Bij Servers, dat zijn scherm op de telefoon zelf ombouwt tot blokken, werkt het net zo.
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true, self: "een", leader: "een", lastSeq: 1, monthlyCost: 5, policy: {}, stores: [], jobs: [], events: [], dns: [], nodes: [{ id: "een", status: "ready", kind: "data", provider: "hetzner", place: "een", country: "DE", monthly_cost: 5, isSelf: true, isLeader: true, lastContact: Date.now() }] } }));
  await ga(page, "nodes"); await expect(page.locator("#tab-nodes .nodes-fold")).toBeVisible(); await kop.click(); await expect(rij(page, "zekerheid").locator(".val")).toHaveText("1 server, 1 back-up"); await expect(page.locator(".nodes-fold details.fold[open]")).toHaveCount(0); expect(await page.evaluate(buitenKader)).toEqual([]); await shot(page, "verband-servers");
  await page.locator(".nodes-fold summary", { hasText: "Stand en kosten" }).click(); await expect(blok(page).locator("details")).not.toHaveAttribute("open", ""); await shot(page, "verband-servers-dicht");
  // Een lijst zonder relaties, en een scherm buiten Instellingen, hebben het blok niet.
  await ga(page, "instellingen/plekken"); await expect(blok(page)).toBeHidden(); await ga(page, "mail"); await expect(blok(page)).toBeHidden();
});

test("op de computer: open onder het scherm, en een lange lijst begint met de eerste zes", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await begin(page, 1200, 900); await ga(page, "instellingen/afspraken");
  await expect(blok(page).locator("[data-verband]")).toHaveCount(6); await blok(page).getByRole("button", { name: /^Alle \d+ tonen$/ }).click(); expect(await blok(page).locator("[data-verband]").count()).toBeGreaterThan(12);
  await expect(rij(page, "gasten")).toContainText("wie gasten mag uitnodigen"); expect(await page.evaluate(buitenKader)).toEqual([]); await shot(page, "verband-regels");
  // Een blok in een lijst hoort bij die lijst; hoe het nu staat komt van de cloud zelf.
  await ga(page, "instellingen/veilig"); await expect(rij(page, "afspraken")).toContainText("tweede inlogstap"); await expect(rij(page, "afspraken").locator(".val")).toHaveText("Nog geen regels"); await shot(page, "verband-veilig");
  // Lukt het ophalen niet, dan staat de lijst er gewoon.
  await page.route("**/api/verband", (r) => r.abort()); await ga(page, "instellingen/gebruikers"); await expect(rij(page, "toegang")).toBeVisible(); await expect(rij(page, "toegang").locator(".val")).toBeHidden();
  expect(errors).toEqual([]);
});

test("wat op elkaar volgt: de volgende stap op het ene scherm, en wat ervoor komt op het andere", async ({ page }) => {
  await begin(page, 390, 780); await ga(page, "instellingen/importeren"); const kop = blok(page).locator("summary"), koppen = blok(page).locator("h4");
  await kop.click(); await expect(koppen).toHaveText(["Dit bepaalt mee", "Dit komt ervoor", "Dit doe je hierna"]); expect(await page.evaluate(buitenKader)).toEqual([]); await shot(page, "volgt-importeren");
  await rij(page, "overzetten").click(); await expect(page).toHaveURL(/#instellingen\/overzetten$/); await kop.click(); await expect(rij(page, "importeren")).toBeVisible(); await expect(koppen).toContainText(["Dit komt ervoor", "Dit doe je hierna"]);
  await expect(rij(page, "doen").locator(".val")).toHaveText(/open$/); expect(await page.evaluate(buitenKader)).toEqual([]); await shot(page, "volgt-overzetten");
  // Een lijst van een app herhaalt niet wat er al als regel in staat.
  await ga(page, "instellingen/mailkeuzes"); await expect(page.locator('[data-sec="mailkeuzes"] a[href="#instellingen/mailgemak"]')).toBeVisible(); await expect(rij(page, "mailgemak")).toHaveCount(0);
});

test("Waar alles staat en Profiel horen bij elkaar: van wat er nu staat naar wat je koos, met een tekening van straks", async ({ page }) => {
  let stand = profiel(false); await begin(page, 390, 780, () => stand);
  await ga(page, "instellingen/zekerheid"); const rijP = page.locator(".zk-profiel"); await expect(rijP).toContainText("Nog niet gekozen"); await expect(rij(page, "profiel")).toHaveCount(0); expect(await schermen(page)).toBeLessThan(1.3); await shot(page, "waar-zonder-profiel");
  await rijP.click(); await expect(page).toHaveURL(/#instellingen\/profiel$/);
  // Voor je kiest zie je al hoe het wordt.
  await page.locator('[data-profiel="gewoon"]').click(); const dlg = page.locator("dialog[open]"); await dlg.locator("summary", { hasText: "Zo staat alles straks" }).click();
  await expect(dlg.getByRole("img", { name: /Hoofdserver, Amsterdam, Scaleway; Reserve, Helsinki, Hetzner; Scheidsrechter, Frankfurt, UpCloud; Back-up, Parijs, Scaleway/ })).toBeVisible(); await expect(dlg.locator('svg [role="button"]')).toHaveCount(0); await shot(page, "voorbeeld-straks");
  await dlg.locator("a", { hasText: "Waar alles staat" }).click(); await expect(dlg).toHaveCount(0); await expect(page).toHaveURL(/#instellingen\/zekerheid$/);
  // Gekozen, maar nog niet doorgevoerd: wat het oplevert, in dezelfde woorden als op dit scherm.
  stand = profiel(true); await page.reload(); await expect(rijP).toContainText("Profiel: Goede balans"); await expect(rijP).toContainText('gaat "Blijft het werken?" van Kwetsbaar naar Sterk'); expect(await schermen(page)).toBeLessThan(1.3); await shot(page, "waar-met-profiel");
  await rijP.click(); await page.locator('[data-sec="profiel"] summary', { hasText: "Zo staat alles straks" }).click(); await expect(page.locator('[data-sec="profiel"] .ct-vast')).toBeVisible(); await shot(page, "advies-straks");
  stand = profiel(true, true); await page.goto("/#instellingen/zekerheid"); await page.reload(); await expect(rijP).toContainText("Alles staat zoals dit profiel het wil."); await shot(page, "waar-klaar");
});
