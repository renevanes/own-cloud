import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { ADRES } from "./adres.js";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

const GB = 1e9, V = "ab".repeat(32), W = "cd".repeat(32), X = "ef".repeat(32), ID = "k-1a2b3c4d";
const SCHIJF = { id: "5VE0ABCD", naam: "ST9320325AS", bytes: 320 * GB, inhoud: "Windows", van: null as string | null, zelf: false, slecht: false }, STICK = { id: "stick", naam: "SanDisk Ultra", bytes: 32 * GB, inhoud: "", van: null, zelf: true, slecht: false };
const VRIJ = { adres: "192.168.1.40", vinger: V, code: "VOV2 XK5L", stand: { v: 1, fase: "oud", vrij: true, eigen: false, rollen: ["kopie"], apparaat: "ASRock ION 3D 152D" } };

/** De app thuis en de cloud, allebei nagebootst. Wat de echte cloud antwoordt staat in test/kastjes.test.ts, en het echte kastje in test/kastje/kopie.ts. */
async function thuis({ browser, request }: { browser: Browser; request: APIRequestContext }, o: { app?: boolean; netwerk?: object[]; onthoudt?: boolean } = {}) {
  const { token } = await (await request.post(`${ADRES}/__test/reset`)).json(), film = process.env.FILM, maat = { width: 390, height: 780 };
  const context = await browser.newContext({ viewport: maat, deviceScaleFactor: 2, serviceWorkers: o.onthoudt ? "allow" : "block", ...(film ? { recordVideo: { dir: film, size: maat } } : {}) });
  await context.addCookies([{ name: "session", value: token, url: ADRES }]);
  const cloud = { kan: true, dagen: 30, rollen: ["kopie"], kastjes: [] as any[] }, vragen: any[] = [];
  if (o.app !== false) await context.addInitScript((netwerk) => {
    const w = window as any, zeg = (detail: object) => setTimeout(() => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "thuiskastje", ...detail } })), 150);
    w.netwerk = netwerk; w.gedaan = []; w.antwoord = null;
    const uit = { on: false, permitted: true, last: 0, count: 0 };
    w.EigenPhone = {
      info: () => JSON.stringify({ version: "1.0", device: "Pixel 9", backgroundLogin: true, backup: { photos: false }, calendar: uit, contacts: uit, notify: { all: true, permitted: true }, updates: { on: false, status: {} } }),
      thuisKastjes: (zelf: boolean) => { w.gedaan.push(["zoek", zelf]); for (const kastje of w.netwerk) zeg({ kastje }); zeg({ klaar: true, mag: true }); },
      thuisKastje: (adres: string, vinger: string, code: string) => { w.gedaan.push(["meld", adres, vinger, code]); zeg({ aangemeld: vinger, fout: w.antwoord }); },
    };
  }, o.netwerk ?? []);
  if (film) await context.addInitScript(() => {
    addEventListener("DOMContentLoaded", () => { const c = document.createElement("div"); c.popover = "manual"; c.style.cssText = "position:fixed;inset:auto;margin:0;width:22px;height:22px;border:2px solid #fff;border-radius:50%;background:#e4572ecc;pointer-events:none;box-shadow:0 1px 5px #0008;padding:0"; document.body.append(c); addEventListener("mousemove", (e) => { c.hidePopover(); c.showPopover(); c.style.left = `${e.clientX - 11}px`; c.style.top = `${e.clientY - 11}px`; }, true); });
  });
  const nieuw = () => ({ id: ID, naam: "ASRock ION 3D 152D", vinger: V, code: "VOV2 XK5L", check: null as any, gemaakt: Date.now(), gezien: Date.now(), rol: null as string | null, rolOp: null, nu: null, schijf: null as any,
    stand: { versie: "2026.12.30", apparaat: "ASRock ION 3D 152D", processor: "Intel Atom D525", kernen: 4, geheugen: 2 * GB, kan: ["kopie"], oud: true, adres: "192.168.1.40", aan: Date.now(), schijven: [SCHIJF, STICK], kopie: null as any, start: null as string | null } });
  await context.route("**/api/kastjes", (r) => r.fulfill({ json: cloud }));
  await context.route("**/api/kastjes/ruimte", (r) => r.fulfill({ json: { bytes: 84 * GB, ruim: 126 * GB } }));
  await context.route("**/api/kastjes/code", (r) => { vragen.push(r.request().postDataJSON()); return r.fulfill({ json: { code: "f".repeat(64), tot: Date.now() + 6e5 } }); });
  await context.route(`**/api/kastjes/${ID}`, (r) => { vragen.push([r.request().method(), r.request().postDataJSON()]); if (r.request().method() === "DELETE") cloud.kastjes = []; else cloud.kastjes[0].naam = r.request().postDataJSON().naam; return r.fulfill({ json: { ok: true } }); });
  await context.route(`**/api/kastjes/${ID}/nu`, (r) => { vragen.push("nu"); return r.fulfill({ json: { ok: true } }); });
  await context.route(`**/api/security/kastjes/${ID}/rol`, (r) => {
    const v = r.request().postDataJSON(); vragen.push(v); if (v.password === "fout") return r.fulfill({ status: 400, json: { error: "Controleer je wachtwoord en tweede inlogcode" } });
    Object.assign(cloud.kastjes[0], { rol: v.rol, schijf: { id: SCHIJF.id, naam: SCHIJF.naam, bytes: SCHIJF.bytes } }); cloud.kastjes[0].stand.kopie = kopie({ fase: v.wissen ? "wissen" : "kijken" }); return r.fulfill({ json: { ok: true } });
  });
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => void d.accept());
  const beeld = async (naam: string) => { if (process.env.BEELD) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.BEELD}/${naam}.png` }); } if (film) await page.waitForTimeout(1300); };
  const zie = async (stand: object, kast: object = {}) => { Object.assign(cloud.kastjes[0].stand, stand); Object.assign(cloud.kastjes[0], kast); };
  return { context, page, cloud, vragen, fouten, beeld, nieuw, zie, root: page.locator("[data-sec=kastjes]:not(a)"), dlg: page.locator("#kastjeDlg"), gedaan: () => page.evaluate(() => (window as any).gedaan) };
}
const kopie = (o: object) => ({ fase: "kijken", reden: null, heel: null, klaar: null, bestanden: 0, totaal: 0, bytes: 0, totaalBytes: 0, vrij: 300 * GB, tekort: 0, oud: { bestanden: 0, bytes: 0, tot: null }, veel: null, nagelezen: null, hersteld: 0, ...o });

test("een kastje thuis: de app vindt het en vraagt of het van jou is, daarna kies je de taak en geef je apart toestemming om te wissen", async ({ browser, request }) => {
  const { context, page, cloud, vragen, fouten, beeld, nieuw, zie, root, dlg, gedaan } = await thuis({ browser, request }, { netwerk: [VRIJ] });
  await page.goto(`${ADRES}/#vandaag`);
  await expect(dlg).toContainText("Is dit van jou?"); await expect(dlg).toContainText("ASRock ION 3D 152D"); await expect(dlg).toContainText("VOV2 XK5L"); await beeld("1-is-dit-van-jou");
  expect(await gedaan()).toEqual([["zoek", false]]);

  // Gaat het onderweg mis, dan staat er wat je kunt doen.
  await page.evaluate(() => { (window as any).antwoord = "cloud"; }); await dlg.getByRole("button", { name: "Ja, van mij" }).click(); await expect(dlg.getByRole("alert")).toContainText("Het kastje kan je cloud niet bereiken"); await beeld("2-lukt-niet");
  cloud.kastjes = [nieuw()]; await page.evaluate(() => { (window as any).antwoord = null; }); await dlg.getByRole("button", { name: "Probeer opnieuw" }).click();
  await expect(dlg).toContainText("Wat gaat dit kastje doen?"); await expect(page).toHaveURL(/#instellingen\/kastjes$/); expect(vragen.at(-1)).toEqual({ vinger: V }); expect((await gedaan()).at(-1)).toEqual(["meld", "192.168.1.40", V, "f".repeat(64)]);

  // De stick waar hij van draait staat er niet bij. Wissen is een eigen vraag, met de naam en de grootte.
  await expect(dlg).toContainText("Nu staat erop: Windows"); await expect(dlg).not.toContainText("SanDisk"); await dlg.locator("[name=password]").fill("fout"); await beeld("3-taak-kiezen");
  await dlg.getByRole("button", { name: "Verder" }).click(); await expect(dlg).toContainText("Mag deze schijf leeg?"); await expect(dlg.locator(".kastje-schijf")).toContainText("ST9320325AS"); await expect(dlg.locator(".kastje-schijf")).toContainText("320 GB"); await expect(dlg.locator(".kastje-schijf")).toContainText("Windows"); await beeld("4-schijf-wissen");
  expect(vragen.at(-1)).toEqual({ vinger: V });
  await dlg.getByRole("button", { name: "Ja, wis deze schijf" }).click(); await expect(dlg.getByRole("alert")).toHaveText("Controleer je wachtwoord en tweede inlogcode"); await expect(dlg.locator("[name=password]")).toHaveValue("");
  await dlg.locator("[name=password]").fill("goed"); await dlg.getByRole("button", { name: "Verder" }).click(); await dlg.getByRole("button", { name: "Terug" }).click(); await expect(dlg.locator("[name=password]")).toHaveValue("goed");
  await dlg.getByRole("button", { name: "Verder" }).click(); await dlg.getByRole("button", { name: "Ja, wis deze schijf" }).click(); await expect(dlg).toBeHidden();
  expect(vragen.at(-1)).toEqual({ rol: "kopie", schijf: SCHIJF.id, bytes: SCHIJF.bytes, wissen: true, password: "goed", code: "" });
  await expect(root).toContainText("De schijf wordt klaargemaakt"); await beeld("5-klaarmaken");

  // De stand loopt vanzelf mee.
  await zie({ kopie: kopie({ fase: "halen", bytes: 31 * GB, totaalBytes: 84 * GB, bestanden: 9000, totaal: 25000 }) }); await expect(root).toContainText("31 GB van 84 GB", { timeout: 20_000 }); await expect(root.locator("progress")).toHaveAttribute("value", /^0\.36/); await beeld("6-ophalen");
  await zie({ start: "schijf", kopie: kopie({ fase: "klaar", heel: Date.now(), klaar: Date.now(), bytes: 84 * GB, totaalBytes: 84 * GB, bestanden: 25000, totaal: 25000, oud: { bestanden: 12, bytes: 2 * GB, tot: null } }) }); await expect(root).toContainText("De kopie is bij", { timeout: 20_000 }); await beeld("7-bij");
  expect(await schermen(page)).toBeLessThan(1.3); await root.locator("summary", { hasText: "Over ASRock" }).click(); await expect(root).toContainText("Intel Atom D525"); await expect(root).toContainText("Na een stroomstoring start het kastje vanzelf"); await beeld("8-over-dit-kastje");
  await root.getByRole("button", { name: "Nu bijwerken" }).click(); await expect.poll(() => vragen.at(-1)).toBe("nu");
  await root.getByRole("button", { name: "Andere naam" }).click(); await dlg.locator("[name=naam]").fill("Meterkast"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(root.locator("h3", { hasText: "Meterkast" }).first()).toBeVisible();

  await root.locator("summary", { hasText: "Over Meterkast" }).click(); await root.getByRole("button", { name: "Weghalen" }).click(); await expect(root.locator(".kastje-een")).toHaveCount(0); expect(vragen.at(-1)).toEqual(["DELETE", null]);
  expect(fouten).toEqual([]); await context.close();
});

