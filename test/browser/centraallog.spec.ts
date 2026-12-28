import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 }, permissions: ["clipboard-read", "clipboard-write"] });

const MIN = 60_000, NU = Date.now(), AMS = "Amsterdam · Scaleway", FRA = "Frankfurt · UpCloud";
type Regel = { id: string; at: number; tot: number; keer: number; niveau: string; soort: string; waar: string | null; server?: string; tekst: string; detail: string | null };
const r = (id: string, min: number, niveau: string, soort: string, waar: string | null, tekst: string, o: Partial<Regel> = {}): Regel => ({ id, at: NU - min * MIN, tot: NU - min * MIN, keer: 1, niveau, soort, waar, tekst, detail: null, ...o });
const REGELS = [
  r("1", 2, "info", "taak", null, "De back-uptest: begint nu, na 42 minuten wachten"),
  r("2", 9, "warn", "techniek", FRA, "opslag backup-par: antwoordt niet binnen 30 seconden, je cloud probeert het straks opnieuw met de rest van de wijzigingen", { at: NU - 55 * MIN, keer: 12, detail: "opslag backup-par: antwoordt niet, token=abcdef123456 rene@voorbeeld.nl\n    at S3Store.put (src/cluster/stores.ts:210:11)" }),
  r("3", 14, "info", "cloud", null, "Server Helsinki · UpCloud is klaar"), r("4", 31, "error", "app", "Pixel 9", "NullPointerException: Attempt to read from field on a null object reference", { detail: "Versie 1.264\njava.lang.NullPointerException\n\tat nl.eigencloud.Foto" }),
  r("5", 48, "warn", "taak", AMS, "Foto's bekijken: wacht tot nieuwe bestanden ook op een tweede plek staan"), r("6", 70, "info", "cloud", AMS, "Deze server is gestart, met versie 1.264"),
  ...Array.from({ length: 40 }, (_, i) => r(`x${i}`, 90 + i * 30, "info", "cloud", i % 2 ? AMS : FRA, `Volledige back-up gemaakt (${i})`)),
];
const SERVERS = [{ id: "n-1", naam: AMS, laatst: NU, gehoord: NU }, { id: "n-2", naam: FRA, laatst: NU - 9 * MIN, gehoord: NU }, { id: "n-3", naam: "Helsinki · UpCloud", laatst: NU - 300 * MIN, gehoord: null }];
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
/** Steekt er in dit vak iets uit? */
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

async function open(page: Page, regels = REGELS, o: object = {}) {
  const stand = { regels, vragen: [] as URLSearchParams[] };
  await page.request.post("/__test/reset");
  await page.route("**/api/centraallog*", (route) => {
    const q = new URL(route.request().url()).searchParams, naam = SERVERS.find((s) => s.id === q.get("server"))?.naam, welke = q.get("welke"); stand.vragen.push(q);
    const l = stand.regels.filter((x) => x.tot < Number(q.get("voor") ?? Infinity) && (!naam || x.waar === naam) && (welke === "alles" || (welke === "mis" ? x.niveau !== "info" : x.soort === welke)) && x.tekst.toLowerCase().includes((q.get("zoek") ?? "").toLowerCase()));
    const n = Number(q.get("aantal") ?? 30), tel = (w: string) => stand.regels.filter((x) => x.niveau === w).length;
    return route.fulfill({ json: { regels: l.slice(0, n), meer: l.length > n, mis: q.get("voor") ? null : { fout: tel("error"), let: tel("warn") }, servers: SERVERS, bewaarDagen: 90, meelezen: true, cluster: true, ...o } });
  });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/centraallog");
  return { root: page.locator('.settings-sec[data-sec="centraallog"]'), stand };
}

