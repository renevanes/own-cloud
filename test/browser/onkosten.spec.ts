import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { ADRES } from "./adres.js";
import { inTaal } from "./toestel.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

const fouten: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => fouten.push(e.message)); await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const stuur = (page: Page, method: string, url: string, body: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const beeld = async (page: Page, naam: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${naam} past in de breedte`).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/onkosten-${naam}.png`, animations: "disabled" });
};
const bon = "Bouwmarkt Jansen B.V.\nDorpsstraat 1\nDatum: 12-03-2026\nVerf 45,37\nTotaal € 45,37\nBtw 21% € 7,87\n";

test("onkosten: een bon en een rit indienen, goedkeuren, afwijzen en overmaken", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 860 }); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" }); await stuur(page, "PUT", "/api/onkosten/regels", { bonVanaf: 1000 });
  await stuur(page, "POST", "/api/users", { name: "Sanne <b>", localpart: "sanne", password: "sanne-password", invite: false });
  const sanne = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne");
  await sanne.goto("/#deel/onkosten"); await sanne.reload(); const haar = sanne.locator("[data-deel=onkosten]"), sdlg = sanne.locator("#onkostenDlg"), form = haar.locator("#okForm");
  await expect(haar).toContainText("Maak een foto van de bon"); await expect(haar.locator(".ds-delen")).toBeHidden(); await beeld(sanne, "leeg"); await haar.getByRole("button", { name: "Hoe werkt dit?" }).click(); await expect(sdlg).toContainText("kijkt ernaar"); await beeld(sanne, "uitleg"); await sanne.keyboard.press("Escape");

  // Een bon van dit apparaat: het bedrag en de dag staan er al.
  await haar.locator("[data-doe=erbij]").click(); await beeld(sanne, "indienen"); await sdlg.locator("[data-bij=km]").waitFor(); await sanne.keyboard.press("Escape");
  const pdf = await sanne.evaluate(async (t) => { const fd = new FormData(); fd.append("file", new File([t], "bon verf.txt", { type: "text/plain" })); return (await (await fetch("/api/bestanden/upload", { method: "POST", body: fd })).json())[0].id as number; }, bon);
  await haar.locator("[data-doe=erbij]").click(); await sdlg.locator("[data-bij=cloud]").click(); await sanne.locator("dialog[open]").getByRole("checkbox", { name: "bon verf.txt" }).check(); await sanne.locator("dialog[open] [data-klaar]").click();
  await expect(form.locator("[name=bedrag]")).toHaveValue("45,37"); await expect(form.locator("[name=btw]")).toHaveValue("7,87"); await expect(form.locator("[name=datum]")).toHaveValue("2026-03-12"); await expect(form.locator("[name=winkel]")).toHaveValue("Bouwmarkt Jansen"); expect(pdf).toBeGreaterThan(0); await beeld(sanne, "bon");
  await form.locator("[name=omschrijving]").fill("Verf voor de gevel"); await form.locator("[name=categorie]").selectOption("inkoop"); await expect.poll(async () => (await (await sanne.request.get("/api/onkosten")).json()).items[0].categorie).toBe("inkoop"); // bewaart zelf
  await form.locator("button.primary").click(); await expect(sanne.locator("#melding")).toContainText("Ingediend bij"); await expect(haar.locator(".file-list")).toContainText("Wacht op een antwoord");

  // Een rit: heen en terug rekent mee.
  await haar.locator(".ok-erbij").click(); await sdlg.locator("[data-bij=km]").click(); await form.locator("[name=naar]").fill("Utrecht"); await form.locator("[name=van]").fill("Amersfoort"); await form.locator("[name=km]").fill("32,5"); await expect(form.locator(".ok-som")).toContainText("8,13"); await form.locator("[name=retour]").check(); await expect(form.locator(".ok-som")).toContainText("65 km keer"); await beeld(sanne, "rit");
  await form.locator("button.primary").click(); await expect(form.locator(".error")).toContainText("Vul in waar het voor was"); await form.locator("[name=omschrijving]").fill("Overleg bij de klant"); await form.locator("button.primary").click(); await expect(haar.locator(".file-list li")).toHaveCount(2);
  // Zonder bon boven de grens van de eigenaar kan niet.
  await haar.locator(".ok-erbij").click(); await sdlg.locator("[data-bij=zonder]").click(); await form.locator("[name=bedrag]").fill("12"); await form.locator("[name=winkel]").fill("Kiosk"); await form.locator("[name=omschrijving]").fill("Water"); await form.locator("button.primary").click(); await expect(form.locator(".error")).toContainText("is een bon nodig"); await form.locator("[data-doe=alsnog]").click(); await expect(sdlg).toContainText("Bon toevoegen"); await sanne.keyboard.press("Escape");
  await form.locator("[name=bedrag]").fill("3,50"); await form.locator("button.primary").click(); await expect(haar.locator(".file-list li")).toHaveCount(3); await beeld(sanne, "lijst");
  await haar.locator(".ds-tandwiel").click(); await sdlg.locator("[name=iban]").fill("NL91 ABNA 0417 1643 00"); await sdlg.locator("[name=naam]").fill("S. de Vries"); await expect(sdlg.locator("[name=km]")).toHaveCount(0); await beeld(sanne, "tandwiel"); await sdlg.locator("button.primary").click(); await expect(sdlg).toBeHidden();

  // De eigenaar beslist, op de computer.
  await page.goto("/#deel/onkosten/beslissen"); await page.reload(); const vak = page.locator("[data-deel=onkosten]"), dlg = page.locator("#onkostenDlg"); await expect(vak.locator(".ok-tel").first()).toHaveText("3"); await expect(vak.locator(".file-list li")).toHaveCount(3); await expect(vak).toContainText("Sanne <b>"); await beeld(page, "goedkeuren");
  await vak.locator(".file-list a", { hasText: "Bouwmarkt" }).click(); await expect(vak.locator(".ok-bedrag")).toContainText("45,37"); await beeld(page, "beslissen"); await vak.locator("[data-doe=bon]").click(); await expect(page.locator("#fileViewer")).toContainText("Dorpsstraat 1"); await page.keyboard.press("Escape"); await vensterDicht(page);
  await vak.locator("[data-doe=goed]").click(); await expect(page.locator("#melding")).toContainText("Goedgekeurd"); await vak.locator("[data-doe=nee]").click(); await dlg.locator("[name=reden]").fill("Zet erbij welke klant"); await beeld(page, "afwijzen"); await dlg.locator("button.primary").click(); await vak.locator("[data-doe=goed]").click();
  await expect(vak).toContainText("Er wacht niets op je."); await vak.locator("summary", { hasText: "Eerder beslist" }).click(); await expect(vak.locator("details .file-list li")).toHaveCount(3);

  // Overmaken, en zien wat er nog openstaat.
  await vak.locator(".ds-delen a", { hasText: "Uitbetalen" }).click(); await vak.locator(".file-list a[href*=\"uitbetalen/\"]").click(); await expect(vak).toContainText("NL91 ABNA 0417 1643 00"); await expect(vak.locator(".ok-over img")).toBeVisible(); await expect.poll(() => vak.locator(".ok-over img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(50); await beeld(page, "uitbetalen");
  await sanne.bringToFront(); await sanne.goto("/#deel/onkosten"); await sanne.reload(); await expect(haar.locator(".ok-krijgt")).toContainText("terug"); await expect(haar.locator(".ok-nu")).toContainText("Niet goedgekeurd"); await beeld(sanne, "terug");
  await haar.locator(".ok-nu").click(); await expect(form.locator(".ok-let")).toContainText("Zet erbij welke klant"); await beeld(sanne, "verbeteren"); await form.locator("[name=project]").fill("De Wit"); await form.locator("button.primary").click(); await expect(haar.locator(".ok-nu")).toHaveCount(0);
  await page.bringToFront(); await vak.locator("#okBetaal button").click(); await expect(page.locator("#melding")).toContainText("op betaald gezet"); await expect(vak).toContainText("Iedereen heeft het geld terug."); await vak.locator("summary", { hasText: "Eerder uitbetaald" }).click(); await beeld(page, "betaald");
  await vak.locator(".ds-tandwiel").click(); await expect(dlg.locator("[name=km]")).toHaveValue("0,25"); await expect(dlg.locator("[name=bon]")).toHaveValue("10,00"); await beeld(page, "regels"); await dlg.locator("[name=km]").fill("0,30"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); expect((await (await page.request.get("/api/onkosten")).json()).regels.km).toBe(30);
  await sanne.close(); expect(fouten).toEqual([]);
});

