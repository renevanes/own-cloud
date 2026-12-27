import { expect, test, type Page } from "@playwright/test";
import { POORT } from "./adres.js";
// Een fysieke sleutel hoort bij een naam, niet bij een IP-adres: daarom localhost.
const BASIS = `http://localhost:${POORT}`, WW = "browser-test-password", KLUIS = "paarse-olifant-fietst-42";
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(300).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
let auth: Record<string, string>, code = "";
test.beforeEach(async ({ page, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(); auth = { authorization: `Bearer ${token}` };
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto(`${BASIS}/`); await page.locator("#password").fill(WW); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor();
});
async function opzetten(page: Page, waar = "") {
  await page.goto(`${BASIS}/kluis/${waar}`); await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Verder" }).click();
  code = (await page.locator("#code").textContent())!; await page.locator("[name=c]").fill(code.slice(-4)); await page.getByRole("button", { name: "Ik heb het bewaard" }).click();
}

test("een map uit Bestanden op slot, bladeren, verplaatsen en weggooien", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const map = async (naam: string, ouder?: number) => (await (await request.post("/api/bestanden/map", { headers: auth, data: { naam, ...(ouder ? { map: ouder } : {}) } })).json()).id as number;
  const m = await map("Medisch"), onder = await map("Uitslagen", m);
  for (const [naam, waar] of [["brief.txt", m], ["bloed.txt", onder]] as const) expect((await request.post(`/api/bestanden/upload?map=${waar}`, { headers: auth, multipart: { file: { name: naam, mimeType: "text/plain", buffer: Buffer.from(`inhoud van ${naam}`) } } })).ok()).toBeTruthy();
  // Vanuit Bestanden, met een kluis die er nog niet is.
  await page.goto(`${BASIS}/#bestanden`); await page.getByLabel("Meer voor Medisch").click(); await page.getByRole("link", { name: "Op slot zetten in je Kluis" }).click(); await expect(page).toHaveURL(new RegExp(`/kluis/\\?van=bestanden#opslot/${m}$`));
  await opzetten(page, `#opslot/${m}`);
  await expect(page.locator("h1")).toHaveText("Medisch"); await expect(page.locator("#kluis")).toContainText("2 bestanden"); await shot(page, "map-opslot"); await page.locator("#blijf").uncheck(); await page.locator("#zet").click();
  await expect(page.locator("#bezig")).toHaveText("2 bestanden staan nu op slot. Het origineel ligt in de prullenbak van Bestanden."); await shot(page, "map-klaar");
  expect((await (await request.get("/api/bestanden", { headers: auth })).json()).items?.length ?? 0).toBe(0);
  await expect(page.locator(".regel b")).toHaveText(["Uitslagen", "brief.txt"]); await page.locator(".regel", { hasText: "Uitslagen" }).click();
  await page.locator(".regel", { hasText: "bloed.txt" }).click(); await expect(page.locator(".kijker")).toContainText("inhoud van bloed.txt"); await page.locator("#ks").click();
  await page.getByLabel("Meer voor bloed.txt").click(); await page.locator("[data-doe=plek]").click(); await page.locator("dialog select").selectOption({ label: "Medisch" }); await page.getByRole("button", { name: "Verplaatsen" }).click(); await expect(page.locator(".leeg")).toContainText("Deze map is nog leeg");
  // Een notitie in een map blijft in die map.
  await page.locator("#nieuw").click(); await page.locator("#n").fill("Vraag voor de arts"); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld"); await page.locator("#terug").click(); await expect(page.locator("h1")).toHaveText("Uitslagen"); await expect(page.locator(".regel b")).toHaveText("Vraag voor de arts");
  await page.locator("#terug").click(); await expect(page.locator("h1")).toHaveText("Medisch"); await expect(page.locator(".regel")).toHaveCount(3); await page.locator("#terug").click(); await expect(page.locator("h1")).toHaveText("Kluis"); await expect(page.locator(".regel b")).toHaveText("Medisch"); await shot(page, "map-kluis");
  await page.locator("#zoek").fill("arts"); await expect(page.locator(".regel b")).toHaveText("Vraag voor de arts"); await page.locator("#zoek").fill("");
  // Weg en terug gaat met alles erin.
  await page.getByLabel("Meer voor Medisch").click(); await page.locator("[data-doe=weg]").click(); await expect(page.locator(".leeg")).toBeVisible(); await page.locator("#bak").click(); await expect(page.locator(".regel")).toHaveCount(1);
  await page.locator(".regel").click(); await page.locator("[data-doe=terug]").click(); await expect(page.locator(".leeg")).toBeVisible(); await page.locator("#terug").click(); await page.locator(".regel").click(); await expect(page.locator(".regel")).toHaveCount(3);
  await page.locator("#terug").click(); await page.locator("#mapbij").click(); await page.locator("dialog [name=n]").fill("Leeg"); await page.getByRole("button", { name: "Maken" }).click(); await expect(page.locator(".regel")).toHaveCount(2);
  // Terug naar Bestanden: eerst één bestand uit de map, dan de map met alles erin.
  await page.locator(".regel", { hasText: "Medisch" }).click(); await page.getByLabel("Meer voor brief.txt").click(); await page.locator("[data-doe=uit]").click(); await expect(page.locator("h1")).toHaveText("brief.txt"); await page.locator("#zet").click();
  await expect(page.locator("#bezig")).toHaveText("brief.txt staat nu in Bestanden."); await expect(page.locator("h1")).toHaveText("Medisch"); await expect(page.locator(".regel")).toHaveCount(2); await page.locator("#terug").click();
  await page.getByLabel("Meer voor Medisch").click(); await shot(page, "map-keuze"); await page.locator("[data-doe=uit]").click(); await expect(page.locator("#kluis")).toContainText("(1 bestand, 1 notitie)"); await shot(page, "map-terug");
  await page.locator("#zet").click(); await expect(page.locator("#bezig")).toHaveText("De map Medisch staat nu in Bestanden."); await shot(page, "map-terug-klaar"); await expect(page.locator(".regel b")).toHaveText("Leeg");
  await page.goto(`${BASIS}/#bestanden`); await expect(page.getByLabel("Meer voor brief.txt")).toBeVisible(); await page.getByText("Medisch", { exact: true }).click(); await expect(page.getByText("bloed.txt")).toBeVisible(); await page.getByText("Uitslagen", { exact: true }).click(); await expect(page.getByText("Vraag voor de arts.txt")).toBeVisible(); await shot(page, "map-terug-bestanden");
  expect(fouten).toEqual([]);
});

