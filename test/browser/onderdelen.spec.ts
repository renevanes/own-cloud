/** Alle onderdelen (web/features/onderdelen.js): zoeken en filteren, één onderdeel met alles erover, doortikken en terug. Met een nagebootste cloud. */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
import { LIJST, lijst, maten, onderdeel } from "./onderdelenstand.js";
import { inTaal, openOp, ververs } from "./toestel.js";
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const past = (page: Page) => page.locator('section[data-sec="onderdelen"]').evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

async function open(page: Page, hash: string, stand: { l: object; nu: number } = { l: lijst(), nu: 0 }) {
  await page.request.post("/__test/reset");
  await page.route("**/api/cluster/onderdelen", (r) => r.fulfill({ json: stand.l }));
  await page.route("**/api/cluster/onderdelen/nu", (r) => { stand.nu++; return r.fulfill({ json: { bezig: true } }); });
  await page.route(/\/api\/cluster\/onderdelen\/(?!nu$)[^/?]+/, (r) => { const o = onderdeel(decodeURIComponent(new URL(r.request().url()).pathname.split("/").at(-1)!)); return o ? r.fulfill({ json: o }) : r.fulfill({ status: 404, json: { error: "Dit onderdeel staat niet meer in je cloud of in je account." } }); });
  await openOp(page, hash);
  return { root: page.locator('section[data-sec="onderdelen"]'), stand };
}

test("de lijst: van je cloud, wat misschien onnodig geld kost, en zoeken", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root } = await open(page, "instellingen/onderdelen"), rijen = root.locator("[data-lijst] .ond-rij");
  await expect(rijen).toHaveCount(5); await expect(rijen.first()).toContainText("Hetzner Falkenstein"); await expect(rijen.first()).toContainText("142.132.10.20");
  await expect(root.locator(".meer-status.warn")).toContainText("Bij Hetzner Falkenstein klopt iets niet"); await shot(page, "lijst");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page)).toEqual([]);
  await root.getByRole("button", { name: "Meer laten zien" }).click(); await expect(rijen).toHaveCount(8);
  await root.locator("[data-kwijt]").click(); await expect(rijen).toHaveCount(2); await expect(root.locator('[data-ond="hoort"]')).toHaveValue("kwijt"); await expect(rijen.first()).toContainText("Kost misschien onnodig geld"); await shot(page, "kwijt");
  await root.locator('[data-ond="hoort"]').selectOption("alles"); await root.locator('[data-ond="zoek"]').fill("5.75 server"); await expect(rijen).toHaveCount(1); await expect(rijen).toContainText("webshop");
  await root.locator('[data-ond="zoek"]').fill(""); await root.locator('[data-ond="van"]').selectOption("upcloud"); await expect(rijen).toHaveCount(2);
  await root.getByText("Nagekeken per aanbieder").click(); await expect(root.locator("[data-bron]")).toContainText("Je sleutel mag dit niet zien: Netwerken."); await expect(root.locator("[data-bron]")).toContainText("Gaf de laatste keer geen antwoord");
  await root.getByText("Laatst veranderd").click(); await expect(root.locator("[data-laatst]")).toContainText("Formaat: eerst cx23, nu cx33"); await shot(page, "laatst");
  expect(errors).toEqual([]);
});

