import { test, expect, type Page } from "@playwright/test";

const errors: string[] = [];
const maak = (page: Page, body: unknown) => page.evaluate(async (b) => { const r = await fetch("/api/contacts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); }, body);
const lijst = (page: Page) => page.evaluate(() => fetch("/api/contacts").then((r) => r.json())) as Promise<any[]>;
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.evaluate(async () => { await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }); });
});

test("een contact met alles erop: maken, terugzien, wijzigen en een rij weghalen", async ({ page }) => {
  await page.goto("/#contacten"); await page.reload(); const f = page.locator("#contactForm");
  await page.locator(".contact-bar button").click(); await f.locator("[name=name]").fill("Anna <b>"); await f.locator("[name=email]").fill("anna@x.test"); await f.locator("[name=phone]").fill("0612345678");
  await f.locator("[data-nog=phones]").click(); await f.locator("[data-extra=phones] input").fill("0301234567"); await f.locator("[data-extra=phones] select").selectOption("work");
  await f.locator("#contactMeer summary").click(); await f.locator("[name=dag]").fill("12"); await f.locator("button.primary").click();
  await expect(page.locator("#contactMessage")).toContainText("dag en een maand");
  await f.locator("[name=maand]").selectOption("04"); await f.locator("[data-adres=straat]").fill("Dorpsstraat 1"); await f.locator("[data-adres=plaats]").fill("Utrecht"); await f.locator("[name=notitie]").fill("Let op\nde hond");
  expect(await past(page)).toBe(true); await f.locator("button.primary").click();
  await expect(page.locator("#contactMessage")).toContainText("opgeslagen");
  const [c] = await lijst(page); expect([c.details.verjaardag, c.details.phones[1], c.details.adressen[0].plaats, c.details.notitie]).toEqual(["--04-12", { waarde: "0301234567", soort: "work" }, "Utrecht", "Let op\nde hond"]);
  await page.locator("#contactList [data-edit]").click(); await expect(f.locator(".contact-acties a[href^=tel]")).toBeVisible(); await expect(f.locator("[data-extra=phones] input")).toHaveValue("0301234567");
  await f.locator("[data-rij-weg]").click(); await f.locator("button.primary").click(); await expect(page.locator("#contactMessage")).toContainText("opgeslagen");
  const [n] = await lijst(page); expect([n.details.phones.length, n.details.verjaardag, n.details.adressen.length]).toEqual([1, "--04-12", 1]);
  await page.locator(".contact-bar button").click(); await expect(f.locator("[name=notitie]")).toHaveValue(""); await expect(f.locator(".contact-acties")).toBeHidden();
  expect(errors).toEqual([]);
});

test("dubbele contacten samenvoegen en weer terug", async ({ page }) => {
  await maak(page, { name: "Bram Bos", email: "bram@x.test" }); await maak(page, { name: "Bram Bos", phone: "0612345678" }); await maak(page, { name: "Els", phone: "0612345678" });
  await page.goto("/#contacten"); await page.reload(); await page.locator(".contact-dubbel button").click(); const dlg = page.locator("#dubbelDlg");
  await expect(dlg.locator(".dubbel-groep")).toHaveCount(1); expect(await past(page)).toBe(true);
  await dlg.locator("[data-samen]").click(); await expect(dlg).toBeHidden(); await expect(page.locator("#contactList li")).toHaveCount(2); await expect(page.locator(".contact-dubbel")).toBeHidden();
  await page.locator("#melding button").click(); await expect(page.locator("#contactList li")).toHaveCount(3);
  await page.locator(".contact-dubbel button").click(); await dlg.locator("[data-apart]").click(); await expect(dlg).toBeHidden(); await expect(page.locator("#contactList li")).toHaveCount(3); await expect(page.locator(".contact-dubbel")).toBeHidden();
  expect(errors).toEqual([]);
});

for (const width of [390, 1280]) test(`groepen: filteren en in één keer mailen (${width})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 780 }); for (const naam of ["Anna", "Bram", "Cor"]) await maak(page, { name: naam, email: `${naam.toLowerCase()}@x.test`, details: { emails: [{ waarde: `${naam.toLowerCase()}@x.test` }], groepen: naam === "Cor" ? [] : ["Familie"] } });
  await page.goto("/#contacten"); await page.reload(); const lijst = page.locator("#contactList li"), f = page.locator("#contactForm"); await expect(lijst).toHaveCount(3);
  await lijst.filter({ hasText: "Cor" }).locator("[data-edit]").click(); if (width < 900) await f.locator("#contactMeer summary").click(); else if (!(await f.locator("[name=groepen]").isVisible())) await f.locator("#contactMeer summary").click();
  await f.locator("[name=groepen]").fill("Sport, Buren"); await f.locator("button.primary").click(); const chips = page.locator("#contactGroepen"); await expect(chips.locator("button")).toHaveText([" Adresboek", "Buren", "Familie", "Sport"]);
  await chips.getByRole("button", { name: "Familie" }).click(); await expect(lijst).toHaveCount(2); expect(await past(page)).toBe(true);
  await chips.getByRole("button", { name: "Groep mailen" }).click(); await expect(page.locator("#composeForm [name=to]")).toHaveValue(/anna@x\.test.*bram@x\.test/);
  await page.locator("#composeForm [name=to]").fill(""); await page.locator("#composeForm [name=to]").pressSequentially("fam"); await page.locator("#aanvullen-to li", { hasText: "groep met 2 contacten" }).click(); await expect(page.locator("#composeForm [name=to]")).toHaveValue("Anna <anna@x.test>, Bram <bram@x.test>, ");
  expect(errors).toEqual([]);
});
