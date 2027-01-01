/** Technisch beheer op de telefoon: de eigenaar geeft het en stopt het, en wie het doet regelt er de versie, de servers en de back-ups (web/features/techniek.js). */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";
import { naarRust } from "./toestel.js";
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 740 } });
const LANG = "Burgemeester van der Heijden-Oosterhuis en kinderen", nu = Date.now(), DAG = 864e5;
const login = async (page: Page, wie: string, woord: string) => { await page.context().clearCookies(); await page.goto("/"); await page.locator("#loginUser").fill(wie); await page.locator("#password").fill(woord); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); };
const beeld = async (page: Page, naam: string) => { if (process.env.BEELD) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.BEELD}/${naam}.png` }); } };
/** Net als schermlengte.spec.ts: op een gewone telefoon hooguit 1,3 scherm. */
const kort = async (page: Page) => { await page.setViewportSize({ width: 390, height: 780 }); expect(await schermen(page)).toBeLessThan(1.31); await page.setViewportSize({ width: 360, height: 740 }); };
const root = (page: Page) => page.locator('.settings-sec[data-sec="techniek"]'), alles = { herstart: true, hoofd: true, vernieuw: true, groter: true, weg: "De cloud heeft deze server nodig. Weghalen kan alleen de eigenaar." };
const server = (id: string, naam: string, meer = {}) => ({ id, naam, plek: "Scaleway Amsterdam", soort: "data", hoofd: false, eigen: false, stand: "goed", versie: "1.352", bedrag: 12.5, kan: alles, ...meer });
/** Een cloud waar van alles aan de hand is: zo vol wordt het scherm van een beheerder. */
const VOL = { soort: "eigen", leider: true, slaapt: false, herstart: true, stem: false, versie: { nu: "1.352", klaar: "1.353", komt: { versie: "1.353", om: nu + DAG }, mislukt: null, loopt: null, terug: [{ versie: "1.351", laatst: nu - DAG }] },
  mis: [{ id: "dns.mx", erg: true, titel: "Mail komt niet aan", uitleg: `Het adres mail.${"lang".repeat(8)}.test wijst naar een andere server.`, doe: "dns:publish", knop: "Herstel" }, ...["Certificaat", "Schijf", "Iets met mail"].map((titel, i) => ({ id: `x${i}`, erg: false, titel, uitleg: "Wat er precies is, ziet alleen de eigenaar." }))],
  vragen: [{ id: "vervangen:n2", titel: "Mag je cloud een server vervangen?", tekst: "De reserve geeft al een uur geen antwoord.", vanzelf: nu + DAG }], servers: [server("n1", "UpCloud Frankfurt", { hoofd: true }), server("n2", LANG, { stand: "stil" }), server("w1", "Hetzner Helsinki", { soort: "witness", kan: { herstart: true, vernieuw: true, weg: true } })],
  backup: { laatste: nu - 36e5, volgende: nu + DAG, plekken: 2, bezig: false, test: { at: nu - DAG, uit: "goed" }, test_loopt: false }, taken: [{ wat: "snapshot", sinds: nu - 6e4 }], gebeurd: [{ at: nu, niveau: "info", tekst: `Er kwam een server bij in ${LANG}` }] };
let token = "", sanne = 0;
test.beforeEach(async ({ request, page }) => {
  await page.addInitScript(volgLaden); ({ token } = await (await request.post("/__test/reset")).json()); const kop = { headers: { authorization: `Bearer ${token}` } };
  sanne = (await (await request.post("/api/users", { ...kop, data: { name: "Sanne <b>", localpart: "sanne", password: "sanne-password" } })).json()).user.id;
});

test("de eigenaar geeft het, kiest een grens en stopt het weer", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept()); const vak = root(page), dlg = page.locator("#techniekDlg");
  await login(page, "owner", "browser-test-password"); await page.goto("/#instellingen/mensen"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/techniek"]').click(); await expect(vak.locator("[data-kies]")).toBeVisible(); await beeld(page, "techniek-leeg");
  expect(await meetVenster(page, "[data-kies]")).toEqual([]); await vak.locator("[data-kies]").click(); await beeld(page, "techniek-kies"); const dag = new Date(nu + 60 * DAG).toISOString().slice(0, 10); await dlg.locator("[name=tot]").fill(dag); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden();
  await expect(vak.locator("[data-stop]")).toBeVisible(); await expect(vak).toContainText("Sanne <b>"); await expect(vak).toContainText("Heeft nog geen tweede inlogstap"); await beeld(page, "techniek-gekozen");
  await vak.locator("summary", { hasText: "Wat het extra mag kosten" }).click(); await vak.locator("[data-grens]").selectOption("25"); await expect(vak.locator("[role=status]")).toHaveText("Opgeslagen."); await beeld(page, "techniek-grens");
  await vak.locator("summary", { hasText: "Eigen kluis" }).click(); await expect(vak.locator("[data-kluis]")).not.toBeChecked(); await vak.locator("[data-kluis]").check(); await expect(vak.locator("[role=status]")).toContainText("eigen kluis"); await beeld(page, "techniek-kluis");
  const stand = await (await request.get("/api/techniek", { headers: { authorization: `Bearer ${token}` } })).json(); expect(stand.grens.bedrag).toBe(25); expect(stand.kluis.aan).toBe(true); expect(new Date(stand.wie[0].tot).getHours()).toBe(23);
  await kort(page); expect(await page.evaluate(meet)).toEqual([]);
  await vak.locator("[data-kluis]").uncheck(); await expect(vak.locator("[role=status]")).toContainText("niet meer");
  await vak.locator("[data-stop]").click(); await expect(vak.locator("[data-stop]")).toHaveCount(0); expect(errors).toEqual([]);
  await naarRust(page, "instellingen/logboek"); await expect(page.locator('.settings-sec[data-sec="logboek"]')).toContainText("Owner wijzigde wat het technisch beheer extra mag kosten");
});

test("de beheerder ziet wat er aandacht vraagt en doet er iets aan", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept()); const vak = root(page), dlg = page.locator("#techniekDlg"), gedaan: any[] = [];
  expect((await request.put("/api/techniek", { headers: { authorization: `Bearer ${token}` }, data: { wie: sanne, tot: nu + 90 * DAG } })).ok()).toBe(true); await login(page, "sanne", "sanne-password");
  // Zonder tweede inlogstap: alleen kijken. Deze cloud draait op één losse server.
  await page.goto("/#instellingen/ik"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/techniek"]').click(); await expect(vak.locator('a[href="#instellingen/beveiliging"]')).toBeVisible(); await expect(vak.locator("[data-doe]:not([disabled])")).toHaveCount(0); await beeld(page, "techniek-stap");
  // Bij de mensen, de aanbieders en Rechten komt een beheerder niet.
  for (const dicht of ["gebruikers", "clouds", "rechten"]) { await naarRust(page, `instellingen/${dicht}`); await expect(page.locator(`.settings-sec[data-sec="${dicht}"]`)).toBeHidden(); }

  const zelf = await page.evaluate(async () => (await fetch("/api/techniek")).json()); expect([zelf.mag, zelf.stap, zelf.wie]).toEqual([true, false, undefined]);
  await page.context().route("**/api/techniek", (r) => r.fulfill({ json: { ...zelf, stap: true } }));
  await page.context().route("**/api/techniek/beheer", (r) => r.fulfill({ json: VOL }));
  await page.context().route("**/api/techniek/doe", (r) => { const b = r.request().postDataJSON(); gedaan.push(b); return b.wat === "weg" ? r.fulfill({ status: 409, json: { error: "De cloud heeft deze server nodig." } }) : r.fulfill({ json: { ok: true, bericht: "Het gebeurt nu." } }); });
  await page.context().route("**/api/techniek/groter/n1", (r) => r.fulfill({ json: { naam: "UpCloud Frankfurt", nu: { bedrag: 12.5 }, vrij: 10, keuzes: [{ size: "m", schijf: null, cpus: 4, ram: 8, bedrag: 20, erbij: 7.5 }, { size: "l", schijf: null, cpus: 8, ram: 16, bedrag: 40, erbij: 27.5 }] } }));
  await page.context().route("**/api/techniek/erbij/*", (r) => r.fulfill({ json: { plek: "Hetzner Helsinki", bedrag: r.request().url().endsWith("data") ? 14 : 4, vrij: 10 } }));
  await naarRust(page, "instellingen/techniek"); await expect(vak).toContainText("Mail komt niet aan"); await beeld(page, "techniek-beheer"); await kort(page); expect(await page.evaluate(meet)).toEqual([]);
  for (const v of ["[data-server=n1]", "[data-server=n1] >> #techniekDlg [data-kan=groter]", "[data-server=n2]", "[data-erbij]"]) expect(await meetVenster(page, v), v).toEqual([]);

  const open = (kop: string) => vak.locator("details:not([open]) > summary", { hasText: kop }).click(); await naarRust(page, "instellingen/mensen"); await naarRust(page, "instellingen/techniek");
  await vak.locator('[data-doe="vraag-ja"]').click(); await expect(vak.locator("[role=status]")).toHaveText("Het gebeurt nu."); await vak.locator('[data-doe="dns:publish"]').click(); await expect.poll(() => gedaan.length).toBe(2);
  await open("Servers"); await beeld(page, "techniek-servers"); await vak.locator("[data-server=n1]").click(); await expect(dlg.locator("[data-kan=weg]")).toBeDisabled(); await beeld(page, "techniek-server");
  await dlg.locator("[data-kan=groter]").click(); await expect(dlg.locator("[name=keus]").nth(1)).toBeDisabled(); await beeld(page, "techniek-groter"); await dlg.locator("[name=keus]").first().check(); await dlg.getByRole("button", { name: "Groter maken" }).click(); await expect(dlg).toBeHidden();
  // Wat niet lukt staat in het venster, en dat blijft open.
  await vak.locator("[data-server=w1]").click(); await dlg.locator("[data-kan=weg]").click(); await expect(dlg.locator(".error")).toHaveText("De cloud heeft deze server nodig."); await dlg.locator("[data-close]").click();
  await vak.locator("[data-erbij]").click(); await expect(dlg.locator("[data-plek]")).toContainText("De eigenaar kan het wel"); await expect(dlg.locator("button.primary")).toBeDisabled(); await dlg.locator("[name=soort]").selectOption("witness"); await beeld(page, "techniek-erbij"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();
  expect(gedaan).toEqual([{ wat: "vraag-ja", vraag: "vervangen:n2" }, { wat: "dns:publish" }, { wat: "groter", server: "n1", size: "m", schijf: null, bedrag: 20 }, { wat: "weg", server: "w1" }, { wat: "erbij", soort: "witness", bedrag: 4 }]); expect(errors).toEqual([]);
});