test("één server: alles erover, doortikken naar wat eraan vastzit, en terug", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root } = await open(page, "instellingen/onderdelen"); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(5);
  await page.evaluate(() => { location.hash = "instellingen/onderdelen/data-1"; }); // op het nummer van de server, zoals een link vanaf Updates
  await expect(root.locator("h2")).toHaveText("Hetzner Falkenstein"); await expect(root.locator(".note")).toContainText("Je cloud denkt dat dit formaat cx23 is, bij de aanbieder staat cx33.");
  const feiten = root; await expect(feiten).toContainText("Hoofdserver"); await expect(feiten).toContainText("cx33, 4 vCPU, 8 GB geheugen, 80 GB schijf"); await expect(feiten).toContainText("Volgens Hetzner Cloud"); await expect(feiten).toContainText("1.310");
  await shot(page, "server"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page)).toEqual([]);
  await root.getByText("Wat er veranderde").click(); await expect(root.locator(".ond-log")).toContainText("Formaat: eerst cx23, nu cx33"); await expect(root.locator(".ond-log")).toContainText("Rol: eerst Reserve, nu Hoofdserver"); await expect(root.locator(".ond-log")).toContainText("Zit vast aan: Schijf eigen-schijf erbij"); await expect(root.locator(".ond-log")).toContainText("Server gemaakt"); await shot(page, "log");
  await root.getByText("Meer gegevens").click(); await expect(root.locator(".fold-body, details").filter({ hasText: "Nummer bij de aanbieder" }).first()).toContainText("Ubuntu 24.04"); await expect(root.locator(".fold-body, details").filter({ hasText: "Nummer bij de aanbieder" }).first()).toContainText("104857601"); await shot(page, "meer"); expect(await past(page)).toEqual([]);
  await root.getByText("Alle technische gegevens").click(); await expect(root.locator(".ond-ruw div")).toHaveCount(40); await root.locator("[data-ruw]").click(); await expect(root.locator(".ond-ruw div")).toHaveCount(60); await shot(page, "ruw"); expect(await past(page)).toEqual([]);
  await root.locator("summary", { hasText: "Zit vast aan" }).click(); await root.locator(".ond-rij", { hasText: "eigen-cloud" }).click();
  await expect(root.locator("h2")).toHaveText("eigen-cloud"); await expect(page).toHaveURL(/#instellingen\/onderdelen\/aaaaaaaaaaa5$/);
  await root.getByText("Wat de firewall doorlaat").click(); await expect(root.locator(".ond-lang")).toContainText("Poort 443 (TCP) mag naar binnen"); await expect(root.locator(".ond-lang")).toContainText("Al het andere blijft buiten"); await shot(page, "firewall");
  // De terugveeg gaat één stap terug: eerst de server, dan de lijst.
  await page.evaluate(() => (window as any).__eigenBack()); await expect(root.locator("h2")).toHaveText("Hetzner Falkenstein");
  await page.locator("#kopTerug").click(); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(5); await expect(page).toHaveURL(/#instellingen\/onderdelen$/);
  expect(errors).toEqual([]);
});

test("verversen, een onderdeel dat er niet meer is, en alles bij één aanbieder", async ({ page }) => {
  const { root, stand } = await open(page, "instellingen/onderdelen/bestaat-niet"); await expect(root.getByRole("alert")).toContainText("Dit onderdeel staat niet meer");
  await page.evaluate(() => { location.hash = "instellingen/onderdelen/bij:upcloud"; }); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(2);
  stand.l = lijst({ lijst: LIJST.filter((r) => r.id !== "bbbbbbbbbbb1") }); await ververs(page); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(1); expect(stand.nu).toBe(1);
  // Vanuit Kosten: alleen wat er is achtergebleven.
  stand.l = lijst(); await page.evaluate(() => { location.hash = "instellingen/onderdelen/kwijt"; }); await expect(root.locator('[data-ond="hoort"]')).toHaveValue("kwijt"); await expect(root.locator('[data-ond="van"]')).toHaveValue(""); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(2);
  stand.l = { enabled: false }; await page.reload(); await expect(root).toContainText("Deze cloud draait op één eigen server.");
});

