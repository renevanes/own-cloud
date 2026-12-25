import { test, expect, type Page } from "@playwright/test";

const fouten: string[] = [], DELEN = ["pakketten", "signalen", "mijn-auto", "mijn-routes", "klembord", "toiletten", "muziek", "veilig-openen"];
const TOILET = { lat: 52.1, lon: 5.1, soort: "toilet", uren: "Mo-Fr 08:00-18:00; PH off", meter: 120, toilet: true, gratis: true };
test.use({ geolocation: { latitude: 52.1, longitude: 5.1 }, permissions: ["geolocation"] });
test.beforeEach(async ({ page, request }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && /Content Security|Permissions policy/i.test(m.text())) fouten.push(m.text()); });
  await request.post("/__test/reset");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(async (delen) => {
    for (const d of delen) { const r = await fetch(`/api/uitbreidingen/${d}`, { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) }); if (!r.ok) throw new Error(`${d}: ${r.status}`); }
  }, DELEN);
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => expect(fouten).toEqual([]));

const naar = async (page: Page, id: string) => { await page.evaluate((h) => { location.hash = `deel/${h}`; }, id); const deel = page.locator(`[data-deel="${id}"].deel`); await expect(deel.locator("h2")).toBeVisible(); return deel; };
const foto = (page: Page, naam: string) => (process.env.SCHERM ? page.screenshot({ path: `${process.env.SCHERM}/${naam}.png`, animations: "disabled" }) : null);
const venster = (page: Page) => page.locator("dialog[open]");

