import { test, expect, type Page } from "@playwright/test";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";
import { schermen } from "../helpers/hoogte.js";
import { ADRES } from "./adres.js";
import { inTaal, naarRust } from "./toestel.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

const fouten: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => fouten.push(e.message)); await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const stuur = (page: Page, method: string, url: string, body?: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, ...(b ? { headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const beeld = async (page: Page, naam: string, kort = false) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${naam} past in de breedte`).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/apparaten-${naam}.png`, animations: "disabled" });
  if (kort) expect(await schermen(page), `${naam} is niet te lang`).toBeLessThanOrEqual(1.35);
};
const TELEFOON = { viewport: { width: 390, height: 780 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam", deviceScaleFactor: 2 }, over = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

test("apparaten: erbij zetten, geven, melden dat iets stuk is en weer innemen", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 1280, height: 860 }); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" });
  for (const [name, localpart] of [["Sanne <b>", "sanne"], ["Tim", "tim"]]) await stuur(page, "POST", "/api/users", { name, localpart, password: `${localpart}-password`, invite: false });
  await page.goto("/#deel/apparaten"); await page.reload(); const vak = page.locator("[data-deel=apparaten]"), dlg = page.locator("#apparatenDlg"), form = vak.locator("#apForm"); await expect(vak).toContainText("Zet hier alles waar iemand voor moet zorgen"); await beeld(page, "begin");

  // Zelf invullen; wie het krijgt ziet het bij Van mij.
  await vak.getByRole("button", { name: "Zelf invullen" }).click(); await form.locator("[name=naam]").fill("Laptop 14"); await form.locator("[name=model]").fill("ThinkPad T14"); await expect(form.locator("[name=bij]")).toBeVisible(); await form.locator("[name=wie]").selectOption({ label: "Sanne <b>" }); await expect(form.locator("[name=bij]")).toBeHidden();
  await form.getByText("Nummers, aankoop en garantie").click(); await form.locator("[name=serie]").fill("PF-3X7K2"); await form.locator("[name=garantie]").fill(over(12)); await form.locator("[name=prijs]").fill("tien"); await beeld(page, "nieuw"); await form.locator("button.primary").click(); await expect(form.locator(".error")).toHaveText("Vul de prijs in als 899,00"); await form.locator("[name=prijs]").fill("1.249,50"); await form.locator("button.primary").click();
  await expect(vak.locator(".ap-stand")).toContainText("Is bij Sanne <b>"); await expect(vak.locator(".ap-stand")).toContainText("De garantie loopt af op"); await expect(vak.locator(".ap-feiten")).toContainText("1.249,50"); await beeld(page, "een");

  // Een lijst uit Excel: eerst zien, dan pas erbij.
  await page.goto("/#deel/apparaten/instellen"); const kiezer = page.waitForEvent("filechooser"); await vak.getByRole("button", { name: /Een lijst uit Excel/ }).click(); await (await kiezer).setFiles({ name: "lijst.csv", mimeType: "text/csv", buffer: Buffer.from("Naam;Soort;Serienummer;Gebruiker;Plek;Status\r\nPrinter hal;Printer;PR-1;;Hal;In gebruik\r\nTelefoon 3;Telefoon;TL-3;;;Voorraad\r\nSleutel achterdeur;Sleutel;;Tim;;In gebruik\r\nLaptop 14;Laptop;PF-3X7K2;;;\r\n") });
  await expect(dlg).toContainText("3 apparaten gevonden"); await expect(dlg).toContainText("1 apparaat staat al op de lijst"); await beeld(page, "inlezen"); await dlg.locator("button.primary").click(); await vensterDicht(page); await expect(vak.locator(".file-row")).toHaveCount(4); await beeld(page, "alles");
  await vak.getByRole("searchbox").fill("achterdeur"); await expect(vak.locator(".file-row")).toHaveCount(1); await vak.getByRole("searchbox").fill(""); await expect(vak.locator(".file-row")).toHaveCount(4); await vak.locator("[data-zeef=voorraad]").click(); await expect(vak.locator(".file-row")).toHaveCount(1); await vak.locator("[data-zeef=let]").click(); await expect(vak.locator(".file-row")).toContainText("Laptop 14");

  // Sanne ziet haar eigen laptop en meldt dat er iets mee is; het ticket hangt eraan.
  const sanne = await (await browser.newContext(TELEFOON)).newPage(), haar = sanne.locator("[data-deel=apparaten]"); await login(sanne, "sanne"); await sanne.goto("/#deel/apparaten"); await sanne.reload(); await expect(haar.locator(".file-row")).toHaveCount(1); await expect(haar.locator(".ds-delen")).toBeHidden(); await expect(haar.locator(".ap-erbij")).toBeHidden(); await beeld(sanne, "vanmij", true);
  await haar.locator(".file-row").click(); await expect(haar.locator(".ap-stand")).toContainText("Jij hebt dit"); await expect(haar.locator(".ap-toon")).not.toContainText("1.249,50"); await beeld(sanne, "vanmij-een", true); await haar.getByRole("button", { name: "Er is iets mee" }).click();
  const melding = sanne.locator("[data-deel=tickets] #tkForm"); await expect(melding).toContainText("Laptop 14"); await melding.locator("[name=titel]").fill("Het scherm flikkert"); await beeld(sanne, "melden"); await melding.locator("button.primary").click(); await expect(sanne.locator("[data-deel=tickets] .tk-toon")).toContainText("Laptop 14"); await sanne.goto("/#deel/apparaten"); await haar.locator(".file-row").click(); await expect(haar.locator(".ap-toon")).toContainText("Het scherm flikkert");
  // De printer is van iedereen: via het etiket kom je erbij, en je ziet alleen naam en plek.
  const { items } = await stuur(page, "GET", "/api/apparaten?van=alles&q=printer"); await sanne.goto(`/#deel/apparaten/${items[0].id}`); await expect(haar.locator(".ap-toon")).toContainText("Hal"); await expect(haar.locator(".ap-toon")).not.toContainText("PR-1"); await beeld(sanne, "kort", true);

  // De eigenaar op de telefoon: wegbrengen, terug, aan Tim geven, een etiket, en het verloop.
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#deel/apparaten/alles"); await vak.locator("[data-zeef='']").click(); await beeld(page, "alles-telefoon", true); await vak.locator(".file-row", { hasText: "Laptop 14" }).click(); await expect(vak.locator(".ap-toon")).toContainText("Het scherm flikkert"); await beeld(page, "een-telefoon", true); await vak.getByText("Meer doen").click();
  await vak.getByRole("button", { name: "Etiket met een code" }).click(); await expect(dlg.locator("img")).toHaveJSProperty("complete", true); expect(await dlg.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0); await beeld(page, "etiket"); await page.keyboard.press("Escape"); await vensterDicht(page);
  await vak.getByRole("button", { name: "Wegbrengen voor reparatie" }).click(); await dlg.locator("[name=reden]").fill("Nieuw scherm"); await dlg.locator("button.primary").click(); await vensterDicht(page); await expect(vak.locator(".ap-stand")).toContainText("Is in reparatie"); await vak.getByRole("button", { name: "Terug van reparatie" }).click(); await expect(vak.locator(".ap-stand")).toContainText("Is bij Sanne <b>");
  await vak.getByRole("button", { name: "Aan iemand anders geven" }).click(); await beeld(page, "geven"); await dlg.getByLabel("Tim").check(); await dlg.locator("button.primary").click(); await vensterDicht(page); await expect(vak.locator(".ap-stand")).toContainText("Is bij Tim"); await vak.getByText("Wat ermee gebeurde").click(); await expect(vak.locator(".ap-verloop")).toContainText("brengt het weg voor reparatie: Nieuw scherm");
  await vak.getByRole("button", { name: "Is terug, op voorraad" }).click(); await expect(vak.locator(".ap-stand")).toContainText("Ligt op voorraad"); await sanne.goto("/#deel/apparaten"); await expect(haar).toContainText("Er staat nog geen apparaat op jouw naam"); await sanne.context().close(); expect(fouten).toEqual([]);
});

