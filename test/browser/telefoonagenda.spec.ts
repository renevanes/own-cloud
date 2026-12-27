import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";

const URL = ADRES, TOESTEL = "c3".repeat(8);

test("agenda's van Google op de telefoon: aanzetten, kiezen, binnen, en overnemen", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json(), kop = { authorization: `Bearer ${token}` };
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
  await context.addCookies([{ name: "session", value: token, url: URL }]);
  await context.addInitScript((toestel) => {
    const w = window as any, uit = { on: false, permitted: true, last: 0, count: 0 }, zeg = (denied = false) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag: "calendarIn", denied } }));
    w.bron = { on: false, last: 0, agendas: 0, count: 0, error: null }; w.mag = false; w.nu = 0;
    w.EigenPhone = {
      info: () => JSON.stringify({ version: "1.0", backgroundLogin: true, backup: { photos: false }, calendar: uit, calendarIn: w.bron, contacts: uit, notify: { all: true, permitted: true }, updates: { on: false, status: {} } }),
      set: (flag: string, on: boolean) => { if (flag !== "calendarIn") return; w.bron.on = on && w.mag; zeg(on && !w.mag); },
      agendaBronnen: () => JSON.stringify({ permitted: true, toestel, agendas: [{ extern: "com.google|rene@gmail.test", naam: "rene@gmail.test", kleur: "#0078d4", eigen: true, voorstel: true }, { extern: "com.google|club", naam: "Voetbalclub", eigen: false, voorstel: true }, { extern: "com.google|nl#holiday", naam: "Feestdagen in Nederland", eigen: false, voorstel: false }] }),
      syncNow: () => { w.nu++; },
    };
  }, TOESTEL);
  const page = await context.newPage(), fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => void d.accept());
  const zet = (o: object) => page.evaluate((x) => { const w = window as any; Object.assign(w.bron, x); window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed" } })); }, o);
  const beeld = async (naam: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/tagenda-${naam}.png` }); } };
  const naarCloud = async (pad = "", data?: object) => { const r = await request[data ? "post" : "get"](`${URL}/api/bijhouden/telefoon/${TOESTEL}${pad}`, { headers: kop, ...(data ? { data } : {}) }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  /** Wat de app doet nadat er gekozen is. */
  const stuur = async (id: number, titel: string) => {
    const dag = new Date(Date.now() + 864e5).toISOString().slice(0, 10).replace(/-/g, ""), ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:a", `DTSTART:${dag}T100000Z`, `DTEND:${dag}T110000Z`, `SUMMARY:${titel}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    await naarCloud(`/${id}`, { afspraken: [{ id: "a", versie: "1".repeat(16), ics }] }); await naarCloud(`/${id}/klaar`, { ids: ["a"], merk: "2".repeat(16) });
  };

  // Vanaf het overzicht bij Google: agenda's gaan via de telefoon.
  await page.goto(`${URL}/#instellingen/vandaan`); await page.locator("[data-van=google]").click(); await page.locator("#vandaanDlg [data-wat]", { hasText: "Agenda's" }).click(); await expect(page).toHaveURL(/#instellingen\/telefoon$/);
  await page.locator("#phoneApp summary", { hasText: "Agenda" }).click();
  const schakel = page.locator("label.switch", { has: page.locator("[data-flag=calendarIn]") }), dlg = page.locator("#bijhoudenDlg"), blok = page.locator("#phoneApp details[open]"); await beeld("uit");
  await schakel.click(); await expect(page.locator("body")).toContainText("De app mag je agenda niet lezen"); await expect(page.locator("[data-flag=calendarIn]")).not.toBeChecked();
  await page.evaluate(() => { (window as any).mag = true; }); await schakel.click();
  await expect(dlg.locator("[name=plek]")).toHaveCount(3); expect(await dlg.locator("[name=plek]").evaluateAll((l) => l.map((x) => (x as HTMLInputElement).checked))).toEqual([true, false, true]); await expect(dlg.locator("[name=wissen]")).toHaveCount(0); await beeld("kiezen");
  await dlg.locator("summary").click(); await beeld("uitleg"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); expect(await page.evaluate(() => (window as any).nu)).toBe(1);

  const { agendas } = await naarCloud("", { agendas: JSON.parse(await page.evaluate(() => (window as any).EigenPhone.agendaBronnen())).agendas }); expect(agendas).toHaveLength(2);
  await stuur(agendas[0].id, "Tandarts"); await zet({ last: Date.now(), agendas: 2, count: 7 }); await expect(blok).toContainText("7 afspraken · bijgewerkt vandaag"); await beeld("stand");
  await blok.locator("[data-agendabron=nu]").click(); expect(await page.evaluate(() => (window as any).nu)).toBe(2);
  await zet({ error: "Je cloud was niet bereikbaar" }); await expect(blok.locator(".warn")).toContainText("Je cloud was niet bereikbaar");

  // Ook op een computer te zien en te wijzigen.
  await page.goto(`${URL}/#instellingen/bijhouden`); const scherm = page.locator('.settings-sec[data-sec="bijhouden"]'); await expect(scherm).toContainText("Je telefoon"); await expect(scherm).toContainText("De app op je telefoon haalt het op."); await expect(scherm.locator("[data-nu]")).toHaveCount(0); await beeld("scherm");
  await scherm.locator("[data-lijst]").click(); await dlg.locator("[data-plek]", { hasText: "rene@gmail.test" }).click(); await dlg.locator("[data-overnemen]").click(); await expect(page.locator("body")).toContainText("Wordt je eigen agenda zodra je telefoon alles nog één keer stuurt");
  // Het sluiten van een venster gaat een stap terug; ververs je precies dan, dan blijft het laden hangen.
  await page.waitForFunction(() => !history.state?.venster); await stuur(agendas[0].id, "Tandarts"); await page.reload(); await expect(scherm.locator("[data-kies]")).toContainText("1 agenda");
  await page.goto(`${URL}/#agenda`); await expect(page.getByText("Tandarts").first()).toBeVisible({ timeout: 15_000 });
  expect(fouten).toEqual([]); await context.close();
});
