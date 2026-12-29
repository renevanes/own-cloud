import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { volgLaden } from "../helpers/kaders.js";
import { appInstellingen, kiesWeergave as kies, klaargezet, naar, openOp as open, past } from "./toestel.js";
// Je taken op datum, per lijst, als week en als bord: elke weergave past op een smalle telefoon en je kunt er alles mee wat in de lijst kan.
let auth: Record<string, string>, errors: string[];
test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden);
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]); await page.setViewportSize({ width: 360, height: 740 });
});
test.afterEach(() => expect(errors).toEqual([]));
/** De dag van vandaag op dit toestel, een aantal dagen verderop. */
const over = (page: Page, n: number) => page.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }, n);
const LANG = "Verzekeringsmaatschappij bellen over de aansprakelijkheidsverzekering van de vereniging";
async function vul(page: Page) {
  const post = async (pad: string, data: unknown) => (await (await page.request.post(pad, { headers: auth, data })).json()), huis = (await post("/api/taken/lijsten", { naam: "Huis" })).id;
  for (const [titel, n, lijst] of [["Boete betalen", -3, null], [LANG, 0, huis], ["Taart halen", 1, null], ["Dak nakijken", 40, huis], ["Ooit eens zeilen", null, null]] as const) await post("/api/taken", { titel, lijst, datum: n === null ? null : await over(page, n), notitie: titel === LANG ? "Polisnummer ligt\nin de la" : "" });
}
const koppen = (page: Page) => page.locator("#taskList .taak-kop").allTextContents(), namen = (page: Page) => page.locator("#taskList .file-row b").allTextContents();

test("taken op datum, per lijst en compact, elke lijst met zijn eigen weergave", async ({ page }) => {
  await page.goto("/"); await vul(page); await open(page, "taken"); await expect(page.locator("#taskList li", { hasText: "Taart" })).toBeVisible();
  expect(await koppen(page)).toEqual(["Te laat", "Vandaag", "Morgen", "Later", "Zonder datum"]); await expect(page.locator("#taskList .taak-kop").first()).toHaveClass(/laat/); await past(page, "op datum");
  await kies(page, "#taskWeergave", "Per lijst"); await expect.poll(() => koppen(page)).toEqual(["Mijn taken", "Huis"]); expect((await namen(page)).slice(-2)).toEqual([LANG, "Dak nakijken"]); await past(page, "per lijst");
  // Een lijst onthoudt zijn eigen weergave.
  await page.locator("#taskView").selectOption({ label: "Huis (2)" }); await expect.poll(() => koppen(page)).toEqual(["Vandaag", "Later"]); await kies(page, "#taskWeergave", "Bord"); await expect(page.locator("#taskBord")).toHaveAttribute("data-soort", "stand"); await past(page, "bord");
  await page.locator("#taskView").selectOption("alles"); await expect.poll(() => koppen(page)).toEqual(["Mijn taken", "Huis"]); await page.reload(); await expect.poll(() => koppen(page)).toEqual(["Mijn taken", "Huis"]);
  // Wat je achter het tandwiel kiest geldt meteen.
  await appInstellingen(page); await page.locator("[data-sec=takengedrag] summary", { hasText: "Weergave" }).click(); const scherm = page.locator("[data-sec=takengedrag]"), klaar = scherm.locator("[role=status]");
  await scherm.locator("[name=weergave]").selectOption("datum"); await expect(klaar).toHaveText("Opgeslagen."); await scherm.locator("[name=begin]").selectOption("vandaag"); await expect(klaar).toHaveText("Opgeslagen.");
  await scherm.locator("summary", { hasText: "Wat je van een taak ziet" }).click(); await scherm.locator("[name=regels]").selectOption("compact"); await expect(klaar).toHaveText("Opgeslagen."); await scherm.locator("[name=notitie]").selectOption("ja"); await expect(klaar).toHaveText("Opgeslagen."); await past(page, "Instellingen van Taken");
  await naar(page, "taken"); await expect.poll(() => namen(page)).toEqual(["Boete betalen", LANG]); await expect(page.locator("#taskList")).toHaveAttribute("data-regels", "compact"); await expect(page.locator("#taskList .taak-begin")).toHaveText("Polisnummer ligt in de la"); await past(page, "compact");
});

test("de week: plannen met de pijltjes, afvinken, ongedaan maken en verder kijken", async ({ page }) => {
  await page.goto("/"); await vul(page); await open(page, "taken"); await kies(page, "#taskWeergave", "Week"); const bord = page.locator("#taskBord"), kaart = (n: string) => bord.locator(".bord-kaart", { hasText: n }), tab = (dag: string) => bord.locator(`[data-kolom="${dag}"]`);
  // Op de telefoon één dag tegelijk; wat te laat is staat bij vandaag.
  const vandaag = await over(page, 0), morgen = await over(page, 1); await expect(tab(vandaag)).toHaveAttribute("aria-selected", "true"); await expect(kaart("Boete")).toBeVisible(); await expect(kaart("Verzekering")).toBeVisible(); await past(page, "week");
  await kaart("Boete").getByRole("button", { name: /^Naar Morgen/ }).click(); await expect(page.locator("#melding")).toContainText("Verplaatst naar morgen"); await expect(kaart("Boete")).toHaveCount(0);
  await tab(morgen).click(); await expect(kaart("Boete")).toBeVisible(); await expect(kaart("Taart")).toBeVisible(); await page.locator("#melding button").first().click(); await expect(kaart("Boete")).toHaveCount(0);
  await kaart("Taart").getByRole("checkbox").click(); await expect(page.locator("#melding")).toContainText("Afgevinkt"); await expect(kaart("Taart")).toHaveCount(0);
  // Een nieuwe taak komt op de dag die je ziet.
  await page.locator("#taskForm input").fill("Bloemen water geven"); await page.keyboard.press("Enter"); await expect(kaart("Bloemen")).toBeVisible();
  // Op de computer alle dagen naast elkaar, en slepen kan ook.
  await page.setViewportSize({ width: 1366, height: 800 }); await expect(bord.locator(".bord-kolom")).toHaveCount(8); await kaart("zeilen").dragTo(bord.locator(`[data-in="${morgen}"]`)); await expect(bord.locator(`[data-in="${morgen}"]`)).toContainText("zeilen"); await past(page, "week op de computer");
  await bord.getByRole("button", { name: "Een week verder" }).click(); await expect(kaart("zeilen")).toHaveCount(0); await bord.getByRole("button", { name: "Vandaag", exact: true }).click(); await expect(kaart("zeilen")).toBeVisible();
});

test("wisselen van weergave lukt ook zonder verbinding", async ({ page }) => {
  await page.goto("/"); await vul(page); await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await open(page, "taken"); await klaargezet(page);
  await page.request.post("/__test/storing", { data: { soort: "fout" } });
  try {
    await kies(page, "#taskWeergave", "Per lijst"); await expect.poll(() => koppen(page)).toEqual(["Mijn taken", "Huis"]); await kies(page, "#taskWeergave", "Week"); await expect(page.locator("#taskBord .bord-kaart")).toHaveCount(2);
    await page.locator('#taskBord [data-kolom="geen"]').click(); await expect(page.locator("#taskBord .bord-kaart")).toContainText("zeilen");
  } finally { await page.request.post("/__test/storing", { data: { soort: "" } }); }
});
