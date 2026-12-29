import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
// Na een inbraak verder met nieuwe sleutels, in Beheer op telefoonformaat (web-console/nieuwesleutels.js). De cloud is nagespeeld: wat hij echt doet staat in test/nieuwesleutels.test.ts.
process.env.EIGEN_CONSOLE_LOCAL = "1"; kluisplek();
const { buildConsole } = await import("../../src/console/server.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

let beheer = "", app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => { app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" }); });
test.afterAll(() => app.close());
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/nieuw-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };

test("na een inbraak: nieuwe sleutel, nieuwe opslag en een nieuw wachtwoord", async ({ page }) => {
  await page.addInitScript(volgLaden); await page.goto(beheer);
  await page.evaluate(() => fetch("/api/setup/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ domain: "nieuw.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" }) }).then((r) => r.text()));
  const velden = [{ key: "token", label: "API-token", secret: true }], aanbieder = { id: "upcloud", naam: "UpCloud", land: "FI", sleutel: true, vers: false, was: true, velden, hulp: "", account: "" };
  let stand: object = { toestand: "draait", nieuw: true, gezien: Date.now(), opslag: [], aanbieders: [aanbieder] }, gestart: unknown = null, plekken: unknown = null, gemaakt: any = null, bezig: object | null = null, opslag: string[] = [];
  await page.route("**/api/verder", (r) => { if (r.request().method() === "POST") { gestart = r.request().postDataJSON(); return r.fulfill({ json: { ok: true } }); } return r.fulfill({ json: stand }); });
  await page.route("**/api/verder/plekken", (r) => { plekken = r.request().postDataJSON(); return r.fulfill({ json: { id: "upcloud", naam: "UpCloud", plekken: [{ id: "nl-ams1", plaats: "Amsterdam", land: "NL", maten: [{ size: "m", cpus: 2, ram: 4, monthly: 18 }] }] } }); });
  await page.route("**/api/verder/moment", (r) => r.fulfill({ json: { tot: 1_798_000_000_000, oudste: 1, stil: [] } }));
  const aanbod = [{ id: "upcloud", naam: "UpCloud", plekken: [{ id: "europe-1", naam: "Europa" }, { id: "europe-2", naam: "Noord-Europa" }], prijs: { euro: 5, gb: 250 }, traag: true, velden, bewaard: 0, servers: true }, { id: "scaleway", naam: "Scaleway", plekken: [{ id: "nl-ams", naam: "Amsterdam" }], prijs: { euro: 3, gb: 250 }, btw: true, velden, bewaard: 0, servers: false }];
  await page.route("**/api/verder/nieuw", (r) => r.fulfill({ json: { kan: false, aanbod, bezig, opslag } }));
  await page.route("**/api/verder/opslag", (r) => { gemaakt = r.request().postDataJSON(); bezig = { aanbieder: "scaleway", naam: "Scaleway", plek: "Amsterdam" }; return r.fulfill({ json: { ok: true } }); });

  // De sleutel die je cloud al had telt niet: je vult altijd een nieuwe in.
  await page.goto(`${beheer}/#verder`); await page.reload(); await page.getByRole("button", { name: "Er is ingebroken in mijn cloud" }).click();
  await expect(page.getByLabel("Alles nieuw, dat is het veiligst")).toBeChecked(); await expect(page.getByLabel("API-token")).toBeVisible(); await expect(page.locator("#f")).toContainText("trek de oude daar in"); await past(page, "sleutels");
  await page.getByLabel("Dezelfde houden").check(); await expect(page.getByLabel("API-token")).toHaveCount(0); await expect(page.locator("#f")).toContainText("kent deze sleutels"); await past(page, "zelfde");
  await page.getByLabel("Alles nieuw").check(); await page.getByLabel("API-token").fill("vers"); await page.getByRole("button", { name: "Plekken en prijzen bekijken" }).click();
  await expect(page.getByLabel("Plek")).toBeVisible(); expect(plekken).toEqual({ id: "upcloud", velden: { token: "vers" }, inbraak: true, nieuw: true });
  await page.locator("[name=wanneer]").fill("2026-12-20T14:30"); const hier = page.getByRole("button", { name: "Hier verder" }), moment = await page.evaluate(() => new Date("2026-12-20T14:30").getTime()); await hier.click();

  // Een nieuwe opslag, eventueel bij een ander. Gaat het mis, dan zie je waarom en kun je opnieuw.
  await expect(page.locator("h1")).toHaveText("Een nieuwe opslag"); await expect(page.locator("#f")).toContainText("De sleutel voor je servers kan dit ook"); await past(page, "opslag");
  await page.getByLabel("Aanbieder").selectOption("scaleway"); await expect(page.locator("#f")).not.toContainText("Bewaren kan"); await page.getByLabel("API-token").fill("sterk"); await past(page, "opslag-sleutel");
  await page.getByRole("button", { name: "Opslag maken" }).click(); await expect(page.locator("h1")).toHaveText("Bezig met je opslag"); expect(gemaakt).toEqual({ id: "scaleway", plek: "nl-ams", velden: { token: "sterk" } }); await past(page, "bezig");
  bezig = { ...bezig!, fout: "Scaleway neemt deze sleutel niet aan" }; await expect(page.getByRole("alert")).toHaveText("Scaleway neemt deze sleutel niet aan"); await past(page, "fout");
  await page.getByLabel("API-token").fill("sterk"); await page.getByRole("button", { name: "Opslag maken" }).click(); await expect(page.locator("h1")).toHaveText("Bezig met je opslag"); bezig = { ...bezig!, klaar: true }; opslag = ["scaleway-nl-ams-backup"];

  // Het wachtwoord twee keer hetzelfde, en zonder ja begint er niets.
  await expect(page.locator("h1")).toHaveText("Een nieuw wachtwoord"); await page.getByText("Wat er daarna nog moet").click(); await past(page, "wachtwoord");
  await page.getByLabel("Nieuw wachtwoord voor je cloud").fill("drie blauwe olifanten"); await page.getByLabel("Nog een keer").fill("drie blauwe olifantjes"); await hier.click(); await expect(page.locator("#f .msg")).toContainText("niet hetzelfde");
  await page.getByLabel("Nog een keer").fill("drie blauwe olifanten"); let vraag = ""; page.once("dialog", (d) => { vraag = d.message(); void d.dismiss(); }); await hier.click(); await expect.poll(() => vraag).toContain("Je krijgt alles tot en met"); expect(gestart).toBeNull();
  page.once("dialog", (d) => void d.accept()); await hier.click(); await expect.poll(() => gestart).toEqual({ id: "upcloud", plek: "nl-ams1", maat: "m", moment, inbraak: true, nieuw: { wachtwoord: "drie blauwe olifanten" } }); await expect(page).not.toHaveURL(/verder/);

  // Een kluis van vroeger kan het nog niet: dan staat er hoe wel.
  stand = { ...stand, nieuw: false }; await page.goto(`${beheer}/#verder`); await page.getByRole("button", { name: "Er is ingebroken in mijn cloud" }).click(); await expect(page.getByRole("link", { name: "Nieuw blad" })).toBeVisible(); await expect(page.getByLabel("Alles nieuw")).toHaveCount(0); await past(page, "vroeger");
  // In het overzicht zie je wat er nog overkomt.
  await page.route("**/api/state", async (r) => { const a = await r.fetch(); await r.fulfill({ json: { ...(await a.json()), done: true, step: "klaar" } }); });
  let vorige: object | null = { bestanden: 1234, klaar: false }; await page.route("**/api/status", (r) => r.fulfill({ json: { domain: "nieuw.test", appUrl: "https://cloud.nieuw.test", state: "awake", launch: null, adres: null, manifest: null, live: { vorige, health: {}, events: [], nodes: [{ id: "n-a", kind: "data", provider: "upcloud", region: "nl-ams1", country: "NL", status: "ready", isLeader: true }] } } }));
  await page.goto(`${beheer}/#`); await page.reload(); await expect(page.locator("#side")).toContainText("Er komen nog 1.234 bestanden over"); await past(page, "overzicht");
  vorige = null; await expect(page.locator("#side")).not.toContainText("vorige opslag"); await page.unrouteAll({ behavior: "ignoreErrors" });
});
