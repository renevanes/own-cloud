import { test, expect, type Browser, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { antwoord, inTaal, klaargezet, past } from "./toestel.js";
import { volgLaden } from "../helpers/kaders.js";

/** Wiki: ruimtes en pagina's maken, schrijven met opmaak, foto's, verwijzen, samen schrijven, ordenen, eerdere versies en lezen en schrijven zonder verbinding. */
const errors: string[] = [], open: Page[] = [];
async function mens(browser: Browser, user: string | null, telefoon = false) {
  const page = await (await browser.newContext({ locale: "nl-NL", timezoneId: "Europe/Amsterdam", baseURL: ADRES, ...(telefoon ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 } }) })).newPage();
  open.push(page); page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden); await page.goto("/");
  await page.evaluate(async (u) => { await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); }, user);
  return page;
}
const vraag = (page: Page, methode: string, pad: string, body?: object): Promise<any> => page.evaluate(async ([m, u, b]) => {
  const r = await fetch(u as string, { method: m as string, ...(b ? { headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}) }); if (!r.ok) throw new Error(`${m} ${u}: ${r.status} ${await r.text()}`); return r.json();
}, [methode, pad, body ?? null] as const);
const naar = async (page: Page, hash: string) => { await page.goto(`/${hash}`); await page.reload(); await expect(page.locator("#app")).toBeVisible(); };
const ruimte = (page: Page, naam: string): Promise<{ id: number }> => vraag(page, "POST", "/api/wiki/ruimtes", { naam }), maak = (page: Page, r: number, titel: string, tekst = "", boven: number | null = null): Promise<{ id: number }> => vraag(page, "POST", "/api/wiki/paginas", { ruimte: r, titel, tekst, boven });
const tekstVan = async (page: Page, id: number): Promise<string> => (await vraag(page, "GET", `/api/wiki/paginas/${id}`)).tekst;
const veld = (page: Page) => page.locator(".wiki-veld"), blad = (page: Page) => page.locator(".wiki-tekst"), dlg = (page: Page) => page.locator("dialog.wiki-dlg[open]"), knop = (page: Page, naam: string) => page.locator(".wiki-balk").getByRole("button", { name: naam, exact: true });
const schrijf = async (page: Page) => { await page.getByRole("button", { name: "Bewerken" }).click(); await expect(page.locator(".schrijft")).toBeVisible(); await veld(page).click(); }, klaar = async (page: Page) => { await page.getByRole("button", { name: "Klaar", exact: true }).click(); await expect(blad(page)).toBeVisible(); };
const menu = async (page: Page, wat: string) => { await page.locator(".wiki-kop [data-doe=menu]").click(); await dlg(page).getByRole("button", { name: wat }).click(); };
const tak = (page: Page, titel: string) => page.locator(".wiki-tak", { has: page.getByRole("link", { name: titel, exact: true }) });

const LANG = `Kraan ontkalken. ${"Azijn erop en een uur wachten. ".repeat(8)}`.trim();
let ik: Page;
test.beforeEach(async ({ request, browser }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); ik = await mens(browser, null); await vraag(ik, "PUT", "/api/gebruik", { soort: "gezin" }); await vraag(ik, "PUT", "/api/uitbreidingen/wiki", { aan: true, anderen: true });
});
test.afterEach(async () => { for (const p of open.splice(0)) await p.context().close(); expect(errors).toEqual([]); });

