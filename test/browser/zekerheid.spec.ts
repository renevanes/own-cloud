import { test, expect, type Page } from "@playwright/test";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block" });

const plek = (soort: string, stad: string | null, land: string | null, cloud: string | null, naam: string, kaart?: string, werkt = true) => ({ soort, stad, land, cloud, naam, kaart, werkt });
const STAND = {
  cluster: true, blijft: "kan", kwijt: "sterk", getest: Date.UTC(2026, 11, 20, 12), terugDagen: 30, vanzelf: true, wissel: { nu: "Frankfurt", anders: "Amsterdam" }, adres: "wolk.voorbeeld", adresBij: 1, eigenaar: true,
  plekken: [plek("hoofd", "Frankfurt", "DE", "upcloud", "UpCloud", "upcloud/de-fra1"), plek("reserve", "Amsterdam", "NL", "scaleway", "Scaleway", "scaleway/nl-ams-1"), plek("getuige", "Neurenberg", "DE", "hetzner", "Hetzner", "hetzner/nbg1"),
    plek("kopie", "Amsterdam", "NL", "scaleway", "Scaleway", "scaleway/nl-ams"), plek("kopie", "Parijs", "FR", "scaleway", "Scaleway", "scaleway/fr-par")],
  programma: { in: 2, van: 3, versie: "1.330", at: Date.UTC(2026, 11, 28, 12), code: true },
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
  const root = await open(page, "zekerheid"); await root.getByRole("tab", { name: "Lijst" }).click();
  await expect(root.locator(".zk-samen")).toHaveText("Al je gegevens staan op 3 plekken, in 3 landen, bij 2 cloudbedrijven.");
  await expect(root).toContainText("Frankfurt doet nu het werk in plaats van Amsterdam"); await expect(root.locator(".zk-stand")).toBeHidden(); await expect(root.locator("#zk-lijst canvas")).toHaveCount(0); // de kaart staat op zijn eigen tabblad
  await expect(root.locator("#zk-lijst .ct-badge").first()).toBeVisible();
  expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "zekerheid");
  await root.locator("summary", { hasText: "Blijft het werken?" }).click();
  await expect(root.locator("li", { hasText: "Als een land wegvalt" })).toContainText("Duitsland: Je gegevens staan er nog"); await shot(page, "zekerheid-werken");
  await root.locator("summary", { hasText: "Raak ik niets kwijt?" }).click(); await shot(page, "zekerheid-kwijt");
  await root.locator("summary", { hasText: "Van wie hangt het af?" }).click(); await root.locator("[data-soev=scaleway]").click(); await expect(page.locator("dialog[open]")).toContainText("Scaleway"); await page.keyboard.press("Escape"); await shot(page, "zekerheid-wie");
  await root.locator("summary", { hasText: "Wat delen de plekken nog?" }).click(); await expect(root).toContainText("Eén herstelsleutel"); await expect(root).toContainText("Eén adres: wolk.voorbeeld"); await shot(page, "zekerheid-delen");
  await root.locator("summary", { hasText: /^Servers en back-ups/ }).click(); await shot(page, "zekerheid-plekken");
  await root.locator("summary", { hasText: "Kan ik weg als ik wil?" }).click(); await expect(root.locator("li", { hasText: "Ook als GitHub weg is" })).toContainText("Het programma staat in 2 van je 3 opslagplaatsen. Een nieuwe server kan daarmee beginnen. De code staat er ook bij. Nu versie 1.330 van 28 december."); await shot(page, "zekerheid-weg");
  await root.locator("summary", { hasText: "Raak ik niets kwijt?" }).click(); await root.getByRole("link", { name: "Een kopie op je telefoon of thuis" }).click(); await expect(page).toHaveURL(/#instellingen\/thuiskopie$/);
  expect(errors).toEqual([]);
});

const AMS = plek("hoofd", "Amsterdam", "NL", "scaleway", "Scaleway", "scaleway/nl-ams-1"), FRA = plek("reserve", "Frankfurt", "DE", "upcloud", "UpCloud", "upcloud/de-fra1"), HEL = plek("getuige", "Helsinki", "FI", "hetzner", "Hetzner", "hetzner/hel1");
const KOPIE = [plek("kopie", "Amsterdam", "NL", "scaleway", "Scaleway", "scaleway/nl-ams"), plek("kopie", "Parijs", "FR", "scaleway", "Scaleway", "scaleway/fr-par"), plek("kopie", null, "FI", "upcloud", "UpCloud", "upcloud/onbekend")], THUIS = plek("thuis", null, null, null, "thuis");
const met = (...plekken: object[]) => ({ ...STAND, wissel: null, plekken });

