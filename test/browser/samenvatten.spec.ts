import { test, expect, type Page } from "@playwright/test";

let hoofd: Record<string, string>, bericht = 0;
test.beforeEach(async ({ request, page }) => {
  const r = await (await request.post("/__test/reset")).json(); hoofd = { authorization: `Bearer ${r.token}` }; bericht = r.id;
  await page.setViewportSize({ width: 390, height: 780 }); await request.post("/__test/assistent");
});
async function open(page: Page, hash: string) {
  await page.goto(`/#${hash}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };

test("een mail samenvatten met één tik, over het bericht heen, en terug naar de mail", async ({ page }) => {
  await open(page, "mail"); await page.locator(`#messages li[data-id="${bericht}"]`).click(); await expect(page.locator("#reader h2")).toBeVisible(); await foto(page, "vat-mail");
  await page.locator("#reader").getByRole("button", { name: "Samenvatten" }).click();
  const hij = page.locator("#aiPaneel .ai-hij"); await expect(hij.locator(".tekst")).toContainText("Kort: Header"); await expect(page.locator("#aiPaneel .ai-ik")).toHaveText("Vat deze mail samen");
  await expect(hij.locator("[data-bron]")).toContainText("Header safety"); await foto(page, "vat-antwoord");
  await page.goBack(); await expect(page.locator("#aiPaneel")).toBeHidden(); await expect(page.locator("#reader h2")).toBeVisible();
});

test("een lange notitie gaat in delen; je ziet hoe ver hij is, en alleen de samenvatting", async ({ page, request }) => {
  const tekst = `begin ${Array.from({ length: 1500 }, (_, i) => `woord${i}`).join(" ")}`;
  const { id } = await (await request.post("/api/notities", { headers: hoofd, data: { titel: "Verslag", tekst } })).json(), keren: any[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/api/assistent/antwoord")) keren.push(r.postDataJSON().over); });
  await open(page, `notities/${id}`); await expect(page.locator("#noteTitle")).toHaveValue("Verslag"); await foto(page, "vat-notitie");
  // Wat je net typte gaat ook mee.
  await page.locator("#noteText").fill(`${tekst} slotwoord`); await page.getByRole("button", { name: "Samenvatten" }).click();
  await expect(page.locator("#aiPaneel .ai-hij .tekst")).toContainText(/^Kort: Kort: tot slotwoord/);
  expect(keren.length).toBeGreaterThan(2); expect(keren.slice(0, -1).map((k) => k.deel)).toEqual(keren.slice(0, -1).map((_, i) => i)); expect(keren.at(-1).punten).toHaveLength(keren.length - 1);
});
