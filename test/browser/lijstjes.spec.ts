import { test, expect, type Page } from "@playwright/test";

const inloggen = async (page: Page) => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const plaat = async (page: Page, naam: string) => { if (process.env.PLAAT) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.PLAAT}/${naam}.png` }); } };

test("een notitie als afvinklijstje: maken, afvinken, plakken, weer open en een herinnering", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page);
  await page.evaluate(() => { location.hash = "#notities/nieuw"; });
  const lijst = page.locator("#noteLijst"), doen = page.locator("#noteDoen"), punt = (naam: string) => lijst.getByRole("checkbox", { name: naam });
  await page.locator("#noteTitle").fill("Boodschappen"); await page.locator("#noteText").fill("Winkel:\nmelk\nbrood"); await doen.getByRole("button", { name: "Afvinklijstje" }).click();
  await expect(lijst.getByRole("checkbox")).toHaveCount(2); await expect(lijst).toContainText("Winkel:");
  await lijst.getByRole("textbox").fill("kaas, eieren"); await lijst.getByRole("textbox").press("Enter"); await expect(lijst.getByRole("checkbox")).toHaveCount(4); await expect(lijst.getByRole("textbox")).toBeFocused();
  await punt("melk").click(); await expect(punt("melk")).toHaveAttribute("aria-checked", "true"); await expect(page.locator("#noteState")).toHaveText("Opgeslagen");
  await expect(page).toHaveURL(/#notities\/\d+$/);
  await doen.getByLabel("Vanzelf weer open").selectOption("dag"); await expect(page.locator("#noteState")).toHaveText("Dit lijstje gaat vanzelf weer open."); await plaat(page, "lijstje");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload(); await expect(punt("melk")).toHaveAttribute("aria-checked", "true"); await expect(doen.getByLabel("Vanzelf weer open")).toHaveValue("dag");
  await doen.getByRole("button", { name: "Alles weer open" }).click(); await expect(punt("melk")).toHaveAttribute("aria-checked", "false");
  await punt("brood").click(); await doen.getByRole("button", { name: "Afgevinkt weg" }).click(); await expect(lijst.getByRole("checkbox")).toHaveCount(3);
  await doen.getByRole("button", { name: "Tekst wijzigen" }).click(); await expect(page.locator("#noteText")).toHaveValue("Winkel:\n☐ melk\n☐ kaas\n☐ eieren");
  await doen.getByRole("button", { name: "Lijstje bekijken" }).click(); await doen.getByRole("button", { name: "Herinner me" }).click(); await expect(page.locator("dialog[open]")).toBeVisible(); await expect(page.locator("dialog[open] input").first()).toHaveValue("Boodschappen");
  expect(errors).toEqual([]);
});

test("een punt van je lijstje krijgt geen icoon van een knop, en weghalen of openzetten is terug te draaien", async ({ page, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  const { id } = await (await request.post("/api/notities", { headers, data: { titel: "Mee op reis", tekst: "☐ Oplader telefoon\n☑ Foto van oma\n☐ Zoeken: paspoort" } })).json();
  await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page); await page.evaluate((n) => { location.hash = `#notities/${n}`; }, id);
  const punten = page.locator("#noteLijst .punt"), doen = page.locator("#noteDoen"), terug = page.locator("#melding button"), tekst = async () => (await (await request.get(`/api/notities/${id}`, { headers })).json()).tekst;
  await expect(punten).toHaveCount(3); await expect(doen.locator("svg").first()).toBeVisible();
  await expect(page.locator("#noteLijst .punt > svg")).toHaveCount(0);
  await doen.getByRole("button", { name: "Afgevinkt weg" }).click(); await expect(punten).toHaveCount(2); await terug.click(); await expect(punten).toHaveCount(3);
  await expect(punten.nth(1)).toHaveAttribute("aria-checked", "true");
  await doen.getByRole("button", { name: "Alles weer open" }).click(); await expect(punten.nth(1)).toHaveAttribute("aria-checked", "false"); await terug.click(); await expect(punten.nth(1)).toHaveAttribute("aria-checked", "true");
  await punten.nth(0).click(); await expect(page.locator("#noteState")).toHaveText("Opgeslagen"); expect(await tekst()).toBe("☑ Oplader telefoon\n☑ Foto van oma\n☐ Zoeken: paspoort");
  // Is alles weg, dan blijft het een lijstje waar je iets op zet.
  await punten.nth(2).click(); await doen.getByRole("button", { name: "Afgevinkt weg" }).click(); await expect(punten).toHaveCount(0); await expect(page.locator("#noteLijst input")).toBeVisible();
  // Geen knop onder het zwevende icoon van de assistent, voor wie dat aanzette.
  await page.evaluate(() => document.body.classList.add("ai-zweef"));
  const zweef = (await page.locator("#aiZweef").boundingBox())!;
  for (const k of await doen.locator("button, select").all()) { const r = (await k.boundingBox())!; expect(r.x + r.width <= zweef.x || r.y + r.height <= zweef.y).toBe(true); }
});

test("de agenda als lijst, met weeknummers in de maand", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 390, height: 780 }); await inloggen(page);
  const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(10, 0, 0, 0);
  expect((await page.request.post("/api/events", { data: { title: "Tandarts", start: start.getTime(), end: start.getTime() + 36e5 } })).ok()).toBeTruthy();
  expect((await page.request.post("/api/taken", { data: { titel: "Kliko buiten", datum: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}` } })).ok()).toBeTruthy();
  await page.locator('[data-tab="agenda"]').click(); await expect(page.locator("#calGrid .weeknr").first()).toHaveText(/^\d{1,2}$/); await plaat(page, "maand");
  await page.locator("#calMode").click(); await page.locator("#agendaWeergaveDlg [data-weergave=lijst]").click();
  const lijst = page.locator("#dayList"); await expect(lijst.getByRole("heading", { name: /^Morgen, / })).toBeVisible(); await expect(lijst).toContainText("Tandarts"); await expect(lijst).toContainText("Kliko buiten"); await plaat(page, "agendalijst");
  await page.locator("#calPrev").click(); await expect(lijst).not.toContainText("Tandarts"); await page.locator("#calToday").click();
  await page.reload(); await page.locator('[data-tab="agenda"]').click(); await expect(lijst).toContainText("Tandarts"); // de keuze blijft
  await lijst.locator(".item", { hasText: "Tandarts" }).click(); await expect(page.locator("#eventDlg [name=title]")).toHaveValue("Tandarts");
  expect(errors).toEqual([]);
});
