import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";

const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/opslag-${naam}.png` }); } };
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset"); await request.post("/__test/opslag");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("opslag op de telefoon: verdeling, opruimen na een vraag, dubbele weg, en een groot item weggooien en terughalen", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator("#kopTandwiel").click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/bewaren"]').click(); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/opslaggebruik"]').click();
  const root = page.locator('.settings-sec[data-sec="opslaggebruik"]');
  await expect(root.locator('[role="meter"]')).toHaveAttribute("aria-valuenow", /\d+/); await expect(root).toContainText("De applicatie zelf");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon.png`, fullPage: true });
  await root.locator("summary", { hasText: "Wat jij bewaart" }).click(); await expect(root.locator("details[open] .opslag-delen li")).toHaveCount(3);
  await root.locator("summary", { hasText: "Opruimen" }).click();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-opruimen.png` });
  const leeg = root.locator('[data-wis="mailprullenbak"]');
  page.once("dialog", (d) => void d.dismiss()); await leeg.click(); await expect(leeg).toBeEnabled();
  page.once("dialog", (d) => void d.accept()); await leeg.click(); await expect(page.locator("#melding")).toContainText("Opgeruimd"); await expect(leeg).toHaveCount(0);

  await root.locator("summary", { hasText: "Dubbele bestanden" }).click(); await expect(root).toContainText("Blijft: Offerte.pdf");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-dubbel.png` });
  await root.getByRole("button", { name: "Alle dubbele weggooien" }).click(); await expect(root).toContainText("Je hebt geen dubbele bestanden.");

  await root.locator("summary", { hasText: "Grootste eerst" }).click(); const eerste = root.locator("[data-open]").first(); await expect(eerste).toContainText("Vakantiefilm");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/telefoon-groot.png` });
  await root.locator("[data-weg]").first().click(); await expect(eerste).not.toContainText("Vakantiefilm");
  await page.locator("#melding button").click(); await expect(eerste).toContainText("Vakantiefilm");
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1100, height: 900 }); await page.reload(); await expect(root.locator("[data-open]").first()).toBeVisible(); await page.screenshot({ path: `${process.env.SCHERM}/computer.png`, fullPage: true }); }
  expect(errors).toEqual([]);
});

const DEEL = (id: string, gb: number, aantal = 100) => ({ id, bytes: gb * 1e9, aantal }), schijf = (totaal: number, vrij: number, delen: ReturnType<typeof DEEL>[], extra = {}) => ({ totaal: totaal * 1e9, vrij: vrij * 1e9, gebruikt: (totaal - vrij) * 1e9, gespaard: 0, gemeten: Date.now() - 36e5, delen, lang: { bytes: 0, aantal: 0 }, leeg: 1.2e9, ...extra });
/** Een cloud met vier servers: de leider, een kleine die vol raakt, een met een oudere versie, en een die nu niets zegt. */
async function vierServers(page: Page) {
  const delen = [DEEL("fotos", 20.2, 9120), DEEL("mail", 11.6, 84_200), DEEL("bijlagen", 6.4, 12_800), DEEL("videos", 4.6, 61), DEEL("database", 3.9, 1), DEEL("systeem", 3.1, 0), DEEL("weg", 1.4, 310), DEEL("resten", 0.8, 420), DEEL("app", 0.6, 0)], n = (id: string, naam: string, meer: object) => ({ id, naam, hier: false, stil: false, ruimte: null, stand: null, ...meer });
  const klein = schijf(60, 7.4, delen, { lang: { bytes: 3.4e9, aantal: 38 } }), groot = schijf(160, 108.2, [...delen.filter((d) => d.id !== "resten")]);
  const servers = [n("a", "Server Amsterdam", { hier: true, ruimte: { totaal: 160e9, vrij: 108.2e9 }, stand: { ruimte: { totaal: 160e9, vrij: 108.2e9 }, schijf: groot, oud: { bytes: 0, aantal: 0 }, bezig: false } }),
    n("b", "Server Praag", { ruimte: { totaal: 60e9, vrij: 7.4e9 }, stand: { ruimte: { totaal: 60e9, vrij: 7.4e9 }, schijf: klein, groei: { id: "mail", bytes: 4.2e9, dagen: 7 }, oud: { bytes: 2.1e9, aantal: 1 }, bezig: false } }),
    n("c", "Server Helsinki", { ruimte: { totaal: 80e9, vrij: 41e9 } }), n("d", "Server Parijs", { stil: true })];
  await page.context().route((u) => u.pathname === "/api/opslag", async (r) => { const echt = await (await r.fetch()).json(); await r.fulfill({ json: { ...echt, cluster: true, schijf: groot, groot: [{ id: "mail", bytes: 5.2e9, aantal: 412 }, { id: "videos", bytes: 4.4e9, aantal: 9 }], anderen: 0.7e9 } }); });
  await page.context().route((u) => u.pathname === "/api/opslag/servers", (r) => r.fulfill({ json: { servers, opslag: [{ id: "s1", naam: "Opslag Falkenstein", bytes: 61e9 }, { id: "s2", naam: "Opslag Parijs", bytes: null }] } }));
}

test("meer servers: de volste staat voor, elke server zegt waar hij vol mee staat, en wat ruimte oplevert staat op volgorde", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 }); await vierServers(page);
  await page.goto("/#instellingen/opslaggebruik"); const root = page.locator('.settings-sec[data-sec="opslaggebruik"]'), server = (naam: string) => root.locator("[data-server]", { hasText: naam }), kort = async () => expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  await expect(server("Praag")).toHaveAttribute("aria-pressed", "true"); await expect(server("Praag")).toContainText("7,4 GB vrij van 60 GB"); await expect(root).toContainText("Het hardst gegroeid in 7 dagen: Mail, 4,2 GB erbij."); await expect(root.locator("details[open] .opslag-delen li").first()).toContainText("Foto's"); await foto(page, "servers"); await kort();
  const ander = async (naam: string) => { await root.locator("summary", { hasText: "Je andere 3 servers" }).click(); await server(naam).click(); };
  await ander("Helsinki"); await expect(server("Helsinki")).toBeFocused(); await expect(root).toContainText("Deze server heeft nog een oudere versie."); await ander("Parijs"); await expect(server("Parijs")).toContainText("Antwoordt nu niet"); await expect(root).toContainText("Deze server antwoordt nu niet.");
  await ander("Amsterdam"); await expect(root).not.toContainText("Het hardst gegroeid");

  await root.locator("summary", { hasText: "Opruimen" }).click(); const kansen = root.locator("details[open] > .feature-list > li, details[open] .feature-list > li").filter({ visible: true });
  await expect(kansen.first()).toContainText("Mail van 5 MB of meer"); await expect(kansen.nth(1)).toContainText("Video's van 100 MB of meer"); await expect(kansen.nth(2)).toContainText("Grote oude bestanden"); await foto(page, "opruimen"); await kort(); await root.locator("[data-meerkansen]").click(); await expect(root).toContainText("Server Praag: 2,1 GB");
  await root.locator("summary", { hasText: "Ruimte vrij op de schijf" }).click(); await expect(root).toContainText("als je daarna ook de resten leegt"); await foto(page, "wanneer");
  // Nalopen: naar de lijst met alleen die soort. Er is nog niets gewist.
  await root.locator('[data-nalopen="videos"]').click(); await expect(root.locator("[data-soort]")).toHaveValue("videos"); await expect(root).toContainText("Hier staat niets groots bij."); await root.locator("[data-soort]").selectOption(""); await expect(root.locator("[data-open]").first()).toContainText("Vakantiefilm"); await foto(page, "grootste"); await kort();
  await root.locator("summary", { hasText: "Je hele cloud" }).click(); await expect(root).toContainText("Nog niet geteld"); await expect(root).toContainText("Op 3 van je 4 servers"); await foto(page, "cloud"); await kort();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); expect(errors).toEqual([]);
});

test("van de waarschuwing over een volle schijf naar waar die server vol mee staat", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await vierServers(page);
  const punt = (id: string, title: string, detail: string) => ({ id, group: "Servers", status: "warn", title, detail });
  await page.context().route("**/api/health*", (r) => r.fulfill({ json: { checkedAt: Date.now(), summary: { fail: 0, warn: 1, ok: 0 }, checks: [punt("disk.b", "Vrije schijfruimte op Server Praag", "Nog 7,4 GB vrij (12%). De meeste ruimte gaat op aan foto's (20,2 GB). Het hardst groeide in 7 dagen: mail (4,2 GB erbij).")] } }));
  await page.goto("/#instellingen/gezondheid"); await page.reload(); await expect(page.locator("#healthList")).toContainText("Het hardst groeide in 7 dagen: mail"); await foto(page, "waarschuwing");
  await page.getByRole("button", { name: "Zien waar de ruimte aan opgaat" }).click(); await expect(page).toHaveURL(/#instellingen\/opslaggebruik\/b$/);
  await expect(page.locator('[data-server="b"]')).toHaveAttribute("aria-pressed", "true"); await expect(page.locator('.settings-sec[data-sec="opslaggebruik"]')).toContainText("Het hardst gegroeid in 7 dagen");
});