test("openen met een fysieke sleutel, en daarna het wachtwoord uit", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page); await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "usb", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true } });
  await opzetten(page); await page.locator("#nieuw").click(); await page.locator("#t").fill("blijft van mij"); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld"); await page.locator("#terug").click();
  await page.locator("#inst").click(); await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Sleutel toevoegen" }).click(); await expect(page.locator(".sleutels")).toContainText("Sleutel 1, toegevoegd"); await shot(page, "sleutel-instellingen");
  await page.goto(`${BASIS}/kluis/`); await page.reload(); await shot(page, "sleutel-slot"); await page.getByRole("button", { name: "Openen met je sleutel" }).click(); await expect(page.locator(".regel b")).toHaveText("blijft van mij");
  await page.locator("#inst").click(); await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Wachtwoord uitzetten" }).click(); await expect(page.locator("form")).toContainText("Je wachtwoord staat uit");
  await page.goto(`${BASIS}/kluis/`); await page.reload(); await expect(page.locator("#fysiek")).toBeVisible(); await expect(page.locator("[name=w]")).toHaveCount(0); await page.locator("#fysiek").click(); await expect(page.locator(".regel b")).toHaveText("blijft van mij");
  // De herstelcode blijft werken en zet het wachtwoord weer aan.
  await page.locator("#slot").click(); await page.locator("#kwijt").click(); await page.locator("[name=c]").fill(code); await page.locator("[name=w]").fill("nieuw-wachtwoord-voor-kluis"); await page.getByRole("button", { name: "Openen", exact: true }).click(); await expect(page.locator(".regel b")).toHaveText("blijft van mij");
  await page.locator("#slot").click(); await page.locator("[name=w]").fill("nieuw-wachtwoord-voor-kluis"); await page.getByRole("button", { name: "Openen", exact: true }).click(); await expect(page.locator(".regel b")).toHaveText("blijft van mij");
});
