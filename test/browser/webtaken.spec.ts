import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
import { naar, openOp } from "./toestel.js";

const kiek = async (p: Page, n: string) => { if (process.env.KIJK) await p.waitForTimeout(400), await p.screenshot({ path: `${process.env.KIJK}/webtaken-${n}.png` }); expect(await p.evaluate(meet), n).toEqual([]); };
const LANG = "Verzamelfactuur van de energieleverancier voor de oudercommissie Bovenkarspel";
/** Een telefoon met het onderdeel aan. `echt`: met een echte browser op de server, en een nagebootste website. */
async function begin(page: Page, echt: boolean, breed = 360) {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); await page.addInitScript(volgLaden); await page.setViewportSize({ width: breed, height: breed > 900 ? 860 : 740 });
  const headers = { authorization: `Bearer ${(await (await page.request.post("/__test/reset")).json()).token}` }, zend = async (m: "post" | "put" | "patch", url: string, data: object) => { const r = await page.request[m](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await zend("put", "/api/uitbreidingen/webtaken", { aan: true }); const { kan } = echt ? await zend("post", "/__test/webtaken", {}) : (await zend("post", "/__test/webtaken/uit", {}), { kan: false });
  const deel = page.locator("[data-deel=webtaken]"), dlg = page.locator("#webtakenDlg"), venster = page.locator("#webtaakVenster"), doe = (n: string) => deel.locator(`[data-doe="${n}"]`), v = (n: string) => venster.locator(`[data-v="${n}"]`);
  /** Tikken op iets in het beeld van de website. */
  const tik = async (sel: string) => {
    const taak = (await page.evaluate(() => location.hash)).split("/").pop()!; let p: { x: number; y: number } | null = null; await expect.poll(async () => (p = await zend("post", "/__test/webtaken/plek", { taak, sel }).catch(() => null)), { message: sel }).not.toBeNull();
    // Het plaatje wordt steeds vervangen; precies daartussenin heeft het even geen plek.
    let r: { x: number; y: number; width: number; height: number } | null = null; await expect.poll(async () => (r = await venster.locator("img").boundingBox()), { message: "het plaatje van de website" }).not.toBeNull();
    await page.mouse.click(r!.x + r!.width * p!.x, r!.y + r!.height * p!.y);
  };
  return { fouten, deel, dlg, venster, doe, v, tik, headers, zend, kan };
}

test("een factuur ophalen: inloggen, één keer voordoen, plannen en nog eens laten doen", async ({ page }) => {
  test.setTimeout(120_000); const { fouten, deel, dlg, venster, doe, v, tik, zend, kan } = await begin(page, true); test.skip(!kan, "deze computer kan het hok niet maken");
  await openOp(page, "deel/webtaken"); await expect(doe("nieuw")).toBeVisible(); await kiek(page, "leeg"); await doe("hoe").click(); await kiek(page, "hoe"); await dlg.locator("[data-close]").click();
  await doe("nieuw").click(); await dlg.locator("[name=adres]").fill("energie.test/overzicht"); await kiek(page, "nieuw"); await dlg.locator("button.primary").click();
  // Inloggen in het venster. Een wachtwoord is op je eigen scherm niet te lezen.
  await expect(venster.locator(".wt-host")).toHaveText("energie.test"); await expect(venster.locator(".wt-onder")).toContainText("Log eerst in"); await expect(venster.locator("img")).toBeVisible(); await kiek(page, "inloggen");
  await tik("[type=email]"); const veld = venster.locator("[name=tekst]"); await expect(venster.locator(".wt-onder")).toContainText("E-mail"); await expect(veld).toBeFocused(); await veld.fill("jan@huis.test"); await kiek(page, "typen"); await venster.locator("button.primary").click();
  await tik("[type=password]"); await expect(veld).toHaveAttribute("type", "password"); await veld.fill("geheim-123"); await v("enter").click(); await expect(venster.locator(".wt-onder")).toContainText("Ben je waar je wilt beginnen");
  // Voordoen.
  await v("opnemen").click(); await expect(venster.locator(".wt-onder")).toContainText("Doe nu voor"); await tik("a[href='/facturen']"); await expect(venster.locator(".wt-onder")).toContainText("Tikt op “Mijn facturen”"); await tik("a[href='/2026-12.pdf']"); await expect(venster.locator(".wt-onder")).toContainText("Haalt op: het bovenste uit de lijst"); await kiek(page, "voordoen");
  await v("klaar").click(); await expect(venster).toBeHidden(); await expect(dlg.locator("[name=elke]")).toHaveValue("maand"); await kiek(page, "wanneer"); await dlg.locator("button.primary").click(); await expect(deel).toContainText("Elke maand op dag 1 om 08:00"); await kiek(page, "taak"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  // Nog eens, terwijl je meekijkt. Daarna staat de factuur in Bestanden.
  await doe("nu").click(); await expect(venster.locator(".wt-onder")).toContainText("Klaar, met 1 nieuw bestand", { timeout: 30_000 }); await kiek(page, "klaar"); await v("sluit").last().click(); await expect(doe("keren")).toContainText("Gelukt, 1 nieuw bestand");
  await doe("stappen").click(); await expect(dlg.locator("li")).toHaveCount(3); await kiek(page, "stappen"); await dlg.locator("[data-stap]").click(); await dlg.locator("[name=welke]").selectOption("alle"); await dlg.locator("button.primary").click(); await expect(dlg.locator("li").last()).toContainText("alles uit de lijst"); await dlg.locator("[data-close]").click();
  await doe("nu").click(); await expect(venster.locator(".wt-onder")).toContainText("Klaar, met 2 nieuwe bestanden", { timeout: 30_000 }); await v("sluit").last().click();
  // Past er iets niet meer, dan zegt hij bij welke stap.
  await zend("post", "/__test/webtaken", { ander: true }); await doe("nu").click(); await expect(venster.locator(".wt-onder")).toContainText("Hij stopte bij stap 3", { timeout: 40_000 }); await kiek(page, "gestopt"); await v("sluit").last().click(); await expect(deel.locator(".wt-let")).toContainText("Hij stopte bij stap 3"); await expect(deel.locator(".wt-nu .file-row").first()).toBeVisible(); await expect(doe("voordoen")).toBeVisible(); await kiek(page, "taak-gestopt");
  await naar(page, "deel/webtaken"); await expect(deel.locator(".file-row")).toContainText("Heeft je even nodig"); await kiek(page, "lijst"); expect(fouten).toEqual([]);
});

test("iets bestellen vraagt om jouw ja, en iets bijhouden komt in een lijst", async ({ page }) => {
  test.setTimeout(120_000); const { fouten, deel, dlg, venster, doe, v, tik, zend, kan } = await begin(page, true, 1280); test.skip(!kan, "deze computer kan het hok niet maken");
  const { id } = await zend("post", "/api/webtaken", { naam: "Verbruik", adres: "energie.test/overzicht", waar: "server", breed: true }); await openOp(page, `deel/webtaken/${id}`); await doe("voordoen").click();
  await tik("[type=email]"); await venster.locator("[name=tekst]").fill("jan@huis.test"); await venster.locator("button.primary").click(); await tik("[type=password]"); await expect(venster.locator("[name=tekst]")).toHaveAttribute("type", "password"); await venster.locator("[name=tekst]").fill("geheim-123"); await v("enter").click(); await v("opnemen").click();
  await v("lezen").click(); await expect(venster.locator(".wt-onder")).toContainText("Tik op het getal"); await tik("td"); await expect(venster.locator(".wt-onder")).toContainText("111 kWh"); await kiek(page, "bijhouden"); await venster.locator("[name=tekst]").fill("Verbruik"); await venster.locator("button.primary").click(); await expect(venster.locator(".wt-onder")).toContainText("Houdt “Verbruik” bij");
  // De website vraagt zelf ook nog eens of je het zeker weet; nee zeggen doet niets.
  await tik("form[action='/bestel'] button"); await expect(venster.locator(".wt-onder")).toContainText("verstuurt of wijzigt de website iets"); await kiek(page, "vraag"); await v("onthoud").click(); await expect(venster.locator(".wt-onder")).toContainText("Tikt op “Bestelling plaatsen”"); await v("klaar").click();
  // Na het voordoen vraagt hij wanneer, maar pas als de taak opnieuw is opgehaald. Wacht daarop, anders staat die vraag later ineens voor de knoppen.
  await expect(venster).toBeHidden(); await expect(dlg.locator("[name=elke]")).toBeVisible(); await dlg.locator("[data-close]").click(); await vensterDicht(page); await expect(deel.locator(".wt-let")).toContainText("alleen als jij erbij bent"); await kiek(page, "computer");
  await doe("nu").click(); await expect(v("ja")).toBeVisible({ timeout: 30_000 }); await v("nee").click(); await expect(venster.locator(".wt-onder")).toContainText("Je zei nee"); await v("sluit").last().click(); await expect(doe("gelezen")).toContainText("111 kWh"); await doe("gelezen").click(); await expect(dlg).toContainText("111 kWh"); await kiek(page, "gelezen"); expect(fouten).toEqual([]);
});

test("webtaken passen op een smalle telefoon met lange namen en in het Engels, en een server die het niet kan zegt dat", async ({ page }) => {
  test.setTimeout(90_000); const { fouten, deel, dlg, doe, zend } = await begin(page, false, 320); await zend("put", "/api/settings/taal", { taal: "en" }).catch(() => {});
  const wat = (tekst: string, rol = "knop") => ({ rol, plek: "main > a", nr: 0, tekst }), { id } = await zend("post", "/api/webtaken", { naam: LANG, adres: "https://mijn.energieleverancier-bovenkarspel.nl/facturen", waar: "server" });
  await zend("patch", `/api/webtaken/${id}`, { schema: { elke: "week", dag: 4, om: "07:30" }, stappen: [{ doe: "open", adres: "https://mijn.energieleverancier-bovenkarspel.nl/facturen/overzicht" }, { doe: "vul", wat: { rol: "veld", plek: "input", nr: 0, label: LANG }, tekst: "31-12-2026" }, { doe: "klik", wat: wat(LANG), vraag: false }, { doe: "lees", wat: wat(LANG, "tekst"), naam: LANG.slice(0, 60) }, { doe: "download", wat: wat(LANG, "link"), welke: "alle" }] });
  await openOp(page, "deel/webtaken"); await expect(deel.locator(".wt-let")).toContainText("browser"); await kiek(page, "smal-lijst"); await expect(doe("nieuw")).toHaveCount(0); await deel.locator("a.file-row").click(); await expect(doe("stappen")).toBeVisible(); await kiek(page, "smal-taak"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  await doe("stappen").click(); await kiek(page, "smal-stappen"); await dlg.locator("[data-stap='1']").click(); await dlg.locator("[name=dag]").selectOption("vorige-begin"); await kiek(page, "smal-veld"); await dlg.locator("button.primary").click(); await expect(dlg.locator("li").nth(1)).not.toContainText("31-12-2026"); await dlg.locator("[data-close]").click();
  for (const d of ["planning", "wijzig", "map", "gelezen"]) { await doe(d).click(); await kiek(page, `smal-${d}`); await dlg.locator("[data-close]").click(); } expect(fouten).toEqual([]);
});

test("in de app doet je telefoon het: daar voordoen, daarna plannen, en zelf laten inloggen", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>, st = (w.st = { hier: [] as string[], inlog: [] as string[], bezig: null as string | null, open: [] as unknown[] });
    w.EigenPhone = { info: () => "null", webtaken: () => JSON.stringify(st), webtaakOpen: (id: string, doen: boolean) => { st.open.push([id, doen]); }, webtaakVergeet: (id: string, alles: boolean) => { st.inlog = []; if (alles) st.hier = []; },
      webtaakInlog: (id: string) => { st.inlog.push(id); window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "webtaak", id } })); } };
  });
  const { fouten, deel, dlg, doe, zend } = await begin(page, false), id = async () => (await page.evaluate(() => location.hash)).split("/").pop()!, stand = () => page.evaluate(() => (window as any).st);
  /** Terug van de website op de telefoon. */
  const terug = (hier: string[], voorgedaan = false) => page.evaluate(([h, v]) => { const st = (window as any).st; st.hier = h; window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "webtaak", id: location.hash.split("/").pop(), voorgedaan: v } })); }, [hier, voorgedaan] as const);
  await openOp(page, "deel/webtaken"); await expect(deel.locator(".wt-let")).toHaveCount(0); await doe("nieuw").click(); await dlg.locator("[name=adres]").fill("mijn.energie.nl/facturen"); await expect(dlg.locator("[name=waar]")).toHaveCount(0); await dlg.locator("button.primary").click();
  await expect.poll(async () => (await stand()).open.length).toBe(1); const taak = await id(); expect((await stand()).open).toEqual([[taak, false]]);
  // Voorgedaan op de telefoon: meteen de vraag wanneer het moet.
  const wat = { rol: "link", plek: "a<li<ul", nr: 0, tekst: "Factuur december 2026" }; await zend("patch", `/api/webtaken/${taak}`, { stappen: [{ doe: "open", adres: "https://mijn.energie.nl/facturen" }, { doe: "download", wat, welke: "eerste" }], domeinen: ["mijn.energie.nl", "inlog.nl"] });
  await terug([taak], true); await expect(dlg.locator("[name=elke]")).toHaveValue("maand"); await expect(dlg).toContainText("als hij aanstaat"); await kiek(page, "telefoon-wanneer"); await dlg.locator("button.primary").click(); await expect(deel).toContainText("Elke maand op dag 1 om 08:00");
  await expect(doe("nu")).toBeVisible(); await expect(doe("inlog")).toContainText("Uit"); await doe("inlog").click(); await expect(doe("inlog")).toContainText("Deze telefoon vult je wachtwoord in"); await kiek(page, "telefoon-taak"); expect(await schermen(page)).toBeLessThanOrEqual(1.3);
  await doe("inlog").click(); await kiek(page, "telefoon-inlog"); await dlg.locator("button.primary").click(); await expect(doe("inlog")).toContainText("Uit");
  await doe("nu").click(); expect((await stand()).open.at(-1)).toEqual([taak, true]);
  // De website wilde een nieuwe inlog: dan is dat de knop die telt.
  await zend("post", `/api/webtaken/${taak}/klaar`, { reden: "inloggen", stap: 1, nieuw: 0, begon: Date.now() - 5000, duur: 4000, door: "vanzelf", gelezen: {} }); await terug([taak]); await expect(doe("inloggen")).toHaveClass(/primary/); await expect(doe("nu")).toHaveCount(0); await expect(deel.locator(".wt-let")).toContainText("opnieuw in te loggen");
  // Op een andere telefoon is hij nog niet voorgedaan; in de browser zegt het scherm waar het wel kan.
  await terug([]); await expect(deel.locator(".wt-let").first()).toContainText("nog niet op deze telefoon"); await expect(doe("voordoen")).toHaveClass(/primary/); await expect(doe("inlog")).toHaveCount(0); await kiek(page, "telefoon-andere"); await zend("post", "/__test/webtaken/uit", {}); expect(fouten).toEqual([]);
});

