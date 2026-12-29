import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";

const ID = "ab".repeat(16), GB = 1e9;

test("kopie op je telefoon: kiezen wat er meegaat en hoeveel ruimte het mag nemen, aanzetten, aanpassen en stoppen", async ({ browser, request }) => {
  const { token } = await (await request.post(`${ADRES}/__test/reset`)).json(), vragen: any[] = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, serviceWorkers: "block" });
  await context.addCookies([{ name: "session", value: token, url: ADRES }]);
  await context.addInitScript((id) => {
    const w = window as any, uit = { on: false, permitted: true, last: 0, count: 0 };
    w.kopie = { id, aan: false, delen: "", max: 0, week: false, slot: false, bezig: false, er: false, klaar: 0, heel: 0, bytes: 0, bestanden: 0, totaal: 0, totaalBytes: 0, rest: 0, restBytes: 0, reden: null, vrij: 54.6e9 }; w.gedaan = [];
    w.EigenPhone = {
      info: () => JSON.stringify({ version: "1.0", device: "Pixel 9", backgroundLogin: true, backup: { photos: false }, calendar: uit, contacts: uit, notify: { all: true, permitted: true }, updates: { on: false, status: {} }, kopie: w.kopie }),
      kopieAan: (json: string) => { w.gedaan.push(["aan", JSON.parse(json)]); if (w.weiger) return false; const { delen, max, week } = JSON.parse(json); Object.assign(w.kopie, { aan: true, delen, max, week }); return true; },
      kopieKies: (json: string) => { w.gedaan.push(["kies", JSON.parse(json)]); Object.assign(w.kopie, JSON.parse(json)); },
      kopieNu: () => w.gedaan.push(["nu"]), kopieOpen: () => w.gedaan.push(["open"]), kopieUit: () => { w.gedaan.push(["uit"]); Object.assign(w.kopie, { aan: false, er: false, heel: 0 }); },
    };
  }, ID);
  // De cloud van deze proef heeft geen back-up; wat die antwoordt staat in test/telefoonkopie.test.ts.
  await context.route("**/api/telefoonkopie/ruimte", (r) => r.fulfill({ json: { basis: 1.2 * GB, bijlagen: 3.4 * GB, bestanden: 18 * GB, klein: 0.6 * GB, mail: 4 * GB, fotos: 60 * GB } }));
  await context.route("**/api/security/telefoonkopie", (r) => { vragen.push(r.request().postDataJSON()); return r.request().postDataJSON().password === "fout" ? r.fulfill({ status: 400, json: { error: "Controleer je wachtwoord en tweede inlogcode" } }) : r.fulfill({ json: { db: "d".repeat(64), bestanden: "b".repeat(64) } }); });
  await context.route(`**/api/telefoonkopie/${ID}`, (r) => { vragen.push(r.request().method()); return r.fulfill({ json: { ok: true } }); });
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => void d.accept());
  const zet = (o: object) => page.evaluate((x) => { const w = window as any; Object.assign(w.kopie, x); window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed" } })); }, o), gedaan = () => page.evaluate(() => (window as any).gedaan.at(-1));
  const beeld = async (naam: string) => { if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/${naam}.png` }); };

  await page.goto(`${ADRES}/#instellingen/telefoon`); await page.locator("#phoneApp summary", { hasText: "Kopie op deze telefoon" }).click();
  const blok = page.locator("#phoneApp details[open]"), dlg = page.locator("#kopieDlg"), zin = dlg.locator("[data-past]"), knop = dlg.locator("button.primary"), deel = (id: string) => dlg.locator(`[value=${id}]`);
  await expect(blok).toContainText("Zet eerst een schermvergrendeling"); await expect(blok.locator("[data-kopie=kies]")).toBeDisabled(); await beeld("kopie-uit");
  await zet({ slot: true }); await blok.locator("[data-kopie=kies]", { hasText: "Kopie aanzetten" }).click();

  // Vooraf ingevuld: alles behalve foto's, en hooguit de helft van wat er vrij is.
  await expect(zin).toHaveText("Samen 27 GB, en er past 25 GB. Je nieuwste bestanden gaan dan voor. Wil je alles, kies dan minder delen of meer ruimte.");
  await expect(deel("basis")).toBeDisabled(); await expect(deel("bijlagen")).toBeChecked(); await expect(deel("fotos")).not.toBeChecked(); await expect(dlg).toContainText("18 GB"); await beeld("kopie-kiezen");
  await dlg.locator("[name=max]").selectOption("0"); await expect(zin).toHaveText("Samen 27 GB. Er is 54 GB vrij voor de kopie.");
  await deel("fotos").check(); await expect(deel("klein")).toBeChecked(); await expect(deel("klein")).toBeDisabled(); await expect(zin).toHaveText("Samen 87 GB, en er past 54 GB. Je nieuwste bestanden gaan dan voor. Wil je alles, kies dan minder delen.");
  await deel("fotos").uncheck(); await deel("mail").uncheck(); await dlg.locator("[name=max]").selectOption(String(GB)); await expect(zin).toContainText("De kleinste kopie vraagt 1,2 GB, en er is 1 GB voor."); await expect(knop).toBeDisabled();
  await dlg.locator("[name=max]").selectOption(String(10 * GB)); await dlg.locator("[name=password]").fill("fout"); await knop.click(); await expect(dlg.locator("[role=alert]")).toHaveText("Controleer je wachtwoord en tweede inlogcode");
  await dlg.locator("summary").click(); await beeld("kopie-uitleg"); await dlg.locator("[name=password]").fill("goed"); await knop.click(); await expect(dlg).toBeHidden();
  expect(vragen.at(-1)).toEqual({ password: "goed", code: "", id: ID, naam: "Pixel 9", delen: "bijlagen,bestanden,klein", max: 10 * GB });
  expect(await gedaan()).toEqual(["aan", { db: "d".repeat(64), bestanden: "b".repeat(64), delen: "bijlagen,bestanden,klein", max: 10 * GB, week: false }]);

  await expect(blok).toContainText("De eerste keer ophalen begint zodra je telefoon op wifi zit"); await zet({ bezig: true, bestanden: 1204, totaal: 5600 }); await expect(blok).toContainText("1.204 van 5.600 bestanden");
  await zet({ bezig: false, er: true, heel: Date.now(), bytes: 9.8 * GB, bestanden: 5600, rest: 1840, restBytes: 12.4 * GB });
  await expect(blok).toContainText("9,8 GB van hooguit 10 GB"); await expect(blok).toContainText("1.840 oudere bestanden staan er niet in (12 GB)"); await beeld("kopie-stand");
  await blok.locator("[data-kopie=open]").click(); expect(await gedaan()).toEqual(["open"]);

  // Aanpassen kan zonder wachtwoord: de telefoon heeft zijn sleutel al.
  await blok.locator("[data-kopie=kies]", { hasText: "Aanpassen" }).click(); await expect(dlg.locator("[name=password]")).toHaveCount(0); await expect(dlg.locator("[name=max]")).toHaveValue(String(10 * GB));
  await dlg.locator("[name=max]").selectOption(String(25 * GB)); await dlg.locator("[name=week]").selectOption("ja"); await knop.click(); await expect(dlg).toBeHidden(); expect(await gedaan()).toEqual(["kies", { delen: "bijlagen,bestanden,klein", max: 25 * GB, week: true }]);
  await zet({ reden: "vol" }); await expect(blok).toContainText("Er is te weinig ruimte, zelfs voor de kleinste kopie");
  await blok.locator("[data-kopie=stop]").click(); await expect(blok.locator("[data-kopie=kies]", { hasText: "Kopie aanzetten" })).toBeVisible(); expect(await gedaan()).toEqual(["uit"]); expect(vragen.at(-1)).toBe("DELETE");
  expect(fouten).toEqual([]); await context.close();
});