test("alles op volgorde, wat misging in één tik, en de rest in stukken", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root } = await open(page), rijen = root.locator("[data-logregel]"), dlg = page.locator("#centraallogDlg");
  await expect(rijen).toHaveCount(7); await expect(rijen.first()).toContainText("begint nu, na 42 minuten wachten"); await expect(rijen.first()).toContainText("Je cloud"); await expect(rijen.nth(1)).toContainText(`${FRA} · 12 keer`);
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="centraallog"]')).toEqual([]); await shot(page, "centraal-logboek");
  for (const n of [14, 21, 28, 35, 42, 46]) { await root.getByRole("button", { name: "Meer laten zien" }).click(); await expect(rijen).toHaveCount(n); }
  await expect(root.getByRole("button", { name: "Meer laten zien" })).toHaveCount(0);

  await expect(root.locator(".meer-status.fail")).toContainText("3 dingen om naar te kijken"); await root.locator(".meer-status").click();
  await expect(rijen).toHaveCount(3); await expect(root.getByLabel("Wat je ziet")).toHaveValue("mis"); await shot(page, "centraal-logboek-mis");
  await rijen.first().click(); await expect(dlg).toContainText("12 keer. Voor het eerst"); await expect(dlg).toContainText("Techniek · Frankfurt · UpCloud"); await expect(dlg.locator("pre")).toContainText("S3Store.put"); expect(await past(page, "#centraallogDlg")).toEqual([]); await shot(page, "centraal-logboek-regel");
  await dlg.getByRole("button", { name: "Kopiëren" }).click(); const een = await page.evaluate(() => navigator.clipboard.readText());
  expect(een).toContain(`LET OP [Techniek] ${FRA}: opslag backup-par`); expect(een).toContain("12 keer, voor het laatst"); expect(een).not.toMatch(/abcdef123456|rene@voorbeeld/); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await root.getByRole("button", { name: "Kopiëren" }).click(); await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("FOUT [App op je telefoon] Pixel 9: Versie 1.264");
  expect(errors).toEqual([]);
});

test("kiezen, zoeken en vanzelf bijwerken: je zoekwoord blijft staan", async ({ page }) => {
  const { root, stand } = await open(page), rijen = root.locator("[data-logregel]"), zoek = root.getByLabel("Zoeken in het logboek");
  await expect(rijen).toHaveCount(7); await root.getByLabel("Welke server").selectOption({ label: "Helsinki · UpCloud" }); await expect(root).toContainText("Deze server geeft nu niets door."); await expect(root).toContainText("Er staat nog niets in het logboek.");
  await root.getByLabel("Welke server").selectOption({ label: "Alle servers" }); await zoek.fill("wacht"); await expect(rijen).toHaveCount(2); expect(stand.vragen.at(-1)!.get("zoek")).toBe("wacht");
  stand.regels = [r("nieuw", 0, "error", "taak", AMS, "Scans lezen: wacht al een half uur op zijn beurt"), ...stand.regels];
  await expect(rijen).toHaveCount(3, { timeout: 15_000 }); await expect(zoek).toHaveValue("wacht"); await expect(zoek).toBeFocused(); await zoek.fill("bestaatniet"); await expect(root).toContainText("Niets gevonden.");
  await root.locator("summary", { hasText: "Hoe dit werkt" }).click(); await expect(root).toContainText("Een regel blijft 90 dagen staan."); await expect(root).toContainText("Vraag je Claude om hulp"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
});

test("een rustig logboek op één server, en de weg erheen", async ({ page }) => {
  const { root } = await open(page, [], { servers: SERVERS.slice(0, 1), cluster: false, meelezen: false }); await expect(root.locator(".meer-status.ok")).toContainText("Er ging niets mis"); await expect(root.getByLabel("Welke server")).toBeHidden(); await expect(root.getByRole("button", { name: "Kopiëren" })).toHaveCount(0);
  await root.locator("summary", { hasText: "Hoe dit werkt" }).click(); await expect(root).toContainText("Claude kan niet meelezen."); await expect(root).not.toContainText("aan elkaar door");
  // En met de echte server erachter.
  await page.unroute("**/api/centraallog*"); await page.goto("/#instellingen/onderhoud"); await page.getByRole("link", { name: /Centraal logboek/ }).or(page.getByRole("button", { name: /Centraal logboek/ })).first().click(); await expect(root.locator('[data-logvak="stand"] .meer-status')).toBeVisible();
});