test("onkosten: vanuit Bestanden, en op een kleine telefoon als eigenaar", async ({ page, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 360, height: 740 }); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" });
  await page.evaluate(async () => { const c = document.createElement("canvas"); c.width = c.height = 40; const b = await new Promise<Blob>((k) => c.toBlob((x) => k(x!), "image/png")), fd = new FormData(); fd.append("file", new File([b], "kaartje.png", { type: "image/png" })); await fetch("/api/bestanden/upload", { method: "POST", body: fd }); });
  await page.goto("/#bestanden"); await page.reload(); await page.locator("#fileList [data-more]").first().click(); await page.locator("[data-act=onkosten]").click(); const vak = page.locator("[data-deel=onkosten]"), form = vak.locator("#okForm");
  await form.locator("[name=bedrag]").fill("8"); await form.locator("[name=winkel]").fill("NS"); await form.locator("[name=datum]").fill("2026-03-10"); await form.locator("[name=met]").selectOption("zaak"); await form.locator("button.primary").click(); await expect(page.locator("#melding")).toContainText("Ingediend en goedgekeurd."); await expect(vak.locator(".ok-krijgt")).toHaveCount(0);
  await vak.locator(".file-list a").click(); await expect(vak.locator(".ok-stand")).toContainText("betaald door de zaak"); await beeld(page, "eigen"); await vak.locator("[data-doe=terug]").click(); await expect(form.locator("[name=winkel]")).toHaveValue("NS"); await form.locator("[data-doe=weg]").click(); await expect(page.locator("#melding")).toContainText("De bon staat nog in Bestanden."); await expect(vak).toContainText("Dien hier in wat je zelf voor de zaak betaalde.");
  // En uit een mail: een bijlage die geen bon kan zijn, krijgt de keuze niet.
  expect((await request.post("/__test/bijlagen")).ok()).toBeTruthy(); await page.goto("/#mail"); await page.reload(); await page.locator("#messages li[data-id]", { hasText: "Stukken" }).click(); const venster = page.locator("#bijlageDlg");
  await page.locator("#reader").getByLabel("Meer voor lijstje.txt").click(); await expect(venster).toContainText("Bewaren in Bestanden"); await expect(venster.locator("[data-naar=onkosten]")).toHaveCount(0); await page.keyboard.press("Escape"); await vensterDicht(page);
  await page.locator("#reader").getByLabel("Meer voor strand.jpg").click(); await venster.locator("[data-naar=onkosten]").click(); await expect(form.locator("[data-doe=bon]")).toContainText("strand.jpg"); expect(fouten).toEqual([]);
});

