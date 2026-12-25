import { test, expect, type Page } from "@playwright/test";

const fouten: string[] = [];
test.beforeEach(async ({ page, request }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(async () => { await fetch("/api/uitbreidingen/uitschrijven", { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) }); });
  await page.reload(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => expect(fouten).toEqual([]));

const foto = (page: Page, naam: string) => (process.env.SCHERM ? page.screenshot({ path: `${process.env.SCHERM}/${naam}.png`, animations: "disabled" }) : null);
const naar = async (page: Page, sub = "") => { await page.evaluate((h) => { location.hash = `deel/uitschrijven${h}`; }, sub); const deel = page.locator('[data-deel="uitschrijven"].deel'); await expect(deel.locator("h2")).toBeVisible(); return deel; };
/** Een halve seconde toon in stereo, 44.100 metingen per seconde. */
function wav() {
  const hz = 44_100, n = hz / 2, b = Buffer.alloc(44 + n * 4); b.write("RIFF"); b.writeUInt32LE(36 + n * 4, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(hz, 24); b.writeUInt32LE(hz * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const v = Math.round(Math.sin(i / 10) * 12_000); b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4); }
  return b;
}

test("zonder spraakmodel: uitleg en een knop voor de eigenaar", async ({ page }) => {
  const deel = await naar(page); await expect(deel).toContainText("haalt eerst één keer een spraakmodel op"); await expect(deel.getByRole("button", { name: "Spraakmodel ophalen" })).toBeVisible(); await foto(page, "us-uit");
  await deel.getByRole("button", { name: "Instellingen" }).click(); await foto(page, "us-instellingen"); await page.locator("dialog[open] [name=taal]").selectOption("en"); await page.locator("dialog[open]").getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await deel.getByRole("button", { name: "Instellingen" }).click(); await expect(page.locator("dialog[open] [name=taal]")).toHaveValue("en");
});

test("een opname kiezen: hij komt in Bestanden, gaat als kaal geluid naar de cloud en de tekst volgt het afspelen", async ({ page }) => {
  // Het spraakmodel is hier nagebootst; de rest (bewaren, omzetten, sturen) is echt.
  let gestuurd = 0, vraag = "", stand = "sturen"; const zinnen = [[0, "Goedemorgen, met de garage."], [200, "Uw auto is klaar en u kunt hem vanmiddag ophalen."], [400, "Tot straks."]];
  const kort = () => ({ id: "gesprek-01", op: Date.now(), naam: "Garage", bestand: 1, duur: 500, taal: "nl", stand, fout: "", begin: stand === "klaar" ? "Goedemorgen, met de garage." : "", ...(stand === "wacht" ? { deel: 0.4 } : {}) }); let bestand = 0;
  await page.context().route(/\/api\/uitschrijven/, async (route) => {
    const r = route.request(), u = new URL(r.url());
    if (u.pathname.endsWith("/geluid")) { gestuurd += r.postDataBuffer()!.length; vraag = u.search; stand = "wacht"; return route.fulfill({ json: { ok: true } }); }
    if (r.method() === "POST") { bestand = r.postDataJSON().bestand; return route.fulfill({ json: kort() }); }
    if (u.pathname.endsWith("gesprek-01")) return route.fulfill({ json: { ...kort(), opname: `/api/bestanden/${bestand}/inhoud/Garage.wav`, zinnen: stand === "klaar" ? zinnen : [] } });
    return route.fulfill({ json: { stand: "klaar", eigenaar: true, kan: true, taal: "nl", model: "midden", aanrader: "midden", modellen: [], items: bestand ? [kort()] : [] } });
  });
  const deel = await naar(page); await expect(deel).toContainText("in de map Opnames"); await deel.getByRole("button", { name: "Opname kiezen" }).click();
  await page.locator("dialog[open] input[type=file]").setInputFiles({ name: "Garage.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(deel).toContainText("Uitschrijven, 40%"); expect(gestuurd).toBe(16_000); expect(vraag).toBe("?vanaf=0&klaar=1"); await foto(page, "us-bezig");
  const map = await page.evaluate(async () => { const m = (await (await fetch("/api/bestanden")).json()).items.find((x: any) => x.naam === "Opnames"); return (await (await fetch(`/api/bestanden?map=${m.id}`)).json()).items.map((x: any) => x.naam); }); expect(map).toEqual(["Garage.wav"]);
  stand = "klaar"; await deel.locator(".file-row").click(); await expect(deel.locator(".us-tekst li")).toHaveCount(3); await foto(page, "us-tekst");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await deel.locator(".us-tekst button").nth(1).click(); await expect(deel.locator(".us-tekst li[aria-current]")).toContainText(/Uw auto|Tot straks/);
  await deel.getByRole("button", { name: "Meer" }).click(); await foto(page, "us-meer"); await page.locator("dialog[open]").getByRole("button", { name: "Naar Notities" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect(await page.evaluate(async () => JSON.stringify(await (await fetch("/api/notities")).json()))).toContain("Uw auto is klaar");
});