test("een kastje van een ander: de app zegt het, en vraagt niet nog eens na nee", async ({ browser, request }) => {
  const ander = { adres: "192.168.1.41", vinger: W, code: "ZXO4 3TON", stand: { ...VRIJ.stand, fase: "lid", vrij: false, rollen: [] } }, eigen = { adres: "192.168.1.42", vinger: X, code: "57XY AB3D", stand: { ...VRIJ.stand, fase: "klaar", vrij: false, apparaat: "Raspberry Pi 5" } };
  const { context, page, fouten, beeld, root, dlg, gedaan } = await thuis({ browser, request }, { netwerk: [ander, eigen], onthoudt: true });
  await page.goto(`${ADRES}/#instellingen/kastjes`); await expect(root).toContainText("Dit kastje hoort al bij een andere cloud"); await expect(root).toContainText("Zet het bestand voor het kastje dan opnieuw op de stick"); await expect(root).toContainText("Op dit kastje staat een eigen cloud."); await expect(root.locator("[data-mijn]")).toHaveCount(0); await expect(dlg).toBeHidden(); await beeld("9-van-een-ander");

  // Zegt iemand anders net eerder ja, dan hoor je dat ook.
  await page.evaluate((k) => { (window as any).netwerk = [k]; (window as any).antwoord = "bezet"; }, VRIJ); await root.getByRole("button", { name: "Zoeken" }).click(); await expect(dlg).toContainText("Is dit van jou?"); expect((await gedaan()).at(-1)).toEqual(["zoek", true]);
  await dlg.getByRole("button", { name: "Ja, van mij" }).click(); await expect(dlg.getByRole("alert")).toContainText("Dit kastje hoort al bij een andere cloud. Diegene kan niet bij jouw gegevens."); await beeld("10-net-te-laat");
  await expect(dlg.getByRole("button", { name: "Probeer opnieuw" })).toHaveCount(0); await dlg.getByRole("button", { name: "Sluiten" }).click(); await expect(root).toContainText("Dit kastje hoort al bij een andere cloud");
  // Na nee vraagt de app het niet nog eens, maar hier kan het nog.
  await context.addInitScript((k) => { (window as any).netwerk = [k]; }, VRIJ); await vensterDicht(page); await page.reload(); await expect(dlg).toContainText("Is dit van jou?"); await dlg.getByRole("button", { name: "Nee" }).click(); await expect(dlg).toBeHidden();
  await expect.poll(() => page.evaluate(async () => (await import("/shared/lade.js" as string)).haal("kastje-nee", []))).toEqual([V]); await vensterDicht(page); await page.reload(); await expect(root).toContainText("Dit kastje is nog van niemand."); await expect(dlg).toBeHidden();
  await root.getByRole("button", { name: "Van mij" }).click(); await expect(dlg).toContainText("Is dit van jou?"); expect(fouten).toEqual([]); await context.close();
});