test("apparaten: Van mij opent ook als er niets op jouw naam staat, wie snel verder tikt blijft waar hij is, en in het Engels blijft de app te vinden", async ({ page, request }) => {
  await page.addInitScript(volgLaden); await request.post("/__test/reset"); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" }); await stuur(page, "POST", "/api/apparaten", { naam: "Printer hal", soort: "printer", plek: "Hal", user_id: null, stand: "gebruik" });
  await page.goto("/#deel/apparaten"); await page.reload(); const vak = page.locator("[data-deel=apparaten]"), deel = (naam: string) => vak.locator(".ds-delen a", { hasText: naam }); await expect(vak.locator(".file-row")).toHaveCount(1); await expect(deel("Alle apparaten")).toHaveAttribute("aria-current", "page");
  await deel("Van mij").click(); await expect(vak).toContainText("Er staat nog geen apparaat op jouw naam"); await expect(deel("Van mij")).toHaveAttribute("aria-current", "page"); await deel("Alle apparaten").click(); await expect(vak.locator(".file-row")).toHaveCount(1);
  // De cloud antwoordt traag, en je bent al ergens anders.
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 }).toBe(true);
  let laat = () => {}, gevraagd = () => {}; const straks = new Promise<void>((r) => { laat = r; }), vraag = new Promise<void>((r) => { gevraagd = r; }), adres = "**/api/apparaten/stand";
  await naarRust(page, "#agenda"); await page.context().route(adres, async (r) => { gevraagd(); await straks; await r.fallback(); }); await page.evaluate(() => { location.hash = "#deel/apparaten"; }); await vraag; await page.evaluate(() => { location.hash = "#notities"; }); await expect(page.locator("#tab-notities")).toBeVisible();
  laat(); await page.evaluate(() => (window as any).stil()); expect(await page.evaluate(() => location.hash)).toBe("#notities"); await page.context().unroute(adres);
  // Soort gebruik leest opnieuw welke apps aan staan. In het Engels is de naam van deze app ook een gewoon woord.
  const en = await inTaal(page, "en"); await naarRust(en, "#instellingen/gebruik"); await expect(en.locator(".settings-sec[data-sec=gebruik] [value=bedrijf]")).toBeChecked(); await en.evaluate(() => { location.hash = "#deel/apparaten"; }); await expect(en.locator("[data-deel=apparaten] .file-row")).toHaveCount(1); await en.context().close();
});

