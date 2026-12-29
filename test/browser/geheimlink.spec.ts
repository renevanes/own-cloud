import { test, expect, type Browser, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
import { inTaal, naar, openOp } from "./toestel.js";

const GEHEIM = "Wifi thuis: Zomer-in-Zeeland-42";
const kiek = async (p: Page, n: string) => { if (process.env.KIJK) await p.waitForTimeout(400), await p.screenshot({ path: `${process.env.KIJK}/geheim-${n}.png` }); expect(await p.evaluate(meet), n).toEqual([]); };
/** Alles klaar voor een telefoon met het onderdeel aan. `links`: staan links naar buiten al aan? */
async function begin(page: Page, links = true) {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden); await page.setViewportSize({ width: 360, height: 740 });
  const headers = { authorization: `Bearer ${(await (await page.request.post("/__test/reset")).json()).token}` }, zend = async (m: "post" | "put", url: string, data: object) => { const r = await page.request[m](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await zend("put", "/api/uitbreidingen/geheimlink", { aan: true }); if (links) await zend("post", "/api/security/file-links", { open: true, password: "browser-test-password" });
  const deel = page.locator("[data-deel=geheimlink]"), dlg = page.locator("#geheimlinkDlg"), doe = (n: string) => deel.locator(`[data-doe="${n}"]`); return { fouten, deel, dlg, doe, headers, zend };
}
/** Iemand zonder account, op een eigen toestel. */
async function ander(browser: Browser, fouten: string[], taal = "nl-NL") {
  const c = await browser.newContext({ viewport: { width: 340, height: 680 }, locale: taal, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] }), p = await c.newPage(); await p.addInitScript(volgLaden); p.on("pageerror", (e) => fouten.push(e.message)); return p;
}
const relatief = (link: string) => link.replace(/^https?:\/\/[^/]+/, "");

test("een tekst versturen op de telefoon: één keer te openen, met een wachtwoord", async ({ page, browser }) => {
  test.setTimeout(120_000); const { fouten, deel, dlg, doe } = await begin(page, false); await openOp(page, "deel/geheimlink");
  await expect(doe("aanzetten")).toBeVisible(); await kiek(page, "uit"); await doe("aanzetten").click(); await dlg.locator("[name=password]").fill("browser-test-password"); await dlg.locator("button.primary").click(); await expect(deel.locator("textarea")).toBeVisible(); await kiek(page, "leeg"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  await deel.locator("button.primary").click(); await expect(deel.locator(".error")).toHaveText("Vul eerst in wat je wilt versturen."); await deel.locator("textarea").fill(GEHEIM);
  // Wie even naar een ander scherm gaat, houdt wat hij typte.
  await naar(page, "vandaag"); await naar(page, "deel/geheimlink"); await expect(deel.locator("textarea")).toHaveValue(GEHEIM);
  await expect(doe("opties")).toContainText("Werkt 7 dagen, 1 keer te openen, zonder wachtwoord"); await doe("opties").click(); await dlg.locator("[name=uren]").selectOption("24"); await dlg.locator("[name=wachtwoord]").fill("vlinder tas"); await dlg.locator("[name=naam]").fill("Wifi voor de buren"); await dlg.locator("[name=verberg]").check(); await kiek(page, "opties");
  await dlg.locator("button.primary").click(); await expect(doe("opties")).toContainText("Werkt 1 dag, 1 keer te openen, met een wachtwoord"); await deel.locator("button.primary").click(); await expect(dlg.locator("h3")).toHaveText("Je link is klaar"); await kiek(page, "klaar");
  const link = await dlg.locator("[name=link]").inputValue(); expect(link).toMatch(/\/d\/geheim\/[\w-]{22}#[\w-]{43}$/); await dlg.locator("[data-close]").click(); await expect(deel.locator(".file-row")).toContainText("Wifi voor de buren"); await expect(deel.locator("textarea")).toHaveValue(""); await kiek(page, "lijst");

  const jan = await ander(browser, fouten); await jan.goto(relatief(link)); await expect(jan.locator("h1")).toHaveText("Een geheim voor jou"); await kiek(jan, "krijgen"); await jan.locator("[name=wachtwoord]").fill("fout"); await jan.locator("#open button").click(); await expect(jan.locator("#mis")).toHaveText("Dat wachtwoord klopt niet."); await kiek(jan, "fout");
  await jan.locator("[name=wachtwoord]").fill("vlinder tas"); await jan.locator("#open button").click(); await expect(jan.locator(".geheimtekst")).toBeVisible(); await expect(jan.locator(".geheimtekst")).not.toContainText("Zeeland"); await jan.getByRole("button", { name: "Laten zien" }).click(); await expect(jan.locator(".geheimtekst")).toHaveText(GEHEIM); await kiek(jan, "gelezen");
  await jan.getByRole("button", { name: "Kopiëren" }).click(); await expect(jan.getByText("Gekopieerd.")).toBeVisible(); expect(await jan.evaluate(() => navigator.clipboard.readText())).toBe(GEHEIM);
  await jan.reload(); await expect(jan.locator("h1")).toHaveText("Al geopend"); await kiek(jan, "op"); await jan.goto(relatief(link).replace(/#.*/, "")); await expect(jan.locator("h1")).toHaveText("Al geopend");
  // Het scherm van de afzender merkt het vanzelf.
  await expect(deel.locator(".file-row")).toContainText("Geopend op", { timeout: 25_000 }); await deel.locator(".file-row").click(); await kiek(page, "geopend"); await dlg.locator("[data-d=weg]").click(); await expect(deel.locator(".file-row")).toHaveCount(0); expect(fouten).toEqual([]);
});

test("een bestand versturen, de link later nog eens kopiëren en stoppen", async ({ page, browser }) => {
  test.setTimeout(120_000); const { fouten, deel, dlg, doe, headers } = await begin(page); page.on("dialog", (d) => d.accept()); const inhoud = Buffer.alloc(2 * 1024 ** 2 + 1234, "abcdefg ");
  await page.request.post("/api/bestanden/upload", { headers, multipart: { file: { name: "Loonstrook van de maand mei tweeduizendzesentwintig.txt", mimeType: "text/plain", buffer: inhoud } } });
  await openOp(page, "deel/geheimlink"); await deel.locator("[data-soort=bestand]").click(); await kiek(page, "bestand"); await doe("cloud").click(); const kies = page.locator("#bijlageDlg"); await kies.getByText("Loonstrook van").click(); const verder = kies.locator("button.primary"); if (await verder.isVisible()) await verder.click();
  await expect(deel.locator(".gl-bestand")).toContainText("Loonstrook"); await kiek(page, "gekozen"); await deel.locator("button.primary").click(); await expect(dlg.locator("h3")).toHaveText("Je link is klaar", { timeout: 20_000 }); await dlg.locator("[data-close]").click();
  // Op dit toestel staat de naam van het bestand erbij; je cloud kent hem niet.
  await expect(deel.locator(".file-row")).toContainText("Loonstrook"); expect(JSON.stringify(await (await page.request.get("/api/kluis/geheimlinks", { headers })).json())).not.toContain("Loonstrook"); await page.reload(); await deel.locator(".file-row").click(); const link = await dlg.locator("[name=link]").inputValue(); await kiek(page, "nog-eens");

  const jan = await ander(browser, fouten, "en-GB"); await jan.goto(relatief(link).replace(/#.*/, "")); await expect(jan.locator("#inhoud .fout")).toContainText("not complete"); await jan.goto(relatief(link)); await expect(jan.locator("#open button")).toBeVisible(); await kiek(jan, "krijgen-en"); await jan.locator("#open button").click(); const haal = jan.locator("a[download]"); await expect(haal).toBeVisible({ timeout: 20_000 }); await kiek(jan, "bestand-en");
  const [d] = await Promise.all([jan.waitForEvent("download"), haal.click()]); expect(d.suggestedFilename()).toBe("Loonstrook van de maand mei tweeduizendzesentwintig.txt"); const stukken: Buffer[] = []; for await (const s of await d.createReadStream()) stukken.push(s as Buffer); expect(Buffer.concat(stukken).equals(inhoud)).toBe(true);
  await dlg.locator("[data-close]").click(); await expect(deel.locator(".file-row")).toContainText("Geopend op", { timeout: 25_000 });
  // Een ander toestel kent de link niet, maar kan hem wel stoppen.
  await deel.locator("[data-soort=tekst]").click(); await deel.locator("textarea").fill("nog iets"); await deel.locator("button.primary").click(); const tweede = await dlg.locator("[name=link]").inputValue();
  const p2 = await inTaal(page, "en"); await naar(p2, "deel/geheimlink"); await p2.locator("[data-deel=geheimlink] .file-row").first().click(); await expect(p2.locator("#geheimlinkDlg")).toContainText("only on the device"); await kiek(p2, "ander-toestel-en"); p2.on("dialog", (x) => x.accept()); await p2.locator("#geheimlinkDlg [data-d=weg]").click(); await expect(p2.locator("[data-deel=geheimlink] .file-row")).toHaveCount(1);
  await p2.locator("[data-deel=geheimlink] [data-doe=opties]").click(); await kiek(p2, "opties-en"); await jan.goto(relatief(tweede)); await expect(jan.locator("h1")).toHaveText("Not available"); expect(fouten).toEqual([]);
});

test("een vertrouwelijk bestand: alleen met een wachtwoord en niet te lang, of helemaal niet", async ({ page }) => {
  test.setTimeout(120_000); const { fouten, deel, dlg, doe, headers, zend } = await begin(page), zet = async (naam: string, vertrouwelijk: boolean) => {
    const f = await (await page.request.post("/api/bestanden/upload", { headers, multipart: { file: { name: naam, mimeType: "text/plain", buffer: Buffer.from(naam) } } })).json(); if (vertrouwelijk) await zend("put", `/api/bestanden/${f.id ?? f.items?.[0]?.id ?? f[0]?.id}/label`, { vertrouwelijk });
  }, kies = async (naam: string) => { await doe("cloud").click(); await page.locator("#bijlageDlg").getByText(naam).click(); await page.locator("#bijlageDlg [data-klaar]").click(); };
  await zet("Jaarcijfers.txt", true); await zet("Recept.txt", false); await zend("put", "/api/kluis/geheimlinks/keuzes", { uren: 720, keer: 1, verberg: true, toon: true });
  await openOp(page, "deel/geheimlink"); await deel.locator("[data-soort=bestand]").click(); await kies("Recept"); await expect(deel.locator(".gl-bestand")).toContainText("Recept"); await expect(deel.locator(".gl-let")).toHaveCount(0); await expect(doe("opties")).toContainText("Werkt 30 dagen");
  await doe("anders").click(); await kies("Jaarcijfers"); await expect(deel.locator(".gl-let")).toContainText("hooguit 7 dagen"); await expect(doe("opties")).toContainText("Werkt 7 dagen, 1 keer te openen, kies nog een wachtwoord"); await kiek(page, "vertrouwelijk");
  // Zonder wachtwoord komt er geen link: het venster vraagt erom.
  await deel.locator("button.primary").click(); const slot = dlg.locator("[name=wachtwoord]"); await expect(slot).toBeFocused(); await expect(dlg.locator("[name=uren] option")).toHaveText(["1 uur", "1 dag", "3 dagen", "7 dagen"]); await kiek(page, "vertrouwelijk-slot");
  await dlg.locator("button.primary").click(); await expect(dlg).toBeVisible(); await slot.fill("vlinder tas"); await dlg.locator("button.primary").click(); await deel.locator("button.primary").click(); await expect(dlg.locator("h3")).toHaveText("Je link is klaar");
  const [g] = (await (await page.request.get("/api/kluis/geheimlinks", { headers })).json()).items; expect(g.slot).toBe(true); expect(g.tot - g.gemaakt).toBe(7 * 864e5); await dlg.locator("[data-close]").click();
  // Kiest de eigenaar "Niet met een link", dan gaat het hier ook niet.
  await zend("put", "/api/beleid", { id: "label-link", stand: "verplicht", waarde: "niet" }); await page.reload(); await deel.locator("[data-soort=bestand]").click(); await kies("Jaarcijfers");
  await expect(page.getByText("mag dat niet met een link naar buiten")).toBeVisible(); await expect(deel.locator(".gl-bestand")).toHaveCount(0); expect(fouten).toEqual([]);
});

test("een login uit de Kluis versturen, zonder de inlogcode", async ({ page, context, browser }) => {
  test.setTimeout(150_000); const { fouten, headers, zend } = await begin(page); await zend("put", "/api/uitbreidingen/wachtwoorden", { aan: true }); await nepApp(context, headers); await kluisMaken(page, headers, "#wachtwoorden"); const venster = page.locator("dialog:modal"), knop = (n: string) => page.getByRole("button", { name: n, exact: true });
  await knop("Zelf toevoegen").click(); await page.locator("[name=naam]").fill("Bibliotheek"); await page.locator("[name=gebruiker]").fill("sanne"); await page.locator("[name=wachtwoord]").fill("boekenwurm-19"); await page.locator("[name=sites]").fill("bibliotheek.test"); await page.getByRole("tab", { name: "Codes" }).click(); await page.locator("[name=totp]").fill("JBSW Y3DP EHPK 3PXP"); await knop("Opslaan").click();
  await expect(page.locator("main h1")).toHaveText("Bibliotheek"); await page.locator("#meer").click(); await venster.getByText("Versturen met een tijdelijke link").click(); await expect(venster.locator("[name=stuk]")).toHaveCount(4); await expect(venster).not.toContainText("Inlogcode"); await kiek(page, "kluis-kiezen");
  await venster.locator("[value=site]").uncheck(); await venster.locator("details").evaluate((d: HTMLDetailsElement) => { d.open = true; }); await venster.locator("[name=uren]").selectOption("1"); await expect(venster.locator("summary")).toContainText("Werkt 1 uur"); await kiek(page, "kluis-keuzes"); await knop("Maak de link").click(); await expect(venster.locator("h2")).toHaveText("Je link is klaar"); await kiek(page, "kluis-klaar");
  const link = await venster.locator("textarea").inputValue(); await knop("Kopieer de link").click(); expect(await page.evaluate(() => (window as unknown as { __klembord: unknown[] }).__klembord[0])).toBe(link);
  const lijst = await (await page.request.get("/api/kluis/geheimlinks", { headers })).json(); expect(lijst.items).toHaveLength(1); expect(lijst.items[0].naam).toBe("Uit je kluis");
  const jan = await ander(browser, fouten); await jan.goto(relatief(link)); await jan.locator("#open button").click(); await expect(jan.locator(".geheimtekst")).toHaveText("Naam: Bibliotheek\nGebruikersnaam: sanne\nWachtwoord: boekenwurm-19"); await kiek(jan, "kluis-gelezen"); expect(fouten).toEqual([]);
});

test("een notitie en een bestand uit de Kluis versturen", async ({ page, context, browser }) => {
  test.setTimeout(150_000); const { fouten, headers } = await begin(page); await nepApp(context, headers); await kluisMaken(page, headers); const venster = page.locator("dialog:modal"), stuur = async (naam: string) => { await page.getByRole("button", { name: `Meer bij ${naam}` }).or(page.locator(`[data-meer]`).first()).first().click(); await venster.getByText("Versturen met een tijdelijke link").click(); await venster.getByRole("button", { name: "Maak de link" }).click(); await expect(venster.locator("h2")).toHaveText("Je link is klaar"); const l = await venster.locator("textarea").inputValue(); await venster.getByRole("button", { name: "Sluiten" }).click(); return l; };
  await page.locator("#files").setInputFiles({ name: "Paspoort.txt", mimeType: "text/plain", buffer: Buffer.from("nummer 123") }); await expect(page.locator(".lijst li")).toHaveCount(1); const link = await stuur("Paspoort.txt");
  const jan = await ander(browser, fouten); await jan.goto(relatief(link)); await jan.locator("#open button").click(); const [d] = await Promise.all([jan.waitForEvent("download"), jan.locator("a[download]").click()]); expect(d.suggestedFilename()).toBe("Paspoort.txt"); expect(fouten).toEqual([]);
});