test("een kastje van buiten de deur bekijken: vol, stil, en een schijf waar al een kopie op staat", async ({ browser, request }) => {
  const { context, page, cloud, vragen, fouten, beeld, nieuw, zie, root, dlg } = await thuis({ browser, request }, { app: false });
  await page.goto(`${ADRES}/#instellingen/kastjes`); await expect(root).toContainText("Open de app op je Android-telefoon als je thuis bent"); expect(await schermen(page)).toBeLessThan(1.3); await beeld("11-nog-geen-kastje");
  cloud.kastjes = [{ ...nieuw(), rol: "kopie", schijf: { id: SCHIJF.id, naam: SCHIJF.naam, bytes: SCHIJF.bytes }, check: { status: "warn", detail: "De schijf is vol. Je kopie van 28 december blijft staan, maar er komt niets meer bij. Er is 14 GB te weinig." } }];
  await zie({ kopie: kopie({ fase: "vol", heel: Date.now() - 2 * 864e5, tekort: 14 * GB }) }); await page.reload(); await expect(root).toContainText("De schijf is vol"); await expect(root).toContainText("Je kopie van 28 december blijft staan"); await beeld("12-vol");
  await zie({ kopie: kopie({ fase: "klaar", heel: Date.now() }) }, { check: null, gezien: Date.now() - 36e5 }); await page.reload(); await expect(root).toContainText("Je kastje is er even niet"); await beeld("13-even-weg");

  // Een schijf met een kopie van deze cloud wordt nooit gewist: dan is er ook geen vraag over.
  await zie({ schijven: [{ ...SCHIJF, van: "deze" }, { ...SCHIJF, id: "klein", naam: "Oude schijf", bytes: 60 * GB, inhoud: "" }, STICK] }, { gezien: Date.now() }); await page.reload(); await root.getByRole("button", { name: "Andere schijf" }).click();
  await dlg.locator("[value=klein]").check(); await expect(dlg.locator("[data-ruim]")).toContainText("Deze schijf is te klein. Een kopie van je cloud is nu 84 GB."); await expect(dlg.getByRole("button", { name: "Verder" })).toBeDisabled(); await beeld("14-te-klein");
  await dlg.locator(`[value="${SCHIJF.id}"]`).check(); await expect(dlg).toContainText("Hier staat al een kopie van deze cloud. Die gaat verder."); await dlg.locator("[name=password]").fill("goed"); await dlg.getByRole("button", { name: "Verder" }).click(); await expect(dlg).toBeHidden();
  expect(vragen.at(-1)).toEqual({ rol: "kopie", schijf: SCHIJF.id, bytes: SCHIJF.bytes, password: "goed", code: "" }); expect(fouten).toEqual([]); await context.close();
});
