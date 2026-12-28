/** Samen typen in een notitie (web/features/samen.js): twee mensen, ieder met een eigen scherm. */
import { test, expect, type Browser, type Page } from "@playwright/test";
import { naar } from "./toestel.js";

const errors: string[] = [], open: Page[] = [];
async function mens(browser: Browser, wie?: string, telefoon = false) {
  const page = await (await browser.newContext({ viewport: telefoon ? { width: 390, height: 780 } : { width: 1280, height: 800 }, locale: "nl-NL" })).newPage(); open.push(page);
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => void d.accept());
  await page.goto("/"); await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, wie);
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); return page;
}
const vraag = (page: Page, method: string, url: string, body?: object): Promise<any> => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, headers: b ? { "content-type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const tekst = (page: Page) => page.locator("#noteText");
/** Zet de cursor ergens in de tekst. */
const zetCursor = (page: Page, plek: number) => tekst(page).evaluate((el: HTMLTextAreaElement, p) => { el.focus(); el.setSelectionRange(p, p); }, plek);
const staat = (page: Page, id: number, wat: string) => expect.poll(async () => (await vraag(page, "GET", `/api/notities/${id}`)).tekst).toBe(wat);
let ik: Page, sanne: Page, id: number;
/** Een notitie van mij die ik met Sanne deel; allebei hebben we hem open. */
async function samen(browser: Browser, begin: string, telefoon = false) {
  ik = await mens(browser, undefined, telefoon); await vraag(ik, "POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }); sanne = await mens(browser, "sanne", telefoon);
  ({ id } = await vraag(ik, "POST", "/api/notities", { titel: "Vakantie", tekst: begin }));
  const deel = await vraag(ik, "POST", "/api/sharing", { kind: "note", resourceId: id, member: "sanne", role: "write" }); await vraag(sanne, "POST", `/api/sharing/${deel.id}/respond`, { accept: true });
  for (const p of [ik, sanne]) await naar(p, `#notities/${id}`);
  await expect(ik.locator("#noteMensen")).toHaveText("Sanne leest mee"); await expect(sanne.locator("#noteMensen")).toContainText("leest mee"); return deel.id as number;
}
test.beforeEach(async ({ request }) => { errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); });
test.afterEach(async () => { for (const p of open.splice(0)) await p.context().close(); expect(errors).toEqual([]); });

test("tegelijk typen: alles komt erin, je cursor blijft staan en je ziet waar de ander is", async ({ browser }) => {
  await samen(browser, "Tent\nSlaapzak\n");
  await zetCursor(ik, 4); await zetCursor(sanne, 14);
  await Promise.all([ik.keyboard.type(" voor vier personen", { delay: 35 }), sanne.keyboard.type("Zaklamp en batterijen", { delay: 30 })]);
  const alles = "Tent voor vier personen\nSlaapzak\nZaklamp en batterijen";
  await expect(tekst(ik)).toHaveValue(alles); await expect(tekst(sanne)).toHaveValue(alles); await staat(ik, id, alles);
  expect(await tekst(ik).evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(23); expect(await tekst(sanne).evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(alles.length);
  await expect(ik.locator("#noteState")).toHaveText("Opgeslagen"); await expect(sanne.locator("#noteState")).toHaveText("Opgeslagen");
  // De cursor van Sanne staat aan het eind van de derde regel, met haar naam erbij.
  await expect(ik.locator(".meetypen .cursor")).toHaveCount(1); await expect(ik.locator(".meetypen .cursor")).toContainText("Sanne");
  // In één keer meten: bij elk bericht over de open lijn wordt de cursor opnieuw getekend, en de oude heeft dan geen plek meer.
  const { plek, vak, regel } = await tekst(ik).evaluate((el) => ({ plek: document.querySelector(".meetypen .cursor")!.getBoundingClientRect().toJSON(), vak: el.getBoundingClientRect().toJSON(), regel: parseFloat(getComputedStyle(el).lineHeight) }));
  expect(plek.y).toBeGreaterThan(vak.y + 2 * regel); expect(plek.y).toBeLessThan(vak.y + 3 * regel + 8); expect(plek.x).toBeGreaterThan(vak.x + 100);
  // Ongedaan maken gaat alleen over wat jij zelf deed.
  await ik.keyboard.press("Control+z"); await expect(tekst(ik)).toHaveValue(/Zaklamp en batterijen$/); await expect(tekst(ik)).not.toHaveValue(alles); await ik.keyboard.press("Control+Shift+z"); await expect(tekst(ik)).toHaveValue(alles); await expect(tekst(sanne)).toHaveValue(alles);
  // Gaat Sanne ergens anders heen, dan zie je dat ze niet meer meeleest.
  await naar(sanne, "#notities"); await expect(ik.locator("#noteMensen")).toBeHidden(); await expect(ik.locator(".meetypen .cursor")).toHaveCount(0);
});

test("een afvinklijstje op de telefoon: samen afvinken terwijl je zelf iets toevoegt", async ({ browser }) => {
  await samen(browser, "☐ Melk\n☐ Brood\n☐ Kaas", true);
  const erbij = ik.locator("#noteLijst input"); await erbij.fill("Half getypt"); const brood = await ik.locator("#noteLijst .punt", { hasText: "Brood" }).elementHandle();
  await sanne.locator("#noteLijst .punt", { hasText: "Melk" }).click(); await expect(ik.locator("#noteLijst .punt", { hasText: "Melk" })).toHaveAttribute("aria-checked", "true");
  await expect(erbij).toHaveValue("Half getypt"); await expect(erbij).toBeFocused(); expect(await brood!.evaluate((b) => b.isConnected)).toBe(true);
  await erbij.press("Enter"); await expect(erbij).toHaveValue(""); await expect(sanne.locator("#noteLijst")).toContainText("Half getypt"); await staat(ik, id, "☑ Melk\n☐ Brood\n☐ Kaas\n☐ Half getypt");
  for (const p of [ik, sanne]) expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("valt je verbinding weg, dan typ je door en komt het later bij elkaar", async ({ browser }) => {
  await samen(browser, "Dag 1: strand\nDag 2: stad"); await zetCursor(ik, 13);
  await ik.context().setOffline(true); await ik.keyboard.type(" en zwemmen"); await expect(sanne.locator("#noteMensen")).toBeHidden();
  await zetCursor(sanne, 25); await sanne.keyboard.type(" en museum"); await sanne.locator("#noteText").blur(); await expect(sanne.locator("#noteState")).toHaveText("Opgeslagen");
  await ik.waitForTimeout(1_500); await expect(tekst(ik)).toHaveValue("Dag 1: strand en zwemmen\nDag 2: stad");
  await ik.context().setOffline(false); const alles = "Dag 1: strand en zwemmen\nDag 2: stad en museum";
  await expect(tekst(ik)).toHaveValue(alles, { timeout: 30_000 }); await expect(tekst(sanne)).toHaveValue(alles, { timeout: 30_000 }); await staat(ik, id, alles); expect((await vraag(ik, "GET", "/api/notities")).totaal).toBe(1);
});

test("mag je niet meer schrijven of er niet meer bij, dan merk je dat meteen", async ({ browser }) => {
  const deel = await samen(browser, "Geheim plan"); await vraag(ik, "DELETE", `/api/sharing/${deel}`);
  await expect(sanne.locator("#noteEditor")).toBeHidden(); await expect(sanne.locator("#noteList")).not.toContainText("Vakantie"); await expect(ik.locator("#noteMensen")).toBeHidden();
  await zetCursor(ik, 11); await ik.keyboard.type(" B"); await staat(ik, id, "Geheim plan B");
});

test("terug naar een eerdere versie, ook voor wie meeleest", async ({ browser }) => {
  await samen(browser, "Kort"); await sanne.locator("#noteText").fill("Heel iets anders"); await sanne.locator("#noteText").blur(); await expect(tekst(ik)).toHaveValue("Heel iets anders"); await staat(ik, id, "Heel iets anders");
  await ik.getByRole("button", { name: "Eerdere versies" }).click(); const dlg = ik.locator("#noteVersies"); await expect(dlg).toContainText("Daarna gewijzigd door Sanne");
  await dlg.locator("[data-versie]").first().click(); await expect(dlg).toContainText("Kort"); await dlg.getByText("Deze terugzetten").click(); await expect(dlg).toBeHidden();
  await expect(tekst(ik)).toHaveValue("Kort"); await expect(tekst(sanne)).toHaveValue("Kort"); await staat(ik, id, "Kort");
  await sanne.getByRole("button", { name: "Eerdere versies" }).click(); await expect(sanne.locator("#noteVersies")).toBeVisible();
});
