import { test, expect, type Page } from "@playwright/test";
import { buitenKader } from "../helpers/kaders.js";
import { onhoorbaar } from "../helpers/voorlezen.js";
import { inTaal } from "./toestel.js";

/** Vlak voor een mail naar buiten gaat, laat de app zien wat je cloud erin vond, en zet het goed als je dat wilt. */
const f = (page: Page) => page.locator("#composeForm"), venster = (page: Page) => page.locator("#nakijkDlg");
let kop: Record<string, string>;
const wacht = async (page: Page) => ((await (await page.request.get("/api/mail/outbox", { headers: kop })).json()) as { mail: { to: string[]; subject: string } }[]).map((o) => o.mail);
async function schrijf(page: Page, aan: string, onderwerp: string, tekst: string) {
  await page.locator("#composeFab").click(); await f(page).locator("[name=to]").fill(aan); await f(page).locator("[name=subject]").fill(onderwerp); await f(page).locator("[name=text]").fill(tekst); await page.locator("#sendBtn").click();
}
test.beforeEach(async ({ request, page }) => {
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  expect((await request.post("/api/security/mail-out", { headers: kop, data: { open: true, password: "browser-test-password" } })).ok()).toBeTruthy();
  await request.put("/api/settings/mailgedrag", { headers: kop, data: { ongedaan: "30" } });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#mail"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#composeFab")).toBeVisible();
});

test("een wachtwoord in een mail: je ziet wat er is, gaat terug, of verstuurt het toch", async ({ page }) => {
  await schrijf(page, "anna@outside.test", "Wifi", "Het wachtwoord is Zomer2026\nen mijn bsn 123456782");
  await expect(venster(page).getByRole("heading")).toHaveText("Klopt dit bericht?");
  await expect(venster(page).locator("li")).toContainText(["Een burgerservicenummer"]); await expect(venster(page)).toContainText("Een wachtwoord"); await expect(venster(page)).toContainText("bijvoorbeeld door te bellen");
  await expect(venster(page)).not.toContainText("123456782");
  await expect(venster(page).getByRole("button", { name: "Terug naar je bericht" })).toBeFocused();
  await venster(page).getByRole("button", { name: "Terug naar je bericht" }).click(); await expect(venster(page)).toBeHidden();
  await expect(page.locator("#composeError")).toHaveText("Nog niet verstuurd."); await expect(f(page).locator("[name=text]")).toHaveValue(/Zomer2026/); expect(await wacht(page)).toEqual([]);
  await page.locator("#sendBtn").click(); await venster(page).getByRole("button", { name: "Toch versturen" }).click();
  await expect(page.locator("#melding")).toContainText("Bericht verstuurd."); await expect(page.locator("#composeDlg")).toBeHidden(); expect((await wacht(page)).map((m) => m.subject)).toEqual(["Wifi"]);
});

test("een tikfout in het adres en te veel zichtbare adressen zet je met één tik goed", async ({ page }) => {
  await schrijf(page, "Jan <jan@gmial.com>, piet@outside.test", "Feest", "Kom je ook?");
  await venster(page).getByRole("button", { name: "Wijzig in jan@gmail.com" }).click();
  await expect(f(page).locator("[name=to]")).toHaveValue("jan@gmail.com, piet@outside.test"); await expect(page.locator("#composeError")).toContainText("Het adres is gewijzigd.");
  const leden = Array.from({ length: 11 }, (_, i) => `${"abcdefghijk"[i].repeat(6)}@club${i}.test`).join(", ");
  await f(page).locator("[name=to]").fill(leden); await page.locator("#sendBtn").click();
  await expect(venster(page)).toContainText("Iedereen ziet alle 11 adressen."); await venster(page).getByRole("button", { name: "Zet ze in Bcc" }).click();
  await expect(f(page).locator("[name=bcc]")).toHaveValue(leden); await expect(f(page).locator("[name=to]")).toHaveValue("owner@browser.test");
  await page.locator("#sendBtn").click(); await expect(page.locator("#melding")).toContainText("Bericht verstuurd."); expect((await wacht(page))[0].to).toEqual(["owner@browser.test"]);
});

test("staat een regel op Tegenhouden, dan kan het bericht niet weg, ook niet later", async ({ page }) => {
  await page.goto("/#instellingen/afspraken"); const vak = page.locator("[data-sec=afspraken] details.regel-vak", { hasText: "Datalekken voorkomen" }); await vak.locator("summary").first().click();
  const regel = vak.locator("details[data-id=lek-gevoelig]"); await regel.locator("summary").click(); await regel.locator("[name=stand]").selectOption("verplicht"); await regel.locator("[name=waarde]").selectOption({ label: "Tegenhouden" });
  await regel.getByRole("button", { name: "Opslaan" }).click(); await expect(regel.locator("summary")).toContainText("Tegenhouden");
  await page.goto("/#mail"); await schrijf(page, "anna@outside.test", "Pas", "De pincode is 4921");
  await expect(venster(page).getByRole("heading")).toHaveText("Dit bericht gaat niet weg"); await expect(venster(page).getByRole("button", { name: "Toch versturen" })).toHaveCount(0);
  await venster(page).getByRole("button", { name: "Terug naar je bericht" }).click(); await expect(venster(page)).toBeHidden();
  await page.locator("#sendLater").click(); await page.locator("dialog:modal [data-at]").first().click(); await expect(venster(page)).toBeVisible(); await venster(page).getByRole("button", { name: "Terug naar je bericht" }).click();
  await expect(page.locator("#composeError")).toHaveText("Nog niet verstuurd."); await expect(page.locator("#composeDlg")).toBeVisible(); expect(await wacht(page)).toEqual([]);
});

test("het venster past op een smalle telefoon, ook met lange namen en in het Engels", async ({ page: eerst }) => {
  await eerst.setViewportSize({ width: 320, height: 640 }); const page = await inTaal(eerst, "en"); await page.goto("/#mail");
  await page.locator("#composeFab").click(); await f(page).locator("[name=to]").fill(`penningmeester.oudercommissie@gmial.com, ${Array.from({ length: 11 }, (_, i) => `secretariaat.ledenadministratie${i}@verenigingen-overkoepelend-orgaan${i}.test`).join(", ")}`); await f(page).locator("[name=text]").fill("The password is Summer2026 and card 4111 1111 1111 1111");
  await f(page).locator("[name=files]").setInputFiles([{ name: "Ledenlijst_met_alle_gegevens_van_de_basisscholengemeenschap_definitief_v12.csv", mimeType: "text/csv", buffer: Buffer.from("naam;bsn\nJan;123456782\nPiet;111222333") }]);
  await page.locator("#sendBtn").click(); await expect(venster(page).getByRole("heading")).toHaveText("Is this message right?");
  await expect(venster(page)).toContainText("2 citizen service numbers"); await expect(venster(page).locator("li")).toHaveCount(5);
  expect(await page.evaluate(`(${buitenKader})()`)).toEqual([]); expect(await page.evaluate(`(${onhoorbaar})()`)).toEqual([]);
  for (const naam of ["Back to your message", "Send anyway"]) await expect(venster(page).getByRole("button", { name: naam })).toBeInViewport();
});