test("onkosten: invullen, beslissen en uitbetalen passen op een smalle telefoon, ook met lange namen en in het Engels", async ({ browser, request }) => {
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); const LANG = "Burgemeester van der Heijden-Oosterhuis", fout: string[] = [];
  const nieuw = async (wie?: string) => { const p = await (await browser.newContext({ baseURL: ADRES, viewport: { width: 320, height: 640 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam" })).newPage(); await p.addInitScript(volgLaden); await login(p, wie); return p; };
  const baas = await nieuw(); await stuur(baas, "PUT", "/api/gebruik", { soort: "bedrijf" }); await stuur(baas, "POST", "/api/users", { name: LANG, localpart: "lang", password: "lang-password", invite: false }); const ander = await nieuw("lang");
  const maak = async (soort: string, velden: object, klaar = true) => { const { id } = await stuur(ander, "POST", "/api/onkosten", { soort }); await stuur(ander, "PATCH", `/api/onkosten/${id}`, { omschrijving: `Overleg met ${LANG}`, project: LANG, ...velden }); if (klaar) await stuur(ander, "POST", `/api/onkosten/${id}/indienen`, {}); return id as string; };
  const zonder = { bedrag: 1234567, winkel: LANG }, rit = { van: LANG, naar: LANG, meters: 1234500, retour: true }, a = await maak("zonder", zonder), b = await maak("km", rit), c = await maak("zonder", zonder), d = await maak("km", { ...rit, retour: false }), e = await maak("zonder", { bedrag: null }, false);
  for (const [id, goed] of [[a, true], [c, false]] as const) await stuur(baas, "POST", `/api/onkosten/${id}/besluit`, { goed, reden: goed ? undefined : `Vraag het even aan ${LANG}` }); await stuur(ander, "PUT", "/api/onkosten/rekening", { iban: "NL91ABNA0417164300", naam: LANG });
  const wie = (await (await baas.request.get("/api/onkosten/uitbetalen")).json()).items[0].wie.id;
  for (const taal of ["nl", "en"]) for (const [wiens, delen] of [[baas, ["beslissen", b, "uitbetalen", `uitbetalen/${wie}`]], [ander, ["", a, b, c, d, e]]] as [Page, string[]][]) {
    const p = taal === "nl" ? wiens : await inTaal(wiens, taal);
    for (const deel of delen) { await p.goto(`/#deel/onkosten/${deel}`); await p.reload(); await expect(p.locator("[data-deel=onkosten] .ds-vak > *").first()).toBeVisible(); if (process.env.SCHERM) await p.screenshot({ path: `${process.env.SCHERM}/lang-${taal}-${wiens === baas ? "baas" : "ander"}-${delen.indexOf(deel)}.png` }); for (const f of await p.evaluate(meet) as string[]) fout.push(`${taal} ${delen.indexOf(deel)} ${wiens === baas ? "baas" : "ander"}: ${f}`); }
    if (p !== wiens) await p.context().close();
  }
  await baas.close(); await ander.close(); expect(fout).toEqual([]);
});