test("van Updates naar een server: het pad erboven wijst de lijst aan, en in het Engels klopt het ook", async ({ page }) => {
  const { root } = await open(page, "instellingen/zekerheid"); await expect(page.locator('section[data-sec="zekerheid"]')).toBeVisible(); await page.evaluate(() => { location.hash = "instellingen/onderdelen/data-1"; }); await expect(root.locator("h2")).toHaveText("Hetzner Falkenstein");
  await page.locator("#menuPad").getByRole("link", { name: "Alle onderdelen" }).click(); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(5); await expect(page).toHaveURL(/#instellingen\/onderdelen$/);
  const en = await inTaal(page, "en"); await en.route(/\/api\/cluster\/onderdelen\/[^/?]+/, (r) => r.fulfill({ json: onderdeel("data-1")! })); await en.evaluate(() => { location.hash = "instellingen/onderdelen/data-1"; });
  const r = en.locator('section[data-sec="onderdelen"]'); await expect(r).toContainText("Your cloud thinks the size is cx23, the provider shows cx33."); await expect(r).toContainText("According to Hetzner Cloud"); await expect(r).toContainText("Main server"); await expect(r).toContainText("IP address"); await r.locator("summary", { hasText: "What changed" }).click(); await expect(r.locator(".ond-log")).toContainText("Size: was cx23, now cx33"); await expect(r.locator(".ond-log")).not.toContainText(" om "); await shot(en, "engels");
});

test("een server aanpassen: een andere naam, opnieuw starten en groter maken, met eerst wat er gebeurt en wat het kost", async ({ page }) => {
  const errors: string[] = [], gevraagd: [string, unknown][] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root } = await open(page, "instellingen/onderdelen"), dlg = page.locator("#onderdeelDlg"), eerst = { v: true };
  await page.route(/\/api\/cluster\/onderdelen\/[^/]+\/(naam|herstart|groter|kleiner|maat)$/, (r) => {
    const wat = new URL(r.request().url()).pathname.split("/").at(-1)!; if (r.request().method() === "GET") return r.fulfill({ json: maten() });
    gevraagd.push([wat, r.request().postDataJSON()]);
    if (wat === "groter" && eerst.v) { eerst.v = false; return r.fulfill({ status: 409, json: { error: "De prijs is net veranderd. Kijk nog eens." } }); }
    return r.fulfill({ json: { naam: "Mijn server", maat: null } });
  });
  await page.evaluate(() => { location.hash = "instellingen/onderdelen/data-1"; }); await expect(root.locator("h2")).toHaveText("Hetzner Falkenstein");
  await root.getByText("Onderdeel aanpassen").click(); await expect(root.getByRole("button", { name: "Kleiner maken" })).toBeVisible(); await expect(root.getByRole("button", { name: "Deze server" })).toBeVisible(); await shot(page, "aanpassen"); expect(await past(page)).toEqual([]);
  await root.getByRole("button", { name: "Andere naam" }).click(); await expect(dlg).toContainText("Deze naam zie je overal in de app"); await shot(page, "naam");
  await dlg.locator("[name=naam]").fill("Mijn server"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await vensterDicht(page); await expect(page.getByText("Dit heet nu Mijn server.")).toBeVisible();
  await root.getByRole("button", { name: "Opnieuw starten" }).click(); await expect(dlg).toContainText("Eerst neemt je reserve het over"); await expect(dlg).toContainText("Er wordt niets gewist"); await shot(page, "herstart");
  await dlg.getByRole("button", { name: "Annuleren" }).click(); await vensterDicht(page); expect(gevraagd.map(([w]) => w)).toEqual(["naam"]);
  await root.getByRole("button", { name: "Opnieuw starten" }).click(); await dlg.getByRole("button", { name: "Opnieuw starten" }).click(); await vensterDicht(page);
  await root.getByRole("button", { name: "Groter maken" }).click(); await expect(dlg.locator("[name=maat]")).toHaveCount(4); await expect(dlg).toContainText("8 vCPU, 16 GB geheugen, 160 GB schijf"); await expect(dlg).toContainText("€ 12,60 per maand, € 5,45 meer dan nu");
  await expect(dlg).toContainText("Je grens is € 40,00 per maand voor je hele cloud. Nu kost die ongeveer € 25,65."); await expect(dlg.locator("label", { hasText: "8 vCPU, 16 GB geheugen, 160 GB" }).locator(".ond-over")).toHaveCount(0);
  await expect(dlg.locator("label", { hasText: "16 vCPU" }).locator(".ond-over")).toHaveText("Je hele cloud kost dan ongeveer € 41,60 per maand. Dat is meer dan je grens."); await shot(page, "groter");
  await dlg.getByText("16 vCPU").click(); await dlg.getByRole("button", { name: "Groter maken" }).click(); await expect(dlg.getByRole("alert")).toHaveText("De prijs is net veranderd. Kijk nog eens.");
  await dlg.getByRole("button", { name: "Groter maken" }).click(); await vensterDicht(page);
  expect(gevraagd).toEqual([["naam", { naam: "Mijn server" }], ["herstart", {}], ...[0, 1].map(() => ["groter", { size: "cx53", schijf: 320, bedrag: 23.1 }])]);
  await root.getByRole("button", { name: "Kleiner maken" }).click(); await expect(dlg).toContainText("30% vrij"); await expect(dlg).toContainText("Deze maat blijft daarna voor deze server staan");
  await dlg.getByRole("button", { name: "Annuleren" }).click(); await vensterDicht(page);
  await root.getByRole("button", { name: "Deze server" }).click(); await expect(dlg).toContainText("Met rust laten"); await dlg.getByText("Eerst vragen").click(); await dlg.getByRole("button", { name: "Opslaan" }).click(); await vensterDicht(page);
  expect(gevraagd.at(-1)).toEqual(["maat", { stand: "vraag" }]);
  expect(errors).toEqual([]);
});

test("iets weghalen dat niets meer gebruikt: alleen met je wachtwoord, en anders staat er waarom het niet kan", async ({ page }) => {
  const gevraagd: unknown[] = [], { root } = await open(page, "instellingen/onderdelen/bbbbbbbbbbb1"), dlg = page.locator("#onderdeelDlg");
  await page.route("**/api/security/onderdelen/bbbbbbbbbbb1/weg", (r) => { gevraagd.push(r.request().postDataJSON()); return gevraagd.length === 1 ? r.fulfill({ status: 400, json: { error: "Je wachtwoord klopt niet." } }) : r.fulfill({ json: { naam: "voorbeeld oude schijf" } }); });
  await expect(root.locator(".note")).toContainText("niets gebruikt het meer"); await shot(page, "rest"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  await root.getByRole("button", { name: "Weghalen" }).click(); await expect(dlg).toContainText("Alles wat op deze schijf staat is dan voorgoed weg."); await expect(dlg).toContainText("Wat het kost, vertelt UpCloud niet."); await shot(page, "weg");
  await dlg.getByRole("button", { name: "Voorgoed weghalen" }).click(); expect(gevraagd).toEqual([]); // zonder wachtwoord gaat er niets weg
  await dlg.locator("[name=wachtwoord]").fill("fout"); await dlg.getByRole("button", { name: "Voorgoed weghalen" }).click(); await expect(dlg.getByRole("alert")).toHaveText("Je wachtwoord klopt niet.");
  await dlg.locator("[name=wachtwoord]").fill("goed"); await dlg.getByRole("button", { name: "Voorgoed weghalen" }).click(); await vensterDicht(page); await expect(page.getByText("voorbeeld oude schijf is weggehaald.")).toBeVisible();
  expect(gevraagd.at(-1)).toEqual({ password: "goed", code: "" });
  await page.route("**/api/cluster/onderdelen/bbbbbbbbbbb2", (r) => r.fulfill({ json: { ...onderdeel("bbbbbbbbbbb2"), kan: { naam: { eigen: null }, herstart: null, groter: false, weg: { niet: "Dit is bij Hetzner Cloud beschermd tegen weghalen." } } } }));
  await page.evaluate(() => { location.hash = "instellingen/onderdelen/bbbbbbbbbbb2"; }); await expect(root.locator("h2")).toHaveText("5.75.1.1"); await root.getByRole("button", { name: "Weghalen" }).click();
  await expect(dlg).toContainText("beschermd tegen weghalen"); await expect(dlg.locator("form")).toHaveCount(0); await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page);
});
