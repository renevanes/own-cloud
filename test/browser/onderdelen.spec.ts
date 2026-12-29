/** Alle onderdelen (web/features/onderdelen.js): zoeken en filteren, één onderdeel met alles erover, doortikken en terug. Met een nagebootste cloud. */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { LIJST, lijst, onderdeel } from "./onderdelenstand.js";
import { inTaal, openOp } from "./toestel.js";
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
  stand.l = lijst({ lijst: LIJST.filter((r) => r.id !== "bbbbbbbbbbb1") }); await page.locator("[data-ververs]:visible").first().click(); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(1); expect(stand.nu).toBe(1);
  stand.l = { enabled: false }; await page.reload(); await expect(root).toContainText("Deze cloud draait op één eigen server.");
});

test("van Updates naar een server: het pad erboven wijst de lijst aan, en in het Engels klopt het ook", async ({ page }) => {
  const { root } = await open(page, "instellingen/zekerheid"); await expect(page.locator('section[data-sec="zekerheid"]')).toBeVisible(); await page.evaluate(() => { location.hash = "instellingen/onderdelen/data-1"; }); await expect(root.locator("h2")).toHaveText("Hetzner Falkenstein");
  await page.locator("#menuPad").getByRole("link", { name: "Alle onderdelen" }).click(); await expect(root.locator("[data-lijst] .ond-rij")).toHaveCount(5); await expect(page).toHaveURL(/#instellingen\/onderdelen$/);
  const en = await inTaal(page, "en"); await en.route(/\/api\/cluster\/onderdelen\/[^/?]+/, (r) => r.fulfill({ json: onderdeel("data-1")! })); await en.evaluate(() => { location.hash = "instellingen/onderdelen/data-1"; });
  const r = en.locator('section[data-sec="onderdelen"]'); await expect(r).toContainText("Your cloud thinks the size is cx23, the provider shows cx33."); await expect(r).toContainText("According to Hetzner Cloud"); await expect(r).toContainText("Main server"); await expect(r).toContainText("IP address"); await r.locator("summary", { hasText: "What changed" }).click(); await expect(r.locator(".ond-log")).toContainText("Size: was cx23, now cx33"); await expect(r.locator(".ond-log")).not.toContainText(" om "); await shot(en, "engels");
});
