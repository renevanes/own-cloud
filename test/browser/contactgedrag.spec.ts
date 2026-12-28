import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";

/** Contacten zoals jij ze wilt zien: letters, volgorde, kopjes en tegels (achter het tandwiel, en bij Weergave). */
let kop: Record<string, string>; const errors: string[] = [];
const MENSEN = ["Anna Bakker", "Bram Bos", "Cato Smit", "Daan de Vries", "Eva van den Heuvel", "Fatima El Amrani", "Gijs Mulder", "Hanna Visser", "Ivo Peters", "Jan van der Berg", "Karim Yilmaz", "Lotte Dekker", "Mama", "Noor Kok", "Olaf Prins", "Pien Vos", "Rosa Willems", "Sanne Blom", "Tim Schouten", "Vera Meijer", "Zoë Dijkstra", "112"];
const zet = (page: Page, data: object) => page.request.put("/api/settings/contactgedrag", { headers: kop, data });
const veld = (page: Page, naam: string) => page.locator(`[data-sec=contactgedrag] [name=${naam}]`);
const rijen = (page: Page) => page.locator("#contactList li"), namen = (page: Page) => page.locator("#contactList li b"), letter = (page: Page, l: string) => page.locator(".contact-letters button").getByText(l, { exact: true });
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function open(page: Page, breed: number, keuzes: object = {}) {
  await page.setViewportSize({ width: breed, height: 780 }); await zet(page, keuzes);
  await page.goto("/#contacten"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(rijen(page).first()).toBeVisible();
}
test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await zet(page, Object.fromEntries(["sorteer", "kopjes", "letterbalk", "naam", "bladeren", "vorm", "rondje", "regel", "knop", "ruimte"].map((k) => [k, null])));
  for (const [i, name] of MENSEN.entries()) await page.request.post("/api/contacts", { headers: kop, data: { name, email: i % 2 ? "" : `p${i}@x.test`, phone: `06123456${10 + i}`, details: { emails: i % 2 ? [] : [{ waarde: `p${i}@x.test` }], phones: [{ waarde: `06123456${10 + i}` }], groepen: i < 3 ? ["Familie"] : [], bedrijf: i === 4 ? "Zon" : "" } } });
});
test.afterEach(() => { expect(errors).toEqual([]); });

test("op de telefoon: een letter brengt je naar de goede bladzijde, en bladeren slaat niemand over", async ({ page }) => {
  await open(page, 390); await expect(page.locator("#contactList h3").first()).toHaveText("A"); await expect(letter(page, "A")).toHaveAttribute("aria-current", "true"); await expect(letter(page, "Q")).toHaveCount(0);
  expect(await schermen(page)).toBeLessThanOrEqual(1.05); expect(await past(page)).toBe(true);
  await letter(page, "S").click(); await expect(namen(page).filter({ hasText: "Sanne Blom" })).toBeVisible(); await expect(letter(page, "S")).toHaveAttribute("aria-current", "true"); await expect(letter(page, "A")).not.toHaveAttribute("aria-current");
  // Naast een naam staat geen knop, ook niet om te verwijderen; dat kan wie wil zelf aanzetten.
  await expect(page.locator("#contactList li > :not([data-edit])")).toHaveCount(0); await zet(page, { knop: "verwijderen" }); await page.reload(); await expect(page.locator("#contactList [data-delete]").first()).toBeVisible();
  await zet(page, { knop: null }); await page.reload(); await expect(page.locator("#contactList [data-delete]")).toHaveCount(0); await letter(page, "S").click();
  // Een contact openen en terug: je staat nog op dezelfde bladzijde.
  await namen(page).filter({ hasText: "Sanne Blom" }).click(); await page.locator("#contactForm [type=reset]").click(); await expect(namen(page).filter({ hasText: "Sanne Blom" })).toBeVisible();
  await letter(page, "A").click(); const gezien: string[] = [], pager = page.locator(".contact-pager");
  for (;;) { gezien.push(...await namen(page).allTextContents()); const verder = pager.locator('[data-blad="1"]'); if (await verder.isDisabled()) break; await verder.click(); }
  expect(gezien).toEqual(MENSEN);
  // Schuiven langs de letters.
  const balk = (await page.locator(".contact-letters").boundingBox())!; await page.mouse.move(balk.x + 10, balk.y + balk.height - 3); await page.mouse.down(); await page.mouse.move(balk.x - 30, balk.y + 4, { steps: 8 });
  await expect(namen(page).first()).toHaveText("Anna Bakker"); await page.mouse.up();
  await letter(page, "Z").focus(); await page.keyboard.press("Enter"); await expect(namen(page).filter({ hasText: "Zoë" })).toBeVisible();
});