test("tekening: opent vooraan, laat zien wie wat doet, en een tik geeft uitleg", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await page.route("**/api/zekerheid", (r) => r.fulfill({ json: met(AMS, FRA, HEL, ...KOPIE) }));
  const root = await open(page, "zekerheid"), teken = root.locator("#zk-tekening svg");
  for (const naam of ["Hoofdserver, Amsterdam, Scaleway", "Reserve, Frankfurt, UpCloud", "Scheidsrechter, Helsinki, Hetzner", "Back-up, Parijs, Scaleway", "Back-up, Finland, UpCloud"]) await expect(teken.getByRole("button", { name: naam })).toBeVisible();
  await expect(root.locator(".zk-stand")).toContainText("Al je gegevens op 2 servers en in 3 back-ups.");
  expect(await hoogte(page), "past zonder scrollen").toBeLessThanOrEqual(1); await shot(page, "tekening");
  await teken.getByRole("button", { name: /^Reserve/ }).click(); const dlg = page.locator("dialog[open]");
  await expect(dlg).toContainText("Valt de hoofdserver uit, dan neemt hij het over."); await expect(dlg).toContainText("UpCloud is een bedrijf uit Finland."); await shot(page, "tekening-tik"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  // De derde back-up staat achter het knopje met +1.
  await teken.getByRole("button", { name: "Nog één back-up" }).focus(); await page.keyboard.press("Enter"); await expect(dlg).toContainText("Amsterdam · Scaleway"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await root.getByRole("tab", { name: "Tekening" }).focus(); await page.keyboard.press("ArrowRight");
  const kaart = root.locator("#zk-kaart .ck-laag"); await expect(kaart.locator(".ct-ding")).toHaveCount(4); await expect(kaart.locator(".ct-pil")).toHaveCount(5); await expect(kaart.getByRole("button", { name: /^Amsterdam/ })).toHaveAccessibleName("Amsterdam, Hoofdserver · Scaleway, Back-up · Scaleway");
  await expect(root).toContainText("Niet op de kaart: Finland · UpCloud."); expect(await hoogte(page)).toBeLessThanOrEqual(1.05); await shot(page, "tekening-kaart");
  // De labels liggen niet over elkaar.
  const vak = await kaart.locator(".ct-label").evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).map((b) => [b.left, b.top, b.right, b.bottom]));
  for (const [i, a] of vak.entries()) for (const b of vak.slice(i + 1)) expect(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]).toBe(false);
  // De keuze blijft, en zoeken brengt je bij de lijst.
  await page.reload(); await expect(root.locator("#zk-kaart")).toBeVisible();
  await page.evaluate(async () => { const m = await import("/features/wijzen.js" as string); await m.wijsAan({ naar: "#instellingen/zekerheid", plek: ["Blijft het werken?"] }); });
  await expect(root.getByRole("tab", { name: "Lijst" })).toHaveAttribute("aria-selected", "true"); await expect(root.locator("details[open] > summary", { hasText: "Blijft het werken?" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("rol als badge: op de kaart, in de lijst en bij een plek, met de uitleg erachter", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.route("**/api/zekerheid", (r) => r.fulfill({ json: met(FRA, HEL, AMS, KOPIE[0], KOPIE[1], plek("kopie", "Frankfurt", "DE", "upcloud", "UpCloud", "upcloud/europe-2")) }));
  const root = await open(page, "zekerheid"), dlg = page.locator("dialog[open]"); await root.getByRole("tab", { name: "Lijst" }).click();
  await expect(root.locator(".zk-samen")).toContainText("op 3 plekken, in 3 landen, bij 2 cloudbedrijven");
  await expect(root.locator("#zk-lijst .ct-badge")).toHaveText(["Hoofdserver", "Reserve", "Scheidsrechter", "Back-up", "Back-up", "Back-up"]); await shot(page, "rol-lijst");
  await root.locator("li", { hasText: "Helsinki" }).getByRole("button").click(); await expect(dlg.locator("h2")).toHaveText("Scheidsrechter"); await expect(dlg).toContainText("Staan mijn gegevens erop?Nee."); await shot(page, "rol-uitleg");
  await dlg.getByRole("button", { name: /Reserve$/ }).click(); await expect(dlg).toHaveCount(1); await expect(dlg.locator("h2")).toHaveText("Reserve"); await page.keyboard.press("Escape"); await expect(dlg).toHaveCount(0);
  // Een badge op de kaart gaat naar de rol, de rest van het label naar de plek.
  await root.getByRole("tab", { name: "Kaart" }).click(); const kaart = root.locator("#zk-kaart .ck-laag"); await shot(page, "rol-kaart");
  await kaart.locator("[data-rol=hoofd]").click(); await expect(dlg.locator("h2")).toHaveText("Hoofdserver"); await page.keyboard.press("Escape");
  await kaart.locator("[data-rol=getuige]").focus(); await page.keyboard.press("Enter"); await expect(dlg.locator("h2")).toHaveText("Scheidsrechter"); await page.keyboard.press("Escape");
  await kaart.locator(".ct-ding", { hasText: "Parijs" }).locator(".ct-stad").click(); await expect(dlg).toContainText("Parijs · Scaleway"); await dlg.getByRole("button", { name: "Meer over deze rol" }).click(); await expect(dlg.locator("h2")).toHaveText("Back-up");
});

test("kaart: zoomen met knoppen en vingers, schermvullend, en hij blijft staan waar je keek", async ({ page, request }) => {
  let json = met(AMS, FRA, HEL, KOPIE[1]); const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await page.clock.install(); await page.route("**/api/zekerheid", (r) => r.fulfill({ json }));
  const root = await open(page, "zekerheid"), vlak = root.locator("#zk-kaart .ck"), dlg = page.locator("#cloudKaart"); await root.getByRole("tab", { name: "Kaart" }).click();
  const stippen = (v = vlak) => v.locator(".ck-stip").evaluateAll((l) => l.map((e) => [Number(e.getAttribute("cx")), Number(e.getAttribute("cy"))])), rust = () => page.clock.runFor(600);
  const ver = async (v = vlak) => { const [a, b] = await stippen(v); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  // Er staat echt land op de kaart, niet alleen zee.
  await expect.poll(async () => { await rust(); return vlak.locator("canvas").evaluate((c: HTMLCanvasElement) => new Set(Array.from({ length: 400 }, (_, i) => c.getContext("2d")!.getImageData(((i % 20) + 0.5) * c.width / 20, (Math.floor(i / 20) + 0.5) * c.height / 20, 1, 1).data.join())).size); }).toBeGreaterThan(1);
  await expect(vlak.locator("[data-stad]:visible")).toHaveCount(4); await expect(vlak.getByRole("button", { name: "Alles in beeld" })).toBeHidden(); const begin = await ver();
  await vlak.getByRole("button", { name: "Inzoomen" }).click(); await rust(); expect(await ver() / begin).toBeCloseTo(2, 1);
  await vlak.getByRole("button", { name: "Alles in beeld" }).click(); await rust(); expect(await ver()).toBeCloseTo(begin, 0);
  const box = (await vlak.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2, cdp = await page.context().newCDPSession(page);
  const knijp = (type: string, r: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: type === "touchEnd" ? [] : [{ x: x - r, y, id: 1 }, { x: x + r, y, id: 2 }] });
  await knijp("touchStart", 30); for (let r = 35; r <= 60; r += 5) await knijp("touchMove", r); await knijp("touchEnd", 0); await rust(); expect(await ver() / begin).toBeGreaterThan(1.5); await expect(page.locator("dialog[open]")).toHaveCount(0);
  // Verandert er iets, dan tekent hij opnieuw op dezelfde plek.
  const voor = await stippen(); json = met({ ...AMS, werkt: false }, FRA, HEL, KOPIE[1]); await page.clock.runFor(35_000); await expect(vlak.locator(".ck-stip.ct-rood")).toHaveCount(1); await rust();
  for (const [i, p] of (await stippen()).entries()) { expect(p[0]).toBeCloseTo(voor[i][0], 0); expect(p[1]).toBeCloseTo(voor[i][1], 0); }
  await vlak.getByRole("button", { name: "Kaart schermvullend" }).click(); await expect(dlg).toBeVisible(); await rust(); await expect(dlg.locator("[data-stad]:visible")).toHaveCount(4); expect((await dlg.locator(".ck").boundingBox())!.height).toBeGreaterThan(650); await shot(page, "kaart-groot");
  await dlg.locator("canvas").focus(); await page.keyboard.press("-"); await rust(); await dlg.locator("[data-rol=getuige]").first().click(); await expect(page.locator("dialog.sv-dlg[open] h2")).toHaveText("Scheidsrechter"); await page.keyboard.press("Escape");
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(dlg).toBeHidden(); expect(errors).toEqual([]);
});

test("tekening: valt er iets uit terwijl je kijkt, dan zie je dat vanzelf", async ({ page, request }) => {
  let json = met(AMS, FRA, HEL, KOPIE[1], THUIS);
  await request.post("/__test/reset"); await page.clock.install(); await page.route("**/api/zekerheid", (r) => r.fulfill({ json }));
  const root = await open(page, "zekerheid"); await expect(root.locator(".ct-stuk")).toHaveCount(0); await expect(root.getByRole("button", { name: "Kopie thuis" })).toBeVisible(); await shot(page, "tekening-thuis");
  json = met({ ...AMS, soort: "reserve", werkt: false }, { ...FRA, soort: "hoofd" }, HEL, KOPIE[1], { ...THUIS, werkt: false });
  await page.clock.runFor(35_000); await expect(root.getByRole("button", { name: "Reserve, Amsterdam, Scaleway, Reageert niet" })).toBeVisible(); await expect(root.getByRole("button", { name: /^Hoofdserver, Frankfurt/ })).toBeVisible();
  await expect(root.locator(".zk-stand")).toHaveText("Amsterdam reageert nu niet. De andere plekken vangen het op."); await shot(page, "tekening-uitval");
});

test("tekening: wat er nog niet is, staat er als leeg vak", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.route("**/api/zekerheid", (r) => r.fulfill({ json: met(AMS, FRA) }));
  const root = await open(page, "zekerheid"); await root.getByRole("button", { name: "Nog geen scheidsrechter" }).click();
  await expect(page.locator("dialog[open]")).toContainText("neemt de reserve het niet vanzelf over"); await page.keyboard.press("Escape"); await shot(page, "tekening-leeg");
  await root.getByRole("button", { name: "Nog geen back-up" }).click(); await page.getByRole("link", { name: "Een extra plek regelen" }).click(); await expect(page).toHaveURL(/#instellingen\/clouds$/);
});

test("zonder tweede plek staat dat er gewoon", async ({ page, request }) => {
  await request.post("/__test/reset");
  const root = await open(page, "zekerheid");
  await expect(root).toContainText("Alles staat op één server"); await expect(root.locator(".zk-samen")).toHaveCount(0);
  await expect(root.getByRole("button", { name: "Nog geen reserve" })).toBeVisible(); await expect(root.getByRole("tab")).toHaveCount(0); await shot(page, "tekening-los");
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
  await expect(root).toContainText("Je NAS of je telefoon haalt zelf een kopie"); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "thuiskopie");
  if (!(await root.locator("input[name=password]").isVisible())) await root.locator("summary", { hasText: "Instellen" }).click();
  await root.locator("input[name=password]").fill("fout"); await root.getByRole("button", { name: "Wachtwoord voor je NAS maken" }).click(); await expect(root.locator(".error")).toHaveText("Dat wachtwoord klopt niet");
  await root.locator("input[name=password]").fill("goed"); await root.getByRole("button", { name: "Wachtwoord voor je NAS maken" }).click();
  const dlg = page.locator("dialog[open]"); await expect(dlg).toContainText("Cloud Sync"); await expect(dlg.locator("input").first()).toHaveValue(/\/dav\/thuis\/$/); await shot(page, "thuiskopie-stappen");
  await dlg.getByRole("button", { name: "QNAP" }).click(); await expect(dlg).toContainText("niet Spiegelen"); await expect(dlg.locator("input").last()).toHaveValue("abcd-efgh");
  await dlg.getByRole("button", { name: "Klaar" }).click(); await expect(root).toContainText("Je NAS is hier nog niet geweest"); await shot(page, "thuiskopie-aan");
  page.on("dialog", (d) => d.accept()); await root.locator("summary", { hasText: "Stoppen" }).click(); await root.getByRole("button", { name: "Stoppen met de kopie thuis" }).click();
  await expect(root).not.toContainText("Je NAS is hier nog niet geweest");

  // Een kopie op een telefoon: hoe het ermee gaat, en weghalen als je de telefoon niet meer hebt.
  let telefoons: object[] = [{ id: "ab".repeat(16), naam: "Pixel 9", sinds: 1, heel: Date.UTC(2026, 11, 28, 12), bytes: 9.8e9, rest: 12 }]; const weg: string[] = [];
  await page.route("**/api/telefoonkopie", (r) => r.fulfill({ json: { kan: true, telefoons } })); await page.route("**/api/telefoonkopie/*", (r) => { weg.push(r.request().url().split("/").at(-1)!); telefoons = []; return r.fulfill({ json: { ok: true } }); });
  await page.reload(); await root.locator("summary", { hasText: "Op je telefoon" }).click(); await expect(root).toContainText("Bijgewerkt tot 28 december, 9,8 GB. Niet alles paste; het nieuwste staat erop."); await shot(page, "thuiskopie-telefoon");
  await root.getByRole("button", { name: "Weghalen: Pixel 9" }).click(); await expect(root).toContainText("Je kiest zelf wat erin gaat en hoeveel ruimte die mag nemen"); expect(weg).toEqual(["ab".repeat(16)]);
});

test("beslist je telefoon mee, dan staat hij in de tekening, ook als hij even weg is", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); let werkt = true; const tel = () => ({ soort: "getuige", telefoon: true, stad: null, land: null, cloud: null, naam: "je telefoon", werkt });
  await page.route("**/api/zekerheid", (r) => r.fulfill({ json: met(AMS, FRA, tel(), ...KOPIE) }));
  const root = await open(page, "zekerheid"), ding = root.locator("#zk-tekening .ct-ding", { hasText: "telefoon" });
  await expect(ding).toBeVisible(); await expect(root.locator(".zk-stand")).toContainText("Alles werkt"); await shot(page, "zekerheid-telefoon");
  await root.locator('#zk-tekening .ct-ding[data-plek="2"]').click(); await expect(page.locator("dialog[open]")).toContainText("kan niemand je gegevens lezen"); await page.locator("dialog[open]").getByRole("link", { name: "Hoe het ermee gaat" }).click(); await expect(page).toHaveURL(/#instellingen\/meebeslissen$/);
  werkt = false; await page.goto("/#instellingen/zekerheid"); await expect(root.locator(".zk-stand")).toContainText("Je telefoon is niet bereikbaar", { timeout: 40_000 }); await expect(root.locator("#zk-tekening")).toContainText("Niet bereikbaar"); await shot(page, "zekerheid-telefoon-weg");
  expect(errors).toEqual([]);
});

test("beslist je opslag mee, dan staat die in de tekening op zijn plek, ook als hij even niet te bereiken is", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); let werkt = true; const stem = () => ({ soort: "getuige", opslag: true, stad: "Gravelines", land: "FR", cloud: "ovh", naam: "OVHcloud", werkt });
  await page.route("**/api/zekerheid", (r) => r.fulfill({ json: met(AMS, FRA, stem(), ...KOPIE) }));
  const root = await open(page, "zekerheid"), ding = root.locator('#zk-tekening .ct-ding[data-plek="2"]'); await expect(ding).toContainText("Je opslag"); await expect(ding).toContainText("Gravelines"); await expect(root.locator(".zk-stand")).toContainText("Alles werkt"); await shot(page, "zekerheid-opslag");
  await ding.click(); await expect(page.locator("dialog[open]")).toContainText("een klein bestand in met wie de leiding heeft"); await page.locator("dialog[open]").getByRole("link", { name: "Hoe het ermee gaat" }).click(); await expect(page).toHaveURL(/#instellingen\/meebeslissen$/);
  werkt = false; await page.goto("/#instellingen/zekerheid"); await expect(root.locator(".zk-stand")).toContainText("De opslag die meebeslist is niet bereikbaar", { timeout: 40_000 }); await expect(root.locator("#zk-tekening")).toContainText("Niet bereikbaar"); await shot(page, "zekerheid-opslag-weg");
  expect(errors).toEqual([]);
});