test("alle persoonlijke onderdelen openen zonder fout en passen op een telefoon", async ({ page }) => {
  for (const d of DELEN) {
    await naar(page, d); await foto(page, `leeg-${d}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), d).toBe(true);
  }
});

test("mijn auto: parkeren op je plek, tijd kiezen en weer wegrijden", async ({ page }) => {
  const deel = await naar(page, "mijn-auto"), kaart = deel.locator(".ps-kaart");
  await deel.getByRole("button", { name: "Hier staat mijn auto" }).click();
  await venster(page).locator("[name=notitie]").fill("P2, rij 14"); await venster(page).getByRole("button", { name: "Nog 1 uur" }).click(); await foto(page, "auto-venster");
  await venster(page).getByRole("button", { name: "Opslaan" }).click(); await expect(venster(page)).toHaveCount(0);
  await expect(kaart).toContainText("P2, rij 14"); await expect(kaart).toContainText("Betaald tot"); await expect(kaart.locator("a")).toHaveAttribute("href", /52\.1.*5\.1/); await foto(page, "auto");
  await deel.getByRole("button", { name: "Ik ben weggereden" }).click(); await expect(deel.getByRole("button", { name: "Hier staat mijn auto" })).toBeVisible(); await expect(deel.locator(".file-list li")).toHaveCount(1);
});

test("mijn routes: een GPX-bestand toevoegen, hernoemen, en zelf opnemen", async ({ page, context }) => {
  const deel = await naar(page, "mijn-routes");
  const punten = Array.from({ length: 60 }, (_, i) => `<trkpt lat="${52 + i * 0.0003 + Math.sin(i / 5) * 0.001}" lon="${5 + i * 0.0004}"><ele>${10 + i}</ele><time>${new Date(Date.UTC(2026, 4, 1, 10, 0, i * 20)).toISOString()}</time></trkpt>`).join("");
  await deel.locator("input[type=file]").setInputFiles({ name: "rondje.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(`<?xml version="1.0"?><gpx version="1.1"><trk><name>Rondje bos</name><trkseg>${punten}</trkseg></trk></gpx>`) });
  await expect(deel.locator(".file-list li")).toHaveCount(1); await expect(deel).toContainText("Rondje bos");
  await deel.locator(".file-row").click(); await expect(venster(page).locator("svg.ps-lijn path")).toHaveAttribute("d", /^M/); await foto(page, "route");
  await venster(page).locator("[name=naam]").fill("Rondje heide"); await venster(page).getByRole("button", { name: "Opslaan" }).click(); await expect(deel).toContainText("Rondje heide");
  await deel.getByRole("button", { name: "Route opnemen" }).click(); await expect(deel).toContainText("Laat dit scherm open");
  for (let i = 1; i <= 10; i++) { await context.setGeolocation({ latitude: 52.1 + i * 0.0001, longitude: 5.1, accuracy: 5 }); await page.waitForTimeout(300); }
  await foto(page, "opname"); await deel.getByRole("button", { name: "Stoppen en bewaren" }).click();
  await expect(venster(page)).toBeVisible(); await venster(page).getByRole("button", { name: "Annuleren" }).click(); await expect(deel.locator(".file-list li")).toHaveCount(2);
});

test("klembord delen: klaarzetten, terugzien en weghalen", async ({ page }) => {
  const deel = await naar(page, "klembord");
  await deel.locator("textarea").fill("https://voorbeeld.nl/een"); await deel.getByRole("button", { name: "Klaarzetten" }).click();
  await expect(deel.locator(".file-list li")).toContainText("voorbeeld.nl/een"); await expect(deel.locator("textarea")).toHaveValue(""); await foto(page, "klembord");
  await deel.locator(".file-row").click(); await expect(venster(page).getByRole("link", { name: "Link openen" })).toHaveAttribute("href", "https://voorbeeld.nl/een");
  await venster(page).getByRole("button", { name: "Verwijderen" }).click(); await expect(deel).toContainText("Er staat niets klaar");
});

test("toiletten: zoeken op je plek, met filters en openingstijden", async ({ page }) => {
  const gevraagd: any[] = [];
  await page.context().route("**/api/toiletten", (r) => { gevraagd.push(r.request().postDataJSON()); return r.fulfill({ json: { datum: "2026-12-20", items: [{ id: "n1", naam: "Stationsplein", ...TOILET }, { id: "n2", naam: "", ...TOILET, soort: "tank", uren: "", gratis: false, klanten: true, meter: 2400 }] } }); });
  const deel = await naar(page, "toiletten"); await deel.getByRole("button", { name: "Zoek in de buurt" }).click();
  await expect(deel.locator(".file-list li")).toHaveCount(2); await expect(deel).toContainText("2,4 km"); await expect(deel).toContainText("OpenStreetMap-bijdragers"); await foto(page, "toiletten");
  await deel.getByRole("button", { name: "Met douche" }).click(); await expect.poll(() => gevraagd.at(-1)?.filters).toEqual(["douche"]);
  await deel.locator(".file-row").first().click(); await expect(venster(page)).toContainText("ma-vr 08:00-18:00; feestdagen dicht"); await foto(page, "toilet");
});

test("veilig openen: een valse link valt op, een gewone niet", async ({ page }) => {
  const deel = await naar(page, "veilig-openen");
  await deel.locator("textarea").fill("Uw pas verloopt: https://rabobank.nl.inloggen-pas.top/a en zie https://www.nos.nl/"); await deel.getByRole("button", { name: "Nakijken" }).click();
  await expect(deel.locator(".ps-oordeel")).toHaveCount(2); await expect(deel.locator(".ps-oordeel.hoog")).toContainText("Rabobank"); await foto(page, "veilig");
  await deel.getByRole("button", { name: "Toch openen" }).click(); await expect(venster(page)).toContainText("ziet eruit als oplichting");
});

test("pakketten en signalen: terugzien en toevoegen", async ({ page }) => {
  const morgen = Date.now() + 864e5, stand = { fase: "onderweg", tekst: "", van: morgen, tot: morgen + 72e5, bezorgd: 0, gebeurtenissen: [{ t: Date.now(), tekst: "Gesorteerd", plek: "Utrecht" }] };
  await page.context().route("**/api/pakketten", (r) => r.fulfill({ json: { items: [{ id: "a", naam: "Schoenen", code: "JVGL0123456789", vervoerder: "dhl", postcode: "", klaar: false, wacht: false, fout: "", adres: "https://www.dhl.nl/", stand }], instellingen: { mail: true, postcode: "", bewaar: 7 }, vervoerders: { dhl: "DHL", postnl: "PostNL" } } }));
  let deel = await naar(page, "pakketten"); await expect(deel.locator(".file-list li")).toContainText("Onderweg"); await foto(page, "pakketten");
  await deel.locator(".file-row").click(); await expect(venster(page)).toContainText("Gesorteerd"); await foto(page, "pakket"); await venster(page).getByRole("button", { name: "Sluiten" }).click();
  await deel.getByRole("button", { name: "Pakket toevoegen" }).click(); await foto(page, "pakket-nieuw"); await venster(page).getByRole("button", { name: "Annuleren" }).click();
  const bron = { id: "b", adres: "https://club.nl/nieuws", naam: "De club", woorden: ["training"], elke: 6, melden: true, alleen: "", aan: true, fout: "" };
  await page.context().route("**/api/signalen", (r) => r.fulfill({ json: { bronnen: [bron], berichten: [{ id: "x", gevonden: Date.now(), bron: "b", bronNaam: "De club", titel: "Training gaat niet door", tekst: "Het veld is te nat.", adres: "https://club.nl/1", dag: "2026-12-30", tijd: "19:30", open: true }] } }));
  deel = await naar(page, "signalen"); await expect(deel).toContainText("Training gaat niet door"); await foto(page, "signalen");
  await deel.getByRole("button", { name: "Websites" }).click(); await deel.locator(".file-row").click(); await expect(venster(page).locator("[name=woorden]")).toHaveValue("training"); await foto(page, "signaalbron");
});

test("muziek: luisteren met een nagebootste microfoon stuurt tien seconden wav", async ({ page }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), o = c.createOscillator(), d = c.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; }; });
  let audio = ""; const nummer = { artiest: "Doe Maar", titel: "Smoorverliefd", album: "Virus", jaar: "1982", link: "" };
  await page.context().route("**/api/muziek", (r) => r.fulfill({ json: { sleutel: true, items: audio ? [{ id: "m", gehoord: Date.now(), ...nummer }] : [] } }));
  await page.context().route("**/api/muziek/herken", (r) => { audio = r.request().postDataJSON().audio; return r.fulfill({ json: { gevonden: true, id: "m", ...nummer } }); });
  await page.reload(); const deel = await naar(page, "muziek"); await deel.getByRole("button", { name: "Welk nummer is dit?" }).click(); await expect(deel).toContainText("Ik luister mee"); await foto(page, "muziek-luistert");
  await expect(venster(page)).toContainText("Smoorverliefd", { timeout: 20_000 }); await foto(page, "muziek");
  const b = Buffer.from(audio, "base64"); expect(b.subarray(0, 4).toString()).toBe("RIFF"); expect((b.length - 44) / b.readUInt32LE(28)).toBeGreaterThan(8);
});
