import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { volgLaden } from "../helpers/kaders.js";
import { kiesWeergave as kies, naar, openOp as open, past } from "./toestel.js";
// Vandaag, Gezin en de uren van Werk: op een breed scherm staat alles naast elkaar, of onder elkaar als je dat liever hebt. Meldingen: een kopje per dag.
let auth: Record<string, string>, errors: string[];
test.use({ timezoneId: "Europe/Amsterdam" });
test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden);
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); await page.setViewportSize({ width: 1366, height: 800 });
});
test.afterEach(() => expect(errors).toEqual([]));
const vak = async (page: Page, s: string, n = 0) => (await page.locator(s).nth(n).boundingBox())!;

test("Vandaag: blokken naast elkaar op de computer, onder elkaar op de telefoon of als je dat kiest", async ({ page, request }) => {
  const nu = Date.now();
  for (let i = 0; i < 3; i++) expect((await request.post("/api/taken", { headers: auth, data: { titel: `Taak ${i}`, datum: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }) } })).ok()).toBe(true);
  await request.post("/api/events", { headers: auth, data: { title: "Tandarts", start: nu + 6e5, end: nu + 36e5 } });
  await open(page, "vandaag"); await expect(page.locator("#dagTaken")).toContainText("Taak 0"); const blok = (n: string) => vak(page, `#tab-vandaag [data-blok=${n}]`);
  expect((await blok("taken")).x).toBeGreaterThan((await blok("agenda")).x + 300); expect(Math.abs((await blok("taken")).y - (await blok("agenda")).y)).toBeLessThan(2); await past(page, "naast elkaar");
  // Wat onder een blok staat, begint pas waar dat blok ophoudt.
  await expect.poll(async () => { const b = await page.locator("#tab-vandaag [data-blok]:visible").evaluateAll((e) => e.map((x) => x.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom])); return b.some((p, i) => b.some((q, j) => i < j && p[0]! < q[2]! - 1 && q[0]! < p[2]! - 1 && p[1]! < q[3]! - 1 && q[1]! < p[3]! - 1)); }).toBe(false);
  await kies(page, "#dagWeergave", "Onder elkaar"); await expect.poll(async () => (await blok("taken")).y > (await blok("agenda")).y + 20).toBe(true); expect((await blok("taken")).x).toBe((await blok("agenda")).x);
  await page.reload(); await expect(page.locator("#tab-vandaag")).toHaveAttribute("data-aanzicht", "onder"); await kies(page, "#dagWeergave", "Naast elkaar");
  await page.setViewportSize({ width: 360, height: 740 }); await expect(page.locator("#dagWeergave")).toBeHidden(); expect((await blok("taken")).x).toBe((await blok("agenda")).x); await past(page, "telefoon");
});

test("Meldingen: een kopje per dag", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (let i = 0; i < 2; i++) await request.post("/__test/melding", { data: { soort: "cloud.opslag", titel: `De ruimte is bijna vol ${i}`, tekst: "Je gebruikt 92 procent van je ruimte.", link: "instellingen/opslag" } });
  await open(page, "meldingen"); await expect(page.locator("#meldingList .lijst-kop")).toHaveText(["Vandaag"]); await past(page, "Meldingen");
  await page.locator("#meldingGelezen").click(); await expect(page.locator("#meldingGelezen")).toBeHidden(); // het kopje ernaast zit niet over de knop heen
});

test("Gezin: zeven dagen naast elkaar, ook bij Eten", async ({ page, request }) => {
  await request.put("/api/gebruik", { headers: auth, data: { soort: "gezin" } }); await request.post("/__test/gezin");
  await page.goto("/"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await naar(page, "thuis"); const dagen = page.locator("#thuisVak .thuis-week > li"); await expect(dagen).toHaveCount(7);
  const rijen = async () => new Set(await dagen.evaluateAll((e) => e.map((x) => Math.round(x.getBoundingClientRect().top)))).size;
  await expect.poll(rijen).toBe(1); await past(page, "week naast elkaar");
  await naar(page, "thuis/eten"); await expect(page.locator(".thuis-maal")).toHaveCount(7); await expect.poll(rijen).toBe(1); await past(page, "eten naast elkaar");
  await kies(page, "#thuisWeergave", "Onder elkaar"); await expect.poll(rijen).toBe(7); await naar(page, "thuis/klusjes"); await expect(page.locator("#thuisWeergave")).toBeHidden();
  await naar(page, "thuis"); await expect(dagen).toHaveCount(7); await expect.poll(rijen).toBe(7); await past(page, "week onder elkaar");
});

test("Werk: de uren van de week in zeven kolommen, of alleen de dagen met uren", async ({ page, request }) => {
  await request.put("/api/gebruik", { headers: auth, data: { soort: "bedrijf" } }); const dag = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
  for (const [minuten, tekst] of [[90, "Ontwerp website met een heel lange omschrijving erbij"], [30, "Bellen"]] as const) expect((await request.post("/api/uren", { headers: auth, data: { dag, minuten, tekst } })).ok()).toBe(true);
  await open(page, "werk/uren"); const dagen = page.locator(".werk-uren > li:visible"); await expect(dagen).toHaveCount(7); await expect(page.locator(".werk-uren .taak-kop")).toHaveText("Vandaag2:00");
  expect(new Set(await dagen.evaluateAll((e) => e.map((x) => Math.round(x.getBoundingClientRect().top)))).size).toBe(1); await past(page, "uren naast elkaar");
  await kies(page, "#werkWeergave", "Onder elkaar"); await expect(dagen).toHaveCount(1); await kies(page, "#werkWeergave", "Naast elkaar"); await expect(dagen).toHaveCount(7);
  await page.setViewportSize({ width: 360, height: 740 }); await expect(dagen).toHaveCount(1); await past(page, "uren op de telefoon"); await page.locator("[data-uur]").first().click(); await expect(page.locator("#werkDlg")).toBeVisible();
});