test("zonder de app zegt een taak van je telefoon waar je hem voordoet", async ({ page }) => {
  const { deel, doe, zend } = await begin(page, false), { id } = await zend("post", "/api/webtaken", { naam: "Energie", adres: "mijn.energie.nl", waar: "telefoon" });
  await openOp(page, "deel/webtaken"); await expect(deel.locator(".wt-let")).toContainText("Je telefoon kan het wel"); await naar(page, `deel/webtaken/${id}`); await expect(deel.locator(".wt-let")).toContainText("Open Webtaken in de app"); await expect(doe("voordoen")).toHaveCount(0); await kiek(page, "zonder-app");
});

test("de website is veranderd: je eigen AI wijst aan wat het nu is, en jij zegt ja of draait het terug", async ({ page }) => {
  test.setTimeout(90_000); const { fouten, deel, dlg, doe, zend } = await begin(page, false, 320);
  // Een telefoon met een eigen model, dat altijd "Financieel" kiest. Taken doet deze telefoon niet, dus er gaat niets lopen.
  await page.addInitScript(() => {
    const w = window as unknown as { vragen: string[]; EigenPhone: object }, zeg = (detail: object) => setTimeout(() => dispatchEvent(new CustomEvent("eigenphone", { detail })), 30); w.vragen = [];
    const model = { id: "midden", naam: "Gewoon", versie: "Proef 2B", uitleg: "", grootte: 14e8, past: true, stand: "klaar", deel: 1 };
    w.EigenPhone = { info: () => "null", set() {}, remindersChanged() {}, aiInfo: () => JSON.stringify({ kan: true, gekozen: "midden", aanrader: "midden", wifi: true, modellen: [model] }), aiOphalen() {}, aiWeg() {}, aiWifi() {}, aiStop() {},
      aiVraag: (nr: number, json: string) => { const t = JSON.parse(json).messages.at(-1).content as string; w.vragen.push(t); zeg({ type: "ai", nr, t: t.includes("- Financieel") ? "Financieel" : "geen" }); zeg({ type: "ai", nr, klaar: true }); } };
  });
  const wat = (tekst: string, nr = 0) => ({ rol: "link", plek: "a<nav", nr, tekst }), lijst = ["Home", "Rekeningen", "Klantenservice", "Financieel", LANG, "Abonnement stoppen"].map((tekst, nr) => ({ wat: wat(tekst, nr), tekst, ...(nr === 5 ? { vraag: true } : nr === 4 ? { bij: LANG, n: 12 } : {}) }));
  const { id } = await zend("post", "/api/webtaken", { naam: LANG, adres: "https://mijn.energieleverancier-bovenkarspel.nl/facturen", waar: "telefoon" }), klaar = (o: object) => zend("post", `/api/webtaken/${id}/klaar`, { reden: "knop", stap: 2, nieuw: 0, begon: 1, duur: 9, door: "zelf", gelezen: {}, lijst, ...o });
  await zend("patch", `/api/webtaken/${id}`, { schema: { elke: "week", dag: 4, om: "07:30" }, stappen: [{ doe: "open", adres: "https://mijn.energieleverancier-bovenkarspel.nl/" }, { doe: "klik", wat: wat("Mijn facturen", 9) }, { doe: "download", wat: wat("Factuur"), welke: "eerste" }] }); await klaar({});
  await openOp(page, `deel/webtaken/${id}`); const nu = deel.locator(".wt-nu"), rij = nu.locator("[data-doe=kies]"); await expect(nu.locator("h3")).toContainText("Wat is “Mijn facturen” nu?"); await expect(rij.first()).toContainText("Lijkt er volgens je AI het meest op"); await expect(rij.first()).toContainText("Financieel"); await expect(rij.nth(1)).toContainText("Rekeningen");
  await expect(rij).toHaveCount(3); await kiek(page, "nu"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await page.evaluate(() => (window as unknown as { vragen: string[] }).vragen.length)).toBe(1);
  // Alles wat er staat, en iets wat verstuurt of wijzigt zegt dat erbij.
  await doe("kiezen").click(); await expect(dlg.locator("[data-nr]")).toHaveCount(6); await kiek(page, "nu-alles"); await dlg.locator("[data-nr='2']").click().catch(() => {}); await expect(dlg.locator("h3")).toHaveText("Is dit het?"); await kiek(page, "nu-ja"); await dlg.locator("[data-close]").click();
  await rij.first().click(); await expect(dlg).toContainText("Nu: “Financieel”"); await dlg.locator("button.primary").click(); await expect(nu).toHaveCount(0); await doe("stappen").click(); await expect(dlg.locator("li").nth(1)).toContainText("Tikt op “Financieel”"); await dlg.locator("[data-close]").click();
  // Toch niet de goede.
  await doe("terug").click(); await expect(rij.first()).toBeVisible(); await doe("stappen").click(); await expect(dlg.locator("li").nth(1)).toContainText("Mijn facturen"); await dlg.locator("[data-close]").click(); await expect(doe("terug")).toHaveCount(0); expect(fouten).toEqual([]);
});