test("apparaten: alles past op een smalle telefoon, ook met lange namen en in het Engels", async ({ browser, request }) => {
  test.setTimeout(120_000); expect((await request.post("/__test/reset")).ok()).toBeTruthy(); const LANG = "Burgemeester van der Heijden-Oosterhuis", fout: string[] = [];
  const nieuw = async (wie?: string) => { const p = await (await browser.newContext({ baseURL: ADRES, viewport: { width: 320, height: 640 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam" })).newPage(); await p.addInitScript(volgLaden); await login(p, wie); return p; };
  const baas = await nieuw(); await stuur(baas, "PUT", "/api/gebruik", { soort: "bedrijf" }); const { user } = await stuur(baas, "POST", "/api/users", { name: LANG, localpart: "lang", password: "lang-password", invite: false }), ander = await nieuw("lang");
  const maak = async (b: object) => (await stuur(baas, "POST", "/api/apparaten", { naam: `De laptop van ${LANG}`, model: "Zakelijke werkplekcomputer met dockingstation", serie: "PF".repeat(20), nummer: "NUMMER".repeat(6), plek: `Kantoor van ${LANG}`, winkel: LANG, prijs: 123_456_789, gekocht: over(-400), garantie: over(9), beveiligd: "nee", updates: "ja", notitie: "lang".repeat(40), ...b })).id as number;
  const a = await maak({ soort: "laptop", user_id: user.id, stand: "gebruik" }), b = await maak({ soort: "printer", bij: LANG, stand: "gebruik" }), c = await maak({ soort: "telefoon", stand: "voorraad" }), d = await maak({ soort: "auto", stand: "weg", garantie: over(-3) });
  await stuur(baas, "PATCH", `/api/apparaten/${a}`, { stand: "reparatie", reden: `Door ${LANG} laten vallen` }); await stuur(baas, "PATCH", `/api/apparaten/${b}`, { plek: LANG }); await stuur(ander, "POST", "/api/tickets", { titel: `Het toetsenbord van ${LANG} hapert`, soort: "storing", dingen: [{ soort: "apparaten", id: String(a) }] });
  for (let i = 0; i < 8; i++) await maak({ naam: `Reserve ${i} van ${LANG}`, soort: "scherm", stand: "voorraad" });
  for (const taal of ["nl", "en"]) for (const [wiens, delen] of [[baas, ["", "alles", "nieuw", "instellen", a, b, c, d, `${a}/wijzig`]], [ander, ["", a, b]]] as [Page, (string | number)[]][]) {
    const p = taal === "nl" ? wiens : await inTaal(wiens, taal), wie = wiens === baas ? "baas" : "ander";
    for (const deel of delen) {
      await p.goto(`/#deel/apparaten/${deel}`); await p.reload(); await expect(p.locator("[data-deel=apparaten] .ds-vak > *").first()).toBeVisible(); await p.evaluate(() => document.querySelectorAll<HTMLDetailsElement>("[data-deel=apparaten] details").forEach((x) => { x.open = true; }));
      if (process.env.SCHERM) await p.screenshot({ path: `${process.env.SCHERM}/ap-${taal}-${wie}-${delen.indexOf(deel)}.png` }); for (const f of await p.evaluate(meet) as string[]) fout.push(`${taal} ${deel} ${wie}: ${f}`);
      const vensters = wie === "ander" ? [] : deel === "instellen" ? ["overnemen", "hoe"] : deel === a ? ["geef", "etiket", "weg", "wis"] : deel === b ? ["reparatie"] : [];
      for (const knop of vensters) for (const f of await meetVenster(p, `[data-deel=apparaten] [data-doe=${knop}]`)) fout.push(`${taal} ${knop}: ${f}`);
    }
    if (p !== wiens) await p.context().close();
  }
  await baas.close(); await ander.close(); expect(fout).toEqual([]);
});
