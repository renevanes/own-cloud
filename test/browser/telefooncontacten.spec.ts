import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";

const URL = ADRES, TOESTEL = "a1".repeat(8), GOOGLE = "com.google|rene@gmail.test";

test("contacten uit Google en andere accounts op de telefoon: aanzetten, kiezen, stand zien en weggegooide toch ophalen", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json(), kop = { authorization: `Bearer ${token}` };
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
  await context.addCookies([{ name: "session", value: token, url: URL }]);
  await context.addInitScript(([toestel, google]) => {
    const w = window as any, uit = { on: false, permitted: true, last: 0, count: 0 }, zeg = (denied = false) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag: "contactsIn", denied } }));
    w.bron = { on: false, gekozen: false, last: 0, count: 0, hierWeg: 0, error: null }; w.keuzes = []; w.mag = false; w.nu = 0;
    const lijst = [{ sleutel: google, soort: "google", naam: "rene@gmail.test", aantal: 412, aan: true, omgeving: 0 }, { sleutel: "|", soort: "telefoon", naam: "", aantal: 1, aan: true, omgeving: 0 }, { sleutel: "com.android.sim|SIM", soort: "sim", naam: "SIM", aantal: 9, aan: false, omgeving: 0 }];
    w.EigenPhone = {
      info: () => JSON.stringify({ version: "1.0", backgroundLogin: true, backup: { photos: false }, calendar: uit, contacts: uit, contactsIn: w.bron, notify: { all: true, permitted: true }, updates: { on: false, status: {} } }),
      set: (flag: string, on: boolean) => { if (flag !== "contactsIn") return; w.bron.on = on && w.mag; zeg(on && !w.mag); },
      contactBronnen: () => JSON.stringify({ permitted: true, gekozen: w.bron.gekozen, wissen: !!w.keuzes.at(-1)?.wissen, toestel, rekeningen: lijst.map((r) => { const k = w.keuzes.at(-1)?.aan.find((x: any) => x.sleutel === r.sleutel); return w.keuzes.length ? { ...r, aan: !!k, omgeving: k?.omgeving ?? 0 } : r; }) }),
      contactKeuze: (json: string) => { w.keuzes.push(JSON.parse(json)); w.bron.gekozen = true; zeg(); },
      syncNow: () => { w.nu++; },
    };
  }, [TOESTEL, GOOGLE]);
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const zet = (o: object) => page.evaluate((x) => { const w = window as any; Object.assign(w.bron, x); window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed" } })); }, o);
  const beeld = async (naam: string) => { if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/${naam}.png` }); };

  // Zolang ze er niet bij komen, wijst Contacten de weg.
  await page.goto(`${URL}/#contacten`); await page.locator("#tab-contacten > .van-telefoon a").click();
  const schakel = page.locator("label.switch", { has: page.locator("[data-flag=contactsIn]") }), dlg = page.locator("#bronnenDlg"), blok = page.locator("#phoneApp details[open]");
  await beeld("uit");
  await schakel.click(); await expect(page.locator("body")).toContainText("De app mag je contacten niet lezen"); await expect(page.locator("[data-flag=contactsIn]")).not.toBeChecked();
  await page.evaluate(() => { (window as any).mag = true; }); await schakel.click();

  // Net aangezet: meteen kiezen. Google staat al aan, de simkaart niet. Zonder omgevingen geen vraag daarover.
  await expect(dlg).toBeVisible(); await expect(dlg.locator("li label.check").first()).toContainText("rene@gmail.test · 412 contacten");
  expect(await dlg.locator("[data-bron]").evaluateAll((l) => l.map((x) => (x as HTMLInputElement).checked))).toEqual([true, true, false]); await expect(dlg.locator("[data-waar]")).toHaveCount(0);
  await beeld("kiezen"); await dlg.locator("summary").click(); await beeld("uitleg");
  await dlg.locator("[data-bron='0']").uncheck(); await dlg.locator("[data-bron='1']").uncheck(); await dlg.locator("button.primary").click(); await expect(dlg.locator("[role=alert]")).toContainText("Kies minstens één account");
  await dlg.locator("[data-bron='0']").check(); await dlg.locator("button.primary", { hasText: "Ophalen" }).click(); await expect(dlg).toBeHidden();
  expect(await page.evaluate(() => (window as any).keuzes)).toEqual([{ aan: [{ sleutel: GOOGLE, omgeving: 0 }], wissen: false }]);
  await expect(blok).toContainText("Bezig met ophalen");

  await zet({ last: Date.now(), count: 412, hierWeg: 2 }); await expect(blok).toContainText("412 contacten · bijgewerkt vandaag"); await expect(blok).toContainText("2 contacten heb je in je cloud weggegooid"); await beeld("stand");
  await blok.locator("[data-contactbron=nu]").click(); expect(await page.evaluate(() => (window as any).nu)).toBe(1);

  // Wat de telefoon stuurde en hier is weggegooid, komt na "Toch ophalen" weer mee.
  const contact = { sleutel: "s:1", hash: "0".repeat(16), naam: "Anna", details: {} }, pad = `${URL}/api/contacts/telefoon/${TOESTEL}`, stand = async () => (await (await request.get(pad, { headers: kop })).json());
  expect((await request.post(pad, { headers: kop, data: { rekening: GOOGLE, contacten: [contact] } })).ok()).toBeTruthy();
  const [{ id }] = await (await request.get(`${URL}/api/contacts`, { headers: kop })).json(); await request.delete(`${URL}/api/contacts/${id}`, { headers: kop }); expect((await stand()).hierWeg).toBe(1);
  await blok.locator("[data-contactbron=toch]").click(); await expect.poll(async () => (await stand()).hierWeg).toBe(0); await expect.poll(() => page.evaluate(() => (window as any).keuzes.length)).toBe(2);

  // Met omgevingen kies je per account waar nieuwe contacten komen; de andere keuze gaat ook mee.
  await request.post(`${URL}/api/omgevingen`, { headers: kop, data: { naam: "Bedrijf", soort: "bedrijf", kleur: "#2f6db3" } });
  await blok.locator("[data-contactbron=kies]").click(); await expect(dlg.locator("[data-waar='0']")).toBeVisible(); await expect(dlg.locator("[data-waar='1']")).toBeHidden();
  await dlg.locator("[data-waar='0']").selectOption({ label: "Bedrijf" }); await dlg.locator("[name=wissen]").selectOption("ja"); await beeld("omgeving"); await dlg.locator("button.primary", { hasText: "Opslaan" }).click();
  const laatste = await page.evaluate(() => (window as any).keuzes.at(-1)); expect(laatste.wissen).toBe(true); expect(laatste.aan[0].omgeving).toBeGreaterThan(0);

  await zet({ error: "Je cloud was niet bereikbaar" }); await expect(blok.locator(".warn")).toContainText("Je cloud was niet bereikbaar");
  expect(fouten).toEqual([]); await context.close();
});

test("wat alleen op de telefoon staat zie je bij Contacten, en uitzetten vraagt dan eerst of je het kwijt wilt", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json(), LET = "Bij 1 contact staat iets dat alleen op deze telefoon blijft en niet naar je cloud gaat: een website";
  const context = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await context.addCookies([{ name: "session", value: token, url: URL }]);
  await context.addInitScript((tekst) => {
    const w = window as any, uit = { on: false, permitted: true, last: 0, count: 0 };
    w.contacten = { on: true, permitted: true, last: Date.now(), count: 12, let: tekst, error: tekst };
    w.EigenPhone = {
      info: () => JSON.stringify({ version: "1.0", backgroundLogin: true, backup: { photos: false }, calendar: uit, contacts: w.contacten, notify: { all: true, permitted: true }, updates: { on: false, status: {} } }),
      set: (flag: string, on: boolean) => { if (flag === "contacts") w.contacten.on = on; window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag } })); },
    };
  }, LET);
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.goto(`${URL}/#instellingen/telefoon`);
  const blok = page.locator("#phoneApp details", { has: page.locator("[data-flag=contacts]") }), schakel = page.locator("label.switch", { has: page.locator("[data-flag=contacts]") });
  await blok.locator("summary").first().click();
  await expect(blok.locator(".phone-state.warn")).toHaveText(LET); await expect(blok).toContainText("12 contacten · bijgewerkt vandaag");
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/alleen-op-telefoon.png` });
  let vraag = ""; page.once("dialog", (d) => { vraag = d.message(); void d.dismiss(); });
  await schakel.click(); expect(vraag).toContain("een website"); await expect(page.locator("[data-flag=contacts]")).toBeChecked(); expect(await page.evaluate(() => (window as any).contacten.on)).toBe(true);
  page.once("dialog", (d) => void d.accept()); await schakel.click(); await expect.poll(() => page.evaluate(() => (window as any).contacten.on)).toBe(false);

  // Een echte fout staat ernaast, en zonder iets bijzonders vraagt uitzetten niets.
  const zet = (o: object) => page.evaluate((x) => { const w = window as any; Object.assign(w.contacten, x); window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed" } })); }, o);
  await zet({ on: true, error: "Je cloud was niet bereikbaar" }); await expect(blok.locator(".phone-state.warn")).toHaveText(["Je cloud was niet bereikbaar", LET]);
  await zet({ let: null, error: null }); await expect(blok.locator(".phone-state.warn")).toHaveCount(0); await schakel.click(); await expect.poll(() => page.evaluate(() => (window as any).contacten.on)).toBe(false);
  expect(fouten).toEqual([]); await context.close();
});
