import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
// "Ergens anders verder" in Beheer op telefoonformaat (web-console/verder.js). De cloud zelf wordt nagespeeld: wat hij echt doet staat in test/verder.test.ts.
process.env.EIGEN_CONSOLE_LOCAL = "1"; kluisplek();
const { buildConsole } = await import("../../src/console/server.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

let beheer = "", app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => { app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" }); });
test.afterAll(() => app.close());
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/verder-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };

test("kiezen waar je cloud verdergaat als alles weg is", async ({ page }) => {
  await page.addInitScript(volgLaden); await page.goto(beheer);
  await page.evaluate(() => fetch("/api/setup/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ domain: "verder.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" }) }).then((r) => r.text()));
  const gezien = Date.UTC(2026, 11, 29, 8, 30), velden = [{ key: "token", label: "API-token", secret: true }]; let gevraagd: unknown = null, sleutel: unknown = null;
  await page.route("**/api/verder", async (r) => {
    if (r.request().method() === "POST") { gevraagd = r.request().postDataJSON(); return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { toestand: "weg", gezien, opslag: [{ naam: "scaleway-nl-ams-backup", ok: true }, { naam: "upcloud-europe-1-backup", ok: false }], aanbieders: [
      { id: "scaleway", naam: "Scaleway", land: "FR", sleutel: true, was: false, velden, hulp: "", account: "" }, { id: "upcloud", naam: "UpCloud", land: "FI", sleutel: true, was: true, velden, hulp: "", account: "" },
      { id: "hetzner", naam: "Hetzner", land: "DE", sleutel: false, was: false, velden, hulp: "Maak in de console bij Security een API-token met lezen en schrijven.", account: "https://www.hetzner.com/" }] } });
  });
  await page.route("**/api/verder/plekken", async (r) => {
    sleutel = r.request().postDataJSON(); if ((sleutel as { velden: { token?: string } }).velden.token === "fout") return r.fulfill({ status: 400, json: { error: "Inloggen bij Hetzner lukt niet: unauthorized" } });
    return r.fulfill({ json: { id: "hetzner", naam: "Hetzner", plekken: [{ id: "fsn1", plaats: "Falkenstein", land: "DE", maten: [{ size: "cx22", cpus: 2, ram: 4, monthly: 5.99 }, { size: "cx32", cpus: 4, ram: 8, monthly: 9.99, schijf: 160 }] }, { id: "hel1", plaats: "Helsinki", land: "FI", maten: [{ size: "cx11", cpus: 1, ram: 2, monthly: null }, { size: "cx22", cpus: 2, ram: 4, monthly: 6.49 }] }] } });
  });
  await page.goto(`${beheer}/#verder`); await page.reload();
  await expect(page.locator("h1")).toHaveText("Waar gaat je cloud verder?"); await expect(page.locator(".lead")).toContainText("Geen enkele server geeft antwoord"); await expect(page.locator("#f")).toContainText("Geen antwoord van opslag upcloud-europe-1-backup");
  await expect(page.getByLabel("Aanbieder"), "de aanbieder waar het misging staat niet vooraan").toHaveValue("scaleway"); await past(page, "begin");
  await page.getByLabel("Aanbieder").selectOption("upcloud"); await expect(page.locator("#f")).toContainText("Hier draaide je cloud"); await past(page, "was");
  await page.getByLabel("Aanbieder").selectOption("hetzner"); const bekijk = page.getByRole("button", { name: "Plekken en prijzen bekijken" });
  await page.getByLabel("API-token").fill("fout"); await bekijk.click(); await expect(page.locator("#f .msg")).toContainText("Inloggen bij Hetzner lukt niet"); await past(page, "sleutel");
  await page.getByLabel("API-token").fill("goed"); await bekijk.click(); await expect(page.getByLabel("Plek")).toBeVisible(); expect(sleutel).toEqual({ id: "hetzner", velden: { token: "goed" } });
  await expect(page.locator("[name=maat]:checked"), "4 GB staat klaar").toHaveValue("cx22"); await expect(page.locator("#f")).toContainText("8 GB geheugen, 160 GB schijf"); await page.getByLabel("Plek").selectOption("hel1"); await expect(page.locator("#f")).toContainText("prijs onbekend"); await expect(page.locator("[name=maat]:checked")).toHaveValue("cx22");
  await page.getByText("Wat er gebeurt").click(); await expect(page.locator("#f")).toContainText("dan gaat die op slot"); await past(page, "plek");
  // Zonder ja gebeurt er niets.
  let vraag = ""; page.once("dialog", (d) => { vraag = d.message(); void d.dismiss(); }); await page.getByRole("button", { name: "Hier verder" }).click(); await expect.poll(() => vraag).toContain("6,49"); expect(gevraagd).toBeNull();
  page.once("dialog", (d) => void d.accept()); await page.getByRole("button", { name: "Hier verder" }).click(); await expect.poll(() => gevraagd).toEqual({ id: "hetzner", plek: "hel1", maat: "cx22" }); await expect(page).not.toHaveURL(/verder/); await expect(page.locator("h1")).not.toHaveText("Waar gaat je cloud verder?");
  // Met een back-up van een eerder moment: eerst zien tot waar je dan komt.
  let toen: unknown = null, uitslag: object = { tot: null, oudste: gezien, stil: [] };
  await page.route("**/api/verder/moment", (r) => { toen = r.request().postDataJSON(); return r.fulfill({ json: uitslag }); });
  const kies = async () => { await page.getByLabel("Aanbieder").selectOption("scaleway"); await bekijk.click(); await expect(page.getByLabel("Plek")).toBeVisible(); };
  await page.goto(`${beheer}/#verder`); await kies(); await expect(page.locator("[name=wanneer]")).toBeHidden(); await page.getByLabel("Plek").selectOption("hel1");
  await page.getByLabel("Welke back-up").selectOption("eerder"); await expect(page.locator("[name=wanneer]")).toBeVisible(); await expect(page.getByLabel("Plek"), "je keuze blijft staan").toHaveValue("hel1"); await past(page, "moment");
  const hier = page.getByRole("button", { name: "Hier verder" }), msg = page.locator("#f .msg"); gevraagd = null;
  await hier.click(); await expect(msg).toContainText("Kies eerst een datum"); expect(toen).toBeNull();
  await page.locator("[name=wanneer]").fill("2026-12-20T14:30"); const moment = await page.evaluate(() => new Date("2026-12-20T14:30").getTime());
  await hier.click(); await expect(msg).toContainText("De oudste is van"); expect(toen).toEqual({ moment }); expect(gevraagd).toBeNull(); await past(page, "moment-te-vroeg");
  uitslag = { tot: moment - 5000, oudste: 1, stil: [] }; page.once("dialog", (d) => { vraag = d.message(); void d.accept(); }); await hier.click();
  await expect.poll(() => gevraagd).toEqual({ id: "hetzner", plek: "hel1", maat: "cx22", moment }); expect(vraag).toContain("Je krijgt alles tot en met"); expect(vraag).toContain("6,49"); await expect(page).not.toHaveURL(/verder/);
  // Is er ingebroken, dan kan het ook terwijl je cloud nog draait, en altijd met een moment van ervoor.
  await page.unroute("**/api/verder"); await page.route("**/api/verder", (r) => { if (r.request().method() === "POST") { gevraagd = r.request().postDataJSON(); return r.fulfill({ json: { ok: true } }); } return r.fulfill({ json: { toestand: "draait", gezien, opslag: [], aanbieders: [{ id: "scaleway", naam: "Scaleway", land: "FR", sleutel: true, was: true, velden, hulp: "", account: "" }] } }); });
  await page.goto(`${beheer}/#verder`); await expect(page.locator(".lead")).toContainText("Je cloud draait gewoon"); await past(page, "draait"); await page.getByRole("button", { name: "Er is ingebroken in mijn cloud" }).click();
  await expect(page.locator(".lead")).toContainText("Zet je servers eerst uit"); await past(page, "inbraak"); await kies(); await expect(page.getByLabel("Welke back-up")).toHaveCount(0); await page.locator("[name=wanneer]").fill("2026-12-20T14:30"); await past(page, "inbraak-plek");
  gevraagd = null; page.once("dialog", (d) => void d.accept()); await hier.click(); await expect.poll(() => gevraagd).toEqual({ id: "hetzner", plek: "fsn1", maat: "cx22", moment, inbraak: true }); await expect(page).not.toHaveURL(/verder/);
  // Draait je cloud gewoon, dan valt er niets te kiezen.
  await page.unroute("**/api/verder"); await page.route("**/api/verder", (r) => r.fulfill({ json: { toestand: "draait", gezien: null, opslag: [], aanbieders: [] } })); await page.goto(`${beheer}/#verder`);
  await expect(page.locator(".lead")).toContainText("Je cloud draait gewoon"); await expect(page.locator("#f")).toHaveCount(0);
  // Meteen weer terug, terwijl het vorige scherm nog op zijn antwoord wacht: dat schuift er dan niet alsnog overheen.
  await page.route("**/api/key", async (r) => { await new Promise((k) => setTimeout(k, 700)); await r.continue(); });
  const vraagt = page.waitForRequest("**/api/key"), antwoord = page.waitForResponse("**/api/key"); await page.locator("#back").click(); await expect(page).not.toHaveURL(/verder/); await vraagt;
  // Beheer komt er niet bij, maar je cloud antwoordt gewoon: ook dan begint er niets.
  await page.unroute("**/api/verder"); await page.route("**/api/verder", (r) => r.fulfill({ json: { toestand: "dicht", gezien, opslag: [], aanbieders: [] } })); await page.goto(`${beheer}/#verder`);
  await expect(page.locator(".lead")).toContainText("Probeer een ander netwerk"); await (await antwoord).finished(); await page.evaluate(() => new Promise((k) => setTimeout(k, 50))); await expect(page.locator(".lead")).toContainText("Probeer een ander netwerk"); await expect(page.locator("#f")).toHaveCount(0); await past(page, "dicht");
  // In het overzicht kun je hem dan nog wel openen, en niet per ongeluk opnieuw starten.
  await page.route("**/api/state", async (r) => { const a = await r.fetch(); await r.fulfill({ json: { ...(await a.json()), done: true, step: "klaar" } }); });
  const nodes = [{ id: "n-a", kind: "data", provider: "upcloud", region: "de-fra1", country: "DE", status: "ready" }]; let staat: object = { state: "blocked" };
  await page.route("**/api/status", (r) => r.fulfill({ json: { domain: "verder.test", appUrl: "https://cloud.verder.test", live: null, launch: null, adres: null, manifest: { updated: gezien, nodes }, ...staat } }));
  await page.goto(`${beheer}/#`); await page.reload(); await expect(page.locator("h1")).toHaveText("Beheer kan niet bij je cloud"); await expect(page.getByRole("link", { name: "Open mijn cloud" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Wakker maken" })).toHaveCount(0); await expect(page.getByRole("link", { name: "Ergens anders verder" })).toHaveCount(0); await past(page, "overzicht-dicht");
  staat = { state: "unreachable", half: true }; await page.reload(); await expect(page.locator(".state")).toContainText("Er reageert nog een server"); await expect(page.getByRole("link", { name: "Ergens anders verder" })).toBeVisible(); await past(page, "overzicht-half");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
