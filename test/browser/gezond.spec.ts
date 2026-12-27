import { expect, test, type Page } from "@playwright/test";
import { kluisMaken } from "../helpers/kluisscherm.js";
import { schermen } from "../helpers/hoogte.js";

/** Check-in in de kluis. */
const fouten: string[] = [], gestuurd: string[] = [];
test.beforeEach(async ({ page, request }) => {
  fouten.length = gestuurd.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && /Content Security|Permissions policy/i.test(m.text())) fouten.push(m.text()); });
  page.on("request", (r) => { if (r.url().includes("/api/kluis")) gestuurd.push(r.postData() ?? ""); });
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor();
  await page.evaluate(async () => { const r = await fetch("/api/uitbreidingen/checkin", { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) }); if (!r.ok) throw new Error(String(r.status)); });
});
test.afterEach(() => expect(fouten).toEqual([]));
const foto = (page: Page, naam: string) => (process.env.SCHERM ? page.screenshot({ path: `${process.env.SCHERM}/${naam}.png`, animations: "disabled" }) : null);
const past = async (page: Page) => expect(await schermen(page)).toBeLessThan(1.05);
const naar = async (page: Page, h: string, titel: string) => { await page.evaluate((x) => { location.hash = x; }, h); await expect(page.locator("#kluis h1")).toHaveText(titel); };

test("check-in: in één tik invullen, terugkijken, notitie erbij en een vraag met herinnering", async ({ page }) => {
  await kluisMaken(page, {}, "#checkin"); await expect(page.locator("#kluis h1")).toHaveText("Check-in"); await past(page);
  await page.getByRole("button", { name: "Goed", exact: true }).first().click(); await expect(page.locator('[data-vraag="voel"][data-waarde="4"]')).toHaveAttribute("aria-pressed", "true"); await foto(page, "checkin");
  await page.locator('[data-terug="voel"]').click(); await expect(page.locator(".gz-maand .in")).toHaveCount(1); await expect(page.locator(".gz-cijfers")).toContainText("Gemiddeld"); await past(page); await foto(page, "checkin-maand");
  await page.locator(".gz-maand .nu").click(); await page.locator("dialog textarea").fill("lekker gewandeld"); await page.getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.locator(".gz-maand .nu").click(); await expect(page.locator("dialog textarea")).toHaveValue("lekker gewandeld"); await foto(page, "checkin-dag"); await page.getByRole("button", { name: "Annuleren" }).click();
  await naar(page, "checkin/vragen", "Vragen"); await page.getByLabel("Vraag toevoegen").click(); await page.locator("dialog [name=tekst]").fill("Pijn vandaag?"); await page.locator("dialog [name=soort]").selectOption("tien"); await page.locator("dialog [name=melden]").check(); await foto(page, "checkin-vraag"); await page.getByRole("button", { name: "Opslaan" }).click();
  await expect(page.locator(".lijst")).toContainText("Pijn vandaag?"); const wekker = gestuurd.find((g) => g.includes("momenten"))!; expect(JSON.parse(wekker).momenten).toEqual([{ dagen: [1, 2, 3, 4, 5, 6, 7], maanddag: 0, tijd: "21:00" }]);
  await naar(page, "checkin", "Check-in"); await page.locator('[data-waarde="7"]').click(); await expect(page.locator('[data-waarde="7"]')).toHaveAttribute("aria-pressed", "true");
  await naar(page, "", "Kluis"); await expect(page.locator(".delen a")).toHaveCount(1); await expect(page.locator(".lijst .regel")).toHaveCount(0); await foto(page, "kluis");
  for (const g of gestuurd) for (const w of ["gewandeld", "Pijn", "voel"]) expect(g).not.toContain(w);
});