test("zelf kiezen: op achternaam, naam omgedraaid, per groep, tegels en een andere knop", async ({ page }) => {
  await open(page, 390); await page.locator(".contact-bar a[href='#instellingen/contactgedrag']").click(); const sec = page.locator("[data-sec=contactgedrag]"), voorbeeld = sec.locator(".contact-voorbeeld"), klap = (n: string) => sec.locator(`[data-fold="${n}"] > summary`).click();
  await expect(voorbeeld.locator("h3")).toHaveText(["A", "J"]); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await expect(veld(page, "sorteer")).toBeVisible();
  await veld(page, "sorteer").selectOption("achternaam"); await expect(sec.locator("[role=status]")).toHaveText("Opgeslagen."); await expect(voorbeeld.locator("h3")).toHaveText(["B"]);
  await veld(page, "naam").selectOption("achter"); await expect(voorbeeld.locator("b")).toHaveText(["Bakker, Anna", "Berg, Jan van der"]); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  await klap("Wat je van iemand ziet"); await veld(page, "rondje").selectOption("initialen"); await expect(voorbeeld.locator(".ava")).toHaveText(["AB", "JB"]); await veld(page, "knop").selectOption("bellen"); await expect(voorbeeld.locator("a[href='tel:0612345678']")).toHaveCount(1);
  await page.goto("/#contacten"); await expect(namen(page).first()).toHaveText("Bakker, Anna"); await expect(namen(page).nth(1)).toHaveText("Berg, Jan van der"); await expect(rijen(page).first().locator("a[href='tel:0612345610']")).toBeVisible(); await expect(page.locator("#contactList [data-delete]")).toHaveCount(0);
  // Verwijderen kan dan nog als je iemand opent, en terug ook.
  await namen(page).first().click(); await page.locator("#contactForm").getByRole("button", { name: "Verwijderen" }).click(); await expect(namen(page).first()).toHaveText("Berg, Jan van der"); await page.locator("#melding button").click(); await expect(namen(page).first()).toHaveText("Bakker, Anna");
  await page.locator(".contact-bar button").click(); await expect(page.locator("#contactForm").getByRole("button", { name: "Verwijderen" })).toBeHidden(); await page.locator("#contactForm [type=reset]").click();

  await zet(page, { kopjes: "groep", vorm: "tegels", naam: null, sorteer: null }); await page.reload(); await expect(page.locator("#contactList h3")).toHaveText(["Familie", "Zonder groep"]); await expect(page.locator(".contact-letters")).toBeHidden();
  expect(await past(page)).toBe(true); expect(await schermen(page)).toBeLessThanOrEqual(1.05);
  await zet(page, { kopjes: null, vorm: null, letterbalk: "nee", bladeren: "alles" }); await page.reload(); await expect(rijen(page)).toHaveCount(MENSEN.length); await expect(page.locator(".contact-letters")).toBeHidden(); await expect(page.locator(".contact-pager")).toBeHidden();
});

for (const breed of [390, 1280]) test(`een groot adresboek: de letter komt precies bovenaan (${breed})`, async ({ page }) => {
  const tekst = Array.from({ length: 400 }, (_, i) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${String.fromCharCode(65 + i % 26)}naam ${i}\r\nEMAIL:n${i}@x.test\r\nEND:VCARD\r\n`).join("");
  expect((await page.request.post("/api/contacts/inlezen", { headers: kop, data: { tekst, bewaar: true } })).ok()).toBe(true);
  for (const vorm of ["lijst", "tegels"]) {
    await zet(page, { bladeren: "alles", vorm }); if (vorm === "lijst") await open(page, breed, { bladeren: "alles", vorm }); else await page.reload(); await expect(rijen(page)).toHaveCount(400 + MENSEN.length);
    for (const l of ["T", "C", "Y"]) { await letter(page, l).click(); await expect.poll(() => page.evaluate((x) => { const s = [...document.querySelectorAll("#contactList section")].find((e) => e.querySelector("h3")!.textContent === x)!; return Math.abs(Math.round(s.getBoundingClientRect().top - document.querySelector("#tab-contacten")!.getBoundingClientRect().top)); }, l), `${vorm} ${l}`).toBeLessThan(6); }
  }
});

test("op de computer: zoeken in de lijst, en een letter schuift erheen", async ({ page }) => {
  await open(page, 1280, { ruimte: "compact" }); await expect(rijen(page)).toHaveCount(MENSEN.length); await letter(page, "T").click(); await expect(namen(page).filter({ hasText: "Tim Schouten" })).toBeInViewport(); await expect(namen(page).first()).not.toBeInViewport();
  await page.locator(".contact-bar input").fill("bakker"); await expect(rijen(page)).toHaveCount(1); await expect(page.locator(".contact-letters")).toBeHidden(); await page.locator(".contact-bar input").fill("niemand"); await expect(rijen(page)).toHaveText("Niets gevonden.");
  await page.locator(".contact-bar input").fill(""); await expect(rijen(page)).toHaveCount(MENSEN.length); expect(await past(page)).toBe(true);
  await page.locator(".contact-bar a", { hasText: "Weergave" }).click(); await expect(page.locator("[data-sec=contactgedrag] h3").first()).toBeVisible(); expect(await past(page)).toBe(true);
});