test("de eerste ruimte en pagina: opmaak terwijl je typt, een tabel, en afvinken bij het lezen", async () => {
  await naar(ik, "#deel/wiki"); await ik.getByRole("button", { name: "Huis en thuis" }).click(); await expect(ik.locator(".wiki-lijst")).toContainText("Maak de eerste pagina");
  await ik.locator(".wiki-koplinks").getByRole("button", { name: "Nieuw" }).click(); await dlg(ik).locator("[name=titel]").fill("Verwarming"); await dlg(ik).getByRole("button", { name: "Maken" }).click();
  await expect(ik.locator("textarea.wiki-titel")).toHaveValue("Verwarming"); await expect(tak(ik, "Verwarming")).toBeVisible(); await expect(veld(ik)).toBeFocused(); await expect(ik).toHaveURL(/#deel\/wiki\/\d+$/); const id = Number(ik.url().split("/").pop());
  // Tekens aan het begin van een regel worden opmaak, en de knoppen doen hetzelfde.
  await ik.keyboard.type("De ketel staat op "); await knop(ik, "Vet").click(); await ik.keyboard.type("zolder"); await knop(ik, "Vet").click(); await ik.keyboard.type(".\n## Bijvullen\n- kraan open\ntot 1,5 bar\n\n[] manometer kijken\n\n");
  await expect(veld(ik).locator("[data-s=kop2]")).toHaveText("Bijvullen"); await expect(veld(ik).locator("[data-s=punt]")).toHaveCount(2);
  await ik.keyboard.type("/"); await dlg(ik).getByRole("button", { name: "Tabel" }).click(); await ik.keyboard.type("Wat"); await ik.keyboard.press("Tab"); await ik.keyboard.type("Wie"); await knop(ik, "Rij").click(); await expect(veld(ik).locator("[data-s=rij]")).toHaveCount(4);
  await ik.keyboard.press("Control+z"); await expect(veld(ik).locator("[data-s=rij]")).not.toHaveCount(4); await ik.keyboard.press("Control+Shift+z"); await expect(veld(ik).locator("[data-s=rij]")).toHaveCount(4); await expect(ik.locator(".wiki-stand")).toHaveText("Opgeslagen"); await past(ik, "schrijven op de computer");
  await klaar(ik); await expect(blad(ik).locator("b, strong")).toHaveText("zolder"); await expect(blad(ik).locator("h3")).toHaveText("Bijvullen"); await expect(blad(ik).locator("th").first()).toHaveText("Wat"); await expect(blad(ik).locator("th").nth(1)).toHaveText("Wie"); await expect(ik.locator(".wiki-wie")).toContainText("Gewijzigd door jou");
  await blad(ik).getByLabel("manometer kijken").check(); await expect.poll(() => tekstVan(ik, id)).toContain("- [x] manometer kijken"); expect(await tekstVan(ik, id)).toContain("De ketel staat op __zolder__.");
});

test("foto's en bestanden: erin zetten, onderschrift en maat, bekijken", async ({ browser }) => {
  const r = await ruimte(ik, "Huis"), p = await maak(ik, r.id, "Meterkast"), tel = await mens(browser, null, true); await naar(tel, `#deel/wiki/${p.id}`); await schrijf(tel);
  const png = Buffer.from(await tel.evaluate(() => { const c = document.createElement("canvas"); c.width = 1200; c.height = 800; const x = c.getContext("2d")!; x.fillStyle = "#c33"; x.fillRect(0, 0, 1200, 800); return c.toDataURL("image/png").split(",")[1]; }), "base64");
  const kies = async (wat: string, naam: string, mimeType: string, buffer: Buffer) => { await knop(tel, "Iets invoegen").click(); const [f] = await Promise.all([tel.waitForEvent("filechooser"), dlg(tel).getByRole("button", { name: wat, exact: true }).click()]); await f.setFiles({ name: naam, mimeType, buffer }); };
  await kies("Foto", "kraan.png", "image/png", png); const beeld = veld(tel).locator("[data-s=beeld] img"); await expect(beeld).toBeVisible(); await expect.poll(() => beeld.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100);
  await beeld.click({ force: true }); await knop(tel, "Onderschrift").click(); await dlg(tel).locator("[name=onder]").fill("De hoofdkraan"); await dlg(tel).getByRole("button", { name: "Opslaan" }).click(); await knop(tel, "Klein").click(); await past(tel, "een foto gekozen");
  await kies("Bestand", "handleiding.txt", "text/plain", Buffer.from("Draai rechtsom.")); await expect(veld(tel)).toContainText("handleiding.txt"); await klaar(tel);
  await expect(blad(tel).locator("figure.klein figcaption")).toHaveText("De hoofdkraan"); expect(await tekstVan(tel, p.id)).toMatch(/^!\[De hoofdkraan\]\(bijlage:\d+ klein\)$/m); await expect(blad(tel).getByRole("link", { name: "handleiding.txt" })).toHaveAttribute("href", /^\/api\/wiki\/bijlage\/\d+\/inhoud/); await past(tel, "een pagina met een foto");
  await blad(tel).locator(".wiki-kijk").click(); await expect(tel.locator("#fileViewer")).toBeVisible(); await expect(tel.locator("#fileViewer img").first()).toBeVisible();
});

test("verwijzen: naar een pagina en een taak, een nieuwe pagina onderweg, en de naam loopt mee", async () => {
  const r = await ruimte(ik, "Huis"), ketel = await maak(ik, r.id, "Cv-ketel"), p = await maak(ik, r.id, "Welkom"), t = await vraag(ik, "POST", "/api/taken", { titel: "Loodgieter bellen" });
  await naar(ik, `#deel/wiki/${p.id}`); await schrijf(ik); await ik.keyboard.type("Zie [["); await dlg(ik).locator("[name=q]").fill("ketel"); await dlg(ik).getByRole("button", { name: "Cv-ketel" }).click(); await expect(veld(ik).locator(".wiki-ding")).toHaveText("Cv-ketel"); await expect(veld(ik)).toBeFocused();
  await ik.keyboard.type(" en "); await knop(ik, "Link of verwijzing").click(); await dlg(ik).locator("[name=q]").fill("loodgieter"); await dlg(ik).getByRole("button", { name: "Loodgieter bellen" }).click(); await expect(veld(ik).locator(".wiki-ding")).toHaveCount(2);
  await ik.keyboard.type(" of [["); await dlg(ik).locator("[name=q]").fill("Storingen"); await dlg(ik).getByRole("button", { name: "Nieuwe pagina: Storingen" }).click(); await expect(veld(ik).locator(".wiki-ding")).toHaveCount(3); await expect(tak(ik, "Storingen")).toBeVisible();
  await ik.keyboard.type(", www.voorbeeld.nl "); await klaar(ik); await expect(blad(ik).locator('a[href="https://www.voorbeeld.nl"]')).toBeVisible(); await expect(blad(ik).locator(".wiki-ding").nth(1)).toHaveAttribute("href", `#taken/${t.id}`);
  // Heet het later anders, dan staat het hier ook zo; en de ketel weet wie naar hem verwijst.
  const nu = await vraag(ik, "GET", `/api/wiki/paginas/${ketel.id}`); await vraag(ik, "PATCH", `/api/wiki/paginas/${ketel.id}`, { titel: "Ketel op zolder", basis: nu.gewijzigd }); await expect(blad(ik).locator(".wiki-ding").first()).toHaveText("Ketel op zolder", { timeout: 25_000 });
  await blad(ik).locator(".wiki-ding").first().click(); await expect(ik.locator("h1.wiki-titel, h2.wiki-titel")).toHaveText("Ketel op zolder"); await ik.locator(".wiki-voet summary", { hasText: "Verwijst hiernaartoe" }).click(); await expect(ik.locator(".wiki-voet")).toContainText("Welkom");
});

test("met tickets: van een pagina een ticket maken, en van een ticket een pagina", async () => {
  await vraag(ik, "PUT", "/api/uitbreidingen/tickets", { aan: true, anderen: true }); const r = await ruimte(ik, "Storingen"), p = await maak(ik, r.id, "Printer", "Eerst uit en aan.");
  // Zolang de pagina er nog niet is, staat haar menu er ook niet: een snelle tik zou niets doen.
  let laat = () => {}; const straks = new Promise<void>((r) => { laat = r; }), adres = `**/api/wiki/paginas/${p.id}`; await ik.context().route(adres, async (r) => { await straks; await r.fallback(); });
  await naar(ik, `#deel/wiki/${p.id}`); await expect(ik.locator(".wiki-kop")).toBeVisible(); await expect(ik.locator(".wiki-kop [data-doe=menu]")).toBeHidden(); laat(); await menu(ik, "Ticket maken"); await ik.context().unroute(adres); const f = ik.locator("#tkForm"); await expect(f).toContainText("Printer"); await f.locator("[name=titel]").fill("Printer pakt geen papier"); await f.locator("button.primary").click(); await expect(ik).toHaveURL(/#deel\/tickets\/\d+$/);
  // Onder de pagina staat het ticket.
  await naar(ik, `#deel/wiki/${p.id}`); await expect(ik.locator(".wiki-blad a[href^='#deel/tickets/']")).toHaveText(/Printer pakt geen papier/);
  // Andersom: de tekst van het ticket wordt een pagina, die meteen opengaat en bij het ticket staat.
  const t = await vraag(ik, "POST", "/api/tickets", { titel: "Scanner vastgelopen", tekst: "Stekker eruit helpt.", soort: "storing" }); await naar(ik, `#deel/tickets/${t.id}`); await ik.getByText("Meer doen").click(); await ik.getByText("Uitleg maken in de wiki").click(); await ik.locator("dialog[open]").getByRole("button", { name: "Maken" }).click();
  await expect(veld(ik)).toHaveText("Stekker eruit helpt."); await klaar(ik); expect((await vraag(ik, "GET", `/api/tickets/${t.id}`)).dingen.map((d: { titel: string }) => d.titel)).toEqual(["Scanner vastgelopen"]);
});

test("een trage verbinding: de knoppen boven een pagina komen pas als de pagina er is", async () => {
  const r = await ruimte(ik, "Traag"), p = await maak(ik, r.id, "Meterkast", "Achter de voordeur."), adres = `**/api/wiki/paginas/${p.id}`; let door = () => {}; const wacht = new Promise<void>((k) => { door = k; });
  await ik.context().route(adres, async (x) => { await wacht; await x.continue(); }); const kop = ik.locator(".wiki-kop"); await naar(ik, `#deel/wiki/${p.id}`); await expect(kop).toBeVisible();
  for (const wat of ["menu", "ster", "wissel"]) await expect(kop.locator(`[data-doe=${wat}]`)).toBeHidden();
  door(); await expect(blad(ik)).toContainText("Achter de voordeur."); await menu(ik, "Labels"); await expect(dlg(ik)).toContainText("Labels, met een komma ertussen"); await ik.keyboard.press("Escape"); await ik.context().unroute(adres);
});

test("samen: delen, tegelijk schrijven, een reactie, en wie alleen mag lezen", async ({ browser }) => {
  for (const n of ["Sanne", "Tim"]) await vraag(ik, "POST", "/api/users", { name: n, localpart: n.toLowerCase(), password: `${n.toLowerCase()}-password`, invite: false });
  const r = await ruimte(ik, "Ons huis"), p = await maak(ik, r.id, "Wifi", "Achter de tv."), uit = { wie: ik.locator("dialog[open]") }; await naar(ik, `#deel/wiki/r${r.id}`);
  await ik.locator(".wiki-koplinks").getByRole("button", { name: "Meer over deze ruimte" }).click(); await dlg(ik).getByRole("button", { name: "Delen" }).click();
  for (const [wie, wat] of [["sanne", "Samen schrijven"], ["tim", "Lezen en reageren"]]) { await uit.wie.locator("select").first().selectOption(`${wie}@browser.test`); await uit.wie.locator("select").nth(1).selectOption({ label: wat }); await uit.wie.getByRole("button", { name: "Uitnodigen" }).click(); await expect(uit.wie).toContainText(`${wat}, nog niet aangenomen`); }
  await ik.keyboard.press("Escape"); const sanne = await mens(browser, "sanne", true), tim = await mens(browser, "tim", true);
  for (const wie of [sanne, tim]) { await naar(wie, "#deel/wiki"); await expect(wie.locator("#wikiInvites")).toContainText("de wikiruimte Ons huis"); await past(wie, "een uitnodiging"); await wie.locator("#wikiInvites").getByRole("button", { name: "Aannemen" }).click(); await wie.locator(".wiki-rij", { hasText: "Ons huis" }).click(); await tak(wie, "Wifi").getByRole("link").click(); await expect(blad(wie)).toContainText("Achter de tv."); }
  await naar(ik, `#deel/wiki/${p.id}`); await schrijf(ik); await schrijf(sanne); await ik.keyboard.press("Control+End"); await ik.keyboard.type("\nHet wachtwoord hangt ernaast."); await expect(veld(sanne)).toContainText("ernaast.");
  await sanne.keyboard.press("Control+Home"); await sanne.keyboard.type("De router: "); await expect(veld(ik)).toContainText("De router: Achter de tv."); await expect(ik.locator(".wiki-mensen")).toContainText("Sanne"); await past(sanne, "samen schrijven op de telefoon"); await klaar(ik); await klaar(sanne);
  await expect.poll(() => tekstVan(ik, p.id)).toBe("De router: Achter de tv.\nHet wachtwoord hangt ernaast."); await expect(blad(tim)).toContainText("De router", { timeout: 25_000 });
  // Tim leest en reageert; de knop om te schrijven heeft hij niet.
  await expect(tim.getByRole("button", { name: "Bewerken" })).toHaveCount(0); await tim.locator(".wiki-voet summary", { hasText: "Reacties" }).click(); await tim.locator(".wiki-reageer textarea").fill("Klopt dit nog?"); await tim.getByRole("button", { name: "Plaatsen" }).click(); await expect(tim.locator(".wiki-reacties")).toContainText("Klopt dit nog?"); await past(tim, "reacties");
  await expect(ik.locator(".wiki-voet summary", { hasText: "Reacties" })).toContainText("1", { timeout: 25_000 }); await ik.locator(".wiki-voet summary", { hasText: "Reacties" }).click(); await expect(ik.locator(".wiki-reacties")).toContainText("Tim");
});

test("ordenen: slepen, verplaatsen, labels, zoeken, een eerdere versie en de prullenbak", async () => {
  const r = await ruimte(ik, "Huis"), a = await maak(ik, r.id, "Keuken", "Oven op 180."), b = await maak(ik, r.id, "Badkamer", LANG); await naar(ik, `#deel/wiki/${b.id}`);
  await tak(ik, "Badkamer").dragTo(tak(ik, "Keuken"), { targetPosition: { x: 80, y: 30 } }); await expect.poll(async () => (await vraag(ik, "GET", `/api/wiki/paginas/${b.id}`)).boven).toBe(a.id); await expect(ik.locator(".wiki-pad")).toContainText("Keuken");
  await menu(ik, "Verplaatsen"); await dlg(ik).locator("[name=boven]").selectOption(""); await dlg(ik).getByRole("button", { name: "Verplaatsen" }).click(); await expect(ik.locator(".wiki-pad")).not.toContainText("Keuken"); await ik.locator("#melding").getByRole("button").first().click(); await expect(ik.locator(".wiki-pad")).toContainText("Keuken");
  await menu(ik, "Labels"); await dlg(ik).locator("[name=labels]").fill("klus, Nat"); await dlg(ik).getByRole("button", { name: "Opslaan" }).click(); await ik.locator(".wiki-label", { hasText: "nat" }).click(); await expect(ik.locator(".wiki-lijst .wiki-rij")).toHaveCount(1); await ik.locator(".wiki-lijst .wiki-rij").click();
  await ik.locator(".wiki-zoek").fill("óven"); await expect(ik.locator(".wiki-lijst .wiki-rij")).toContainText("Keuken"); await ik.locator(".wiki-zoek").fill("");
  // Een eerdere versie bekijken en terugzetten.
  await schrijf(ik); await ik.keyboard.press("Control+a"); await ik.keyboard.type("Alles weg."); await klaar(ik); await expect(blad(ik)).toHaveText("Alles weg."); await menu(ik, "Eerdere versies"); await dlg(ik).locator("[data-doe]").first().click();
  await expect(dlg(ik).locator(".wiki-anders.eraf")).toContainText("Kraan ontkalken."); await expect(dlg(ik).locator(".wiki-anders.erbij")).toContainText("Alles weg."); await dlg(ik).getByRole("button", { name: "Deze versie terugzetten" }).click(); await expect(blad(ik)).toHaveText(LANG);
  // Weggooien met alles eronder, en terug.
  await naar(ik, `#deel/wiki/${a.id}`); await menu(ik, "Weggooien"); await expect(tak(ik, "Keuken")).toHaveCount(0); await naar(ik, "#deel/wiki"); await ik.getByRole("link", { name: "Prullenbak" }).click(); await expect(ik.locator(".wiki-over")).toContainText("met 1 pagina eronder"); await ik.getByRole("button", { name: "Terugzetten" }).click(); await expect(ik.locator(".wiki-over")).toContainText("De prullenbak is leeg.");
  expect((await vraag(ik, "GET", `/api/wiki/paginas/${b.id}`)).boven).toBe(a.id);
});

test("zonder verbinding: lezen, zoeken en doorschrijven, en daarna komt het samen", async ({ browser }) => {
  const r = await ruimte(ik, "Vakantie"), p = await maak(ik, r.id, "Inpakken", "Tent"); await maak(ik, r.id, "Heenreis", "Via Luxemburg."); const tel = await mens(browser, null, true);
  await naar(tel, "#instellingen/offline"); await tel.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }); }); });
  await tel.reload(); await tel.locator("#offlineForm button.primary").click(); await expect(tel.locator("#offlineMessage")).toContainText("Ingeschakeld"); await naar(tel, "#deel/wiki"); await klaargezet(tel); await expect.poll(async () => (await antwoord(tel, `/api/wiki/paginas/${p.id}`))?.tekst, { timeout: 20_000 }).toBe("Tent");
  await tel.context().setOffline(true); await tel.goto("/#deel/wiki"); await tel.reload(); await tel.locator(".wiki-rij", { hasText: "Vakantie" }).click(); await tak(tel, "Heenreis").getByRole("link").click(); await expect(blad(tel)).toContainText("Luxemburg");
  await tel.goto(`/#deel/wiki/${p.id}`); await schrijf(tel); await tel.keyboard.press("Control+End"); await tel.keyboard.type("\nSlaapzak"); await expect(tel.locator(".wiki-stand")).toContainText("Nog niet"); await klaar(tel); await expect(blad(tel)).toContainText("Slaapzak");
  // Intussen verandert iemand anders ook iets: allebei blijft staan.
  const nu = await vraag(ik, "GET", `/api/wiki/paginas/${p.id}`); await vraag(ik, "PATCH", `/api/wiki/paginas/${p.id}`, { tekst: "Zaklamp\nTent", basis: nu.gewijzigd }); await tel.context().setOffline(false);
  await expect.poll(() => tekstVan(ik, p.id), { timeout: 25_000 }).toBe("Zaklamp\nTent\nSlaapzak");
});

test("in het Engels", async () => {
  const r = await ruimte(ik, "House"), p = await maak(ik, r.id, "Heating", "In the attic."); await naar(ik, "#deel/wiki"); const en = await inTaal(ik, "en"); open.push(en); await naar(en, `#deel/wiki/${p.id}`); await en.getByRole("button", { name: "Edit", exact: true }).click(); await expect(en.locator(".schrijft")).toBeVisible(); await en.getByRole("button", { name: "Done", exact: true }).click(); await expect(blad(en)).toBeVisible(); await past(en, "een pagina in het Engels");
});
