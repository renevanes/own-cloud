import { test, expect, type Page } from "@playwright/test";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block" });

const plek = (soort: string, stad: string | null, land: string | null, cloud: string | null, naam: string, kaart?: string, werkt = true) => ({ soort, stad, land, cloud, naam, kaart, werkt });
const STAND = {
  cluster: true, blijft: "kan", kwijt: "sterk", getest: Date.UTC(2026, 11, 20, 12), terugDagen: 30, vanzelf: true, wissel: { nu: "Frankfurt", anders: "Amsterdam" }, adres: "wolk.voorbeeld", adresBij: 1, eigenaar: true,
  plekken: [plek("hoofd", "Frankfurt", "DE", "upcloud", "UpCloud", "upcloud/de-fra1"), plek("reserve", "Amsterdam", "NL", "scaleway", "Scaleway", "scaleway/nl-ams-1"), plek("getuige", "Neurenberg", "DE", "hetzner", "Hetzner", "hetzner/nbg1"),
    plek("kopie", "Amsterdam", "NL", "scaleway", "Scaleway", "scaleway/nl-ams"), plek("kopie", "Parijs", "FR", "scaleway", "Scaleway", "scaleway/fr-par")],
  gevolgen: { stad: [{ waar: "Frankfurt", uitslag: "door" }], land: [{ waar: "DE", uitslag: "stil" }, { waar: "NL", uitslag: "door" }], cloud: [{ waar: "upcloud", uitslag: "door" }] },
};
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const hoogte = (page: Page) => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);
async function open(page: Page, waar: string) {
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto(`/#instellingen/${waar}`); return page.locator(`.settings-sec[data-sec="${waar}"]`);
}

test("waar je gegevens staan: kort, en eerlijk over wat niet sterk is", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await page.route("**/api/zekerheid", (r) => r.fulfill({ json: STAND }));
  const root = await open(page, "zekerheid");
  await expect(root.locator(".zk-groot")).toHaveText("3 plekken3 landen2 cloudbedrijven");
  await expect(root).toContainText("Frankfurt doet nu het werk in plaats van Amsterdam"); await expect(root.locator("svg.eu-map .eu-node")).toHaveCount(5);
  expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "zekerheid");
  await root.locator("summary", { hasText: "Blijft het werken?" }).click();
  await expect(root.locator("li", { hasText: "Als een land wegvalt" })).toContainText("Duitsland: Je gegevens staan er nog"); await shot(page, "zekerheid-werken");
  await root.locator("summary", { hasText: "Raak ik niets kwijt?" }).click(); await shot(page, "zekerheid-kwijt");
  await root.locator("summary", { hasText: "Van wie hangt het af?" }).click(); await root.locator("[data-soev=scaleway]").click(); await expect(page.locator("dialog[open]")).toContainText("Scaleway"); await page.keyboard.press("Escape"); await shot(page, "zekerheid-wie");
  await root.locator("summary", { hasText: "Wat delen de plekken nog?" }).click(); await expect(root).toContainText("Eén herstelsleutel"); await expect(root).toContainText("Eén adres: wolk.voorbeeld"); await shot(page, "zekerheid-delen");
  await root.locator("summary", { hasText: /^De plekken/ }).click(); await shot(page, "zekerheid-plekken");
  await root.locator("summary", { hasText: "Raak ik niets kwijt?" }).click(); await root.getByRole("link", { name: "Een kopie thuis instellen" }).click(); await expect(page).toHaveURL(/#instellingen\/thuiskopie$/);
  expect(errors).toEqual([]);
});

test("zonder tweede plek staat dat er gewoon", async ({ page, request }) => {
  await request.post("/__test/reset");
  const root = await open(page, "zekerheid");
  await expect(root).toContainText("Alles staat op één server"); await expect(root.locator(".zk-groot")).toHaveCount(0);
});

test("kopie thuis: wachtwoord maken, stappen per merk en weer stoppen", async ({ page, request }) => {
  let aan = false; await request.post("/__test/reset");
  await page.route("**/api/thuiskopie", (r) => r.fulfill({ json: { kan: true, aan, verlopen: false, sinds: null, gezien: null, heel: null } }));
  await page.route("**/api/security/thuiskopie", async (r) => {
    if (r.request().method() === "DELETE") { aan = false; return r.fulfill({ json: { ok: true } }); }
    if (r.request().postDataJSON().password !== "goed") return r.fulfill({ status: 403, json: { error: "Dat wachtwoord klopt niet" } });
    aan = true; return r.fulfill({ json: { gebruiker: "ik@wolk.voorbeeld", wachtwoord: "abcd-efgh" } });
  });
  const root = await open(page, "thuiskopie");
  await expect(root).toContainText("Je NAS haalt elke nacht zelf een kopie"); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "thuiskopie");
  if (!(await root.locator("input[name=password]").isVisible())) await root.locator("summary", { hasText: "Instellen" }).click();
  await root.locator("input[name=password]").fill("fout"); await root.getByRole("button", { name: "Wachtwoord voor je NAS maken" }).click(); await expect(root.locator(".error")).toHaveText("Dat wachtwoord klopt niet");
  await root.locator("input[name=password]").fill("goed"); await root.getByRole("button", { name: "Wachtwoord voor je NAS maken" }).click();
  const dlg = page.locator("dialog[open]"); await expect(dlg).toContainText("Cloud Sync"); await expect(dlg.locator("input").first()).toHaveValue(/\/dav\/thuis\/$/); await shot(page, "thuiskopie-stappen");
  await dlg.getByRole("button", { name: "QNAP" }).click(); await expect(dlg).toContainText("niet Spiegelen"); await expect(dlg.locator("input").last()).toHaveValue("abcd-efgh");
  await dlg.getByRole("button", { name: "Klaar" }).click(); await expect(root).toContainText("Je NAS is hier nog niet geweest"); await shot(page, "thuiskopie-aan");
  page.on("dialog", (d) => d.accept()); await root.locator("summary", { hasText: "Stoppen" }).click(); await root.getByRole("button", { name: "Stoppen met de kopie thuis" }).click();
  await expect(root).not.toContainText("Je NAS is hier nog niet geweest");
});
