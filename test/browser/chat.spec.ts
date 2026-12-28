import { test, expect, type Browser, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { antwoord, klaargezet, past, staatEr } from "./toestel.js";
import { volgLaden } from "../helpers/kaders.js";

/** Chat: met zijn tweeën en in een groep, op de computer en op de telefoon, met foto's, zonder verbinding en met een gast. */
const errors: string[] = [], open: Page[] = [];
async function mens(browser: Browser, user: string | null, telefoon = false) {
  const page = await (await browser.newContext({ locale: "nl-NL", baseURL: ADRES, ...(telefoon ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 } }) })).newPage();
  open.push(page); page.on("pageerror", (e) => errors.push(e.message)); await page.addInitScript(volgLaden); await page.goto("/");
  await page.evaluate(async (u) => { await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); }, user);
  return page;
}
const vraag = (page: Page, methode: string, pad: string, body?: object): Promise<any> => page.evaluate(async ([m, u, b]) => {
  const r = await fetch(u as string, { method: m as string, ...(b ? { headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}) }); if (!r.ok) throw new Error(`${m} ${u}: ${r.status} ${await r.text()}`); return r.json();
}, [methode, pad, body ?? null] as const);
const naar = async (page: Page, hash: string) => { await page.goto(`/${hash}`); await page.reload(); await expect(page.locator("#app")).toBeVisible(); };
const zeg = (page: Page, g: number, tekst: string, meer = {}) => vraag(page, "POST", `/api/chat/${g}/berichten`, { tekst, sleutel: crypto.randomUUID(), ...meer });
const veld = (page: Page) => page.locator(".chat-invoer textarea"), wolk = (page: Page, tekst: string | RegExp) => page.locator(".chat-b", { hasText: tekst });
const stuur = async (page: Page, tekst: string) => { await veld(page).fill(tekst); await page.getByRole("button", { name: "Versturen" }).click(); };
const doe = async (page: Page, tekst: string, wat: string) => { const b = wolk(page, tekst).last(); await b.hover(); await b.locator(".chat-puntjes").click(); await page.locator("#chatDlg").getByRole("button", { name: wat }).click(); };

let ik: Page, id: Record<string, number>;
test.beforeEach(async ({ request, browser }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); ik = await mens(browser, null); await vraag(ik, "PUT", "/api/gebruik", { soort: "gezin" });
  for (const n of ["Sanne", "Tim"]) await vraag(ik, "POST", "/api/users", { name: n, localpart: n.toLowerCase(), password: `${n.toLowerCase()}-password`, invite: false });
  id = Object.fromEntries((await vraag(ik, "GET", "/api/chat/mensen")).mensen.map((m: { id: number; naam: string }) => [m.naam, m.id]));
});
test.afterEach(async () => { for (const p of open.splice(0)) await p.context().close(); expect(errors).toEqual([]); });

test("met zijn tweeën: meteen aankomen, zien dat de ander typt, antwoorden, wijzigen en weghalen", async ({ browser }) => {
  const sanne = await mens(browser, "sanne", true); await naar(sanne, "#vandaag");
  await naar(ik, "#deel/chat"); await ik.getByRole("button", { name: "Een gesprek beginnen" }).click(); await ik.locator("#chatDlg").getByRole("button", { name: "Sanne" }).click();
  await expect(ik.locator(".chat-naam")).toContainText("Sanne"); await expect(ik.locator(".chat-leeg")).toContainText("Zeg hallo tegen Sanne"); await expect(veld(ik)).toBeFocused();
  await ik.keyboard.type("Hoi <b>Sanne</b>, kijk op https://voorbeeld.nl/tent."); await ik.keyboard.press("Enter"); await expect(veld(ik)).toHaveValue(""); await expect(wolk(ik, "Hoi <b>Sanne</b>")).toHaveClass(/ik/);
  await expect(ik.locator(".chat-b a")).toHaveAttribute("href", "https://voorbeeld.nl/tent"); await expect(ik.locator(".chat-lijst")).toContainText("Jij: Hoi <b>Sanne</b>");
  // Sanne ziet het aantal op Meer en op de knop van Chat, en opent het van daaruit.
  await expect(sanne.locator('.tabs [data-tab="meer"] .bel-aantal')).toHaveText("1"); await sanne.locator('.tabs [data-tab="meer"]').click(); const tegel = sanne.locator('[data-tegel="deel-chat"]').first();
  await expect(tegel.locator(".bel-aantal")).toHaveText("1"); await tegel.click(); await past(sanne, "de lijst"); await sanne.locator(".chat-rij").click();
  await expect(sanne.locator(".chat-grens")).toBeVisible(); await expect(sanne.locator(".topbar")).toBeHidden(); await past(sanne, "het gesprek");
  await veld(sanne).pressSequentially("Leuk"); await expect(ik.locator(".chat-naam small")).toHaveText("Sanne typt…");
  await sanne.locator(".chat-puntjes").click(); await sanne.locator("#chatDlg").getByRole("button", { name: "Antwoorden" }).click(); await expect(sanne.locator(".chat-bij")).toContainText("Hoi <b>Sanne</b>");
  await stuur(sanne, "Leuk!"); await expect(wolk(ik, "Leuk!").locator(".chat-citaat")).toContainText("Hoi <b>Sanne</b>"); await expect(ik.locator(".chat-naam small")).toHaveText(""); await expect(ik.locator(".chat-lijst .bel-aantal")).toHaveCount(0);
  // Wijzigen en weghalen zie je bij de ander meteen.
  await doe(sanne, "Leuk!", "Wijzigen"); await expect(veld(sanne)).toHaveValue("Leuk!"); await stuur(sanne, "Heel leuk!"); await expect(wolk(ik, "Heel leuk!")).toContainText("Gewijzigd");
  sanne.on("dialog", (d) => d.accept()); await doe(sanne, "Heel leuk!", "Weghalen"); await expect(wolk(ik, "Dit bericht is weggehaald.")).toHaveCount(1); await expect(ik.locator(".chat-log")).not.toContainText("Heel leuk!");
  // Terug op de telefoon brengt je bij de lijst, met de balken weer in beeld.
  await sanne.locator(".chat-terug").click(); await expect(sanne.locator(".topbar")).toBeVisible(); await expect(sanne.locator(".chat-rij")).toHaveCount(1); await expect(sanne.locator('.tabs [data-tab="meer"] .bel-aantal')).toHaveCount(0);
});

test("met meer mensen: beginnen, een naam geven, iemand erbij en eruit, en stil zetten", async ({ browser }) => {
  const tim = await mens(browser, "tim", true); await naar(ik, "#deel/chat"); await ik.locator(".files-head [data-nieuw]").click(); await ik.locator("[data-samen]").click();
  await ik.locator("#chatDlg [name=naam]").fill("Weekend weg"); await expect(ik.locator("#chatDlg button.primary")).toBeDisabled(); await ik.locator("#chatDlg label.check", { hasText: "Sanne" }).click(); await ik.locator("#chatDlg button.primary").click();
  await expect(ik.locator(".chat-naam")).toContainText("Weekend weg"); await expect(ik.locator(".chat-log")).toContainText("Jij begon dit gesprek."); await stuur(ik, "Alleen voor Sanne");
  const menu = () => ik.locator(".chat-kop .icoonknop[data-menu]").click(), dlg = ik.locator("#chatDlg");
  await menu(); await dlg.getByRole("button", { name: "Iemand erbij zetten" }).click(); await dlg.locator("label.check", { hasText: "Tim" }).click(); await dlg.locator("button.primary").click(); await expect(ik.locator(".chat-log")).toContainText("Jij zette Tim erbij."); await stuur(ik, "Welkom Tim");
  // Tim ziet alleen wat er vanaf nu geschreven wordt.
  await naar(tim, "#deel/chat"); await tim.locator(".chat-rij", { hasText: "Weekend weg" }).click(); await expect(wolk(tim, "Welkom Tim")).toBeVisible(); await expect(tim.locator(".chat-log")).not.toContainText("Alleen voor Sanne");
  await expect(wolk(tim, "Welkom Tim").locator(".chat-van")).toHaveText("Owner"); await expect(tim.locator(".chat-naam small")).toHaveText("3 mensen"); await past(tim, "een gesprek met meer mensen"); await tim.locator(".chat-kop .icoonknop[data-menu]").click(); await past(tim, "het venster over een gesprek"); await tim.locator("#chatDlg [data-close]").click();
  await menu(); await dlg.getByRole("button", { name: "Naam veranderen" }).click(); await dlg.locator("[name=naam]").fill("Kamperen"); await dlg.locator("button.primary").click(); await expect(tim.locator(".chat-naam")).toContainText("Kamperen"); await expect(tim.locator(".chat-log")).toContainText("Owner noemde dit gesprek Kamperen.");
  await menu(); await dlg.getByRole("button", { name: "Stil zetten" }).click(); await expect(ik.locator(".chat-naam small")).toHaveText("3 mensen · stil"); await expect(ik.locator(".chat-rij .chat-eind .ic")).toHaveCount(1);
  ik.on("dialog", (d) => d.accept()); await menu(); await dlg.getByRole("button", { name: "Tim uit dit gesprek halen" }).click(); await expect(ik.locator(".chat-log")).toContainText("Jij haalde Tim uit dit gesprek.");
  await stuur(tim, "Hallo?"); await expect(tim.locator(".chat-b.fout")).toContainText("Dit gesprek is er niet meer");
});

test("foto's en bestanden: van je toestel en uit je cloud, bekijken, en een taak maken van een bericht", async ({ browser }) => {
  const g = (await vraag(ik, "POST", "/api/chat/gesprekken", { mens: id.Sanne })).id, sanne = await mens(browser, "sanne", true); await naar(ik, `#deel/chat/${g}`);
  const plaatje = Buffer.from(await ik.evaluate(async () => { const c = document.createElement("canvas"); c.width = 400; c.height = 300; c.getContext("2d")!.fillRect(20, 20, 200, 100); return c.toDataURL("image/png").split(",")[1]; }), "base64");
  await ik.getByRole("button", { name: "Foto of bestand meesturen" }).click(); const kiezer = ik.waitForEvent("filechooser"); await ik.locator("#chatMee").getByRole("button", { name: "Van dit apparaat" }).click();
  await (await kiezer).setFiles([{ name: "strand.png", mimeType: "image/png", buffer: plaatje }, { name: "paklijst.txt", mimeType: "text/plain", buffer: Buffer.from("tent") }]); await expect(ik.locator(".chat-mee li")).toHaveCount(2);
  await ik.getByRole("button", { name: "paklijst.txt: niet meesturen" }).click(); await expect(ik.locator(".chat-mee li")).toHaveCount(1);
  await ik.getByRole("button", { name: "Foto of bestand meesturen" }).click(); await ik.locator("#chatMee").getByRole("button", { name: "Uit je cloud" }).click(); await ik.locator('#bijlageDlg [data-uit="bestanden"]').click();
  await ik.locator("#bijlageDlg .meer-row", { hasText: "Chat" }).click(); await ik.locator("#bijlageDlg label", { hasText: "paklijst.txt" }).click(); await ik.locator("#bijlageDlg [data-klaar]").click(); await expect(ik.locator(".chat-mee li")).toHaveCount(2);
  await stuur(ik, "Morgen om 10 uur tent ophalen\nNeem de sleutel mee"); await expect(ik.locator(".chat-foto img")).toHaveJSProperty("complete", true);
  await naar(sanne, `#deel/chat/${g}`); await expect.poll(() => sanne.locator(".chat-foto img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0); await past(sanne, "een gesprek met bijlagen");
  await sanne.locator(".chat-foto").click(); await expect.poll(() => sanne.locator("#fileViewer img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(400); await sanne.locator("#fileViewer [data-more]").click(); await expect(sanne.locator("#chatMee").getByRole("link", { name: "Downloaden" })).toBeVisible();
  await sanne.locator("#chatMee [data-close]").first().click(); await sanne.locator("#fileViewer [data-shut]").click(); await expect(sanne.locator("#fileViewer")).toBeHidden(); await sanne.locator(".chat-bestand").click(); await expect(sanne.locator("#fileViewer")).toContainText("tent"); await sanne.locator("#fileViewer [data-shut]").click();
  await doe(sanne, "tent ophalen", "Taak van maken"); const taak = sanne.locator("#taskDlg"); await expect(taak.locator("[name=titel]")).toHaveValue(/tent ophalen/i); await expect(taak.locator("[name=datum]")).not.toHaveValue(""); await expect(taak.locator("[name=notitie]")).toHaveValue("Neem de sleutel mee");
});

test("zonder verbinding: gesprekken nalezen en doorzoeken, en je bericht wacht op je toestel en komt één keer aan", async ({ browser }) => {
  const g = (await vraag(ik, "POST", "/api/chat/gesprekken", { mens: id.Sanne })).id, sanne = await mens(browser, "sanne"); await zeg(sanne, g, "Neem je de slaapzak mee?");
  await naar(ik, "#instellingen/offline"); await ik.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }); }); });
  await ik.reload(); await ik.locator("#offlineForm button.primary").click(); await expect(ik.locator("#offlineMessage")).toContainText("Ingeschakeld"); // niets aangevinkt: alles
  await klaargezet(ik); expect(await staatEr(ik, new RegExp(`/api/chat/${g}\\?aantal=40$`))).toBe(true);

  await ik.context().setOffline(true); await ik.goto("/#deel/chat"); await ik.reload(); await expect(ik.locator("#app")).toBeVisible(); await ik.locator(".chat-rij", { hasText: "Sanne" }).click(); await expect(wolk(ik, "slaapzak")).toBeVisible();
  await stuur(ik, "Ja, en de lamp"); await expect(wolk(ik, "Ja, en de lamp")).toContainText("Gaat weg zodra er verbinding is"); await veld(ik).fill("Half getypt"); await ik.waitForTimeout(300);
  await ik.reload(); await expect(wolk(ik, "slaapzak")).toBeVisible(); await expect(wolk(ik, "Ja, en de lamp")).toHaveClass(/wacht/); await expect(veld(ik)).toHaveValue("Half getypt");
  const gevonden = await vraag(ik, "GET", "/api/zoeken?q=slaapzak"); expect(gevonden.groepen.map((x: { soort: string; items: { titel: string; sub: string; naar: string }[] }) => [x.soort, ...x.items.map((i) => [i.titel, i.sub, i.naar])])).toEqual([["chat", ["Neem je de slaapzak mee?", "Sanne", `#deel/chat/${g}/1`]]]);

  await ik.context().setOffline(false); await expect(ik.locator(".chat-b.wacht")).toHaveCount(0, { timeout: 25_000 }); await expect(wolk(ik, "Ja, en de lamp")).toHaveCount(1); await expect(veld(ik)).toHaveValue("Half getypt");
  expect((await vraag(sanne, "GET", `/api/chat/${g}`)).berichten.map((b: { tekst: string }) => b.tekst)).toEqual(["Neem je de slaapzak mee?", "Ja, en de lamp"]);
});

test("een lang gesprek: beginnen bij wat nieuw is, terugbladeren, en een oud bericht terugvinden", async ({ browser }) => {
  const g = (await vraag(ik, "POST", "/api/chat/gesprekken", { mens: id.Sanne })).id, sanne = await mens(browser, "sanne", true), bericht = (n: number) => ik.locator(".chat-b p", { hasText: new RegExp(`^Bericht ${n}$`) });
  await sanne.evaluate(async (g) => { for (let i = 1; i <= 110; i++) await fetch(`/api/chat/${g}/berichten`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tekst: i === 7 ? "De code van het hek is geëtst in de paal" : `Bericht ${i}`, sleutel: crypto.randomUUID() }) }); }, g);
  await naar(ik, `#deel/chat/${g}`); await expect(ik.locator(".chat-grens")).toBeInViewport(); await expect(bericht(1)).toBeInViewport(); await expect(ik.locator(".tabs [data-chat-nieuw]").first()).toHaveText("99+");
  await ik.locator("[data-nieuwste]").click(); await expect(bericht(110)).toBeInViewport(); await expect(ik.locator(".tabs [data-chat-nieuw]")).toHaveCount(0);
  await expect(bericht(60)).toHaveCount(0); await ik.locator(".chat-rol").evaluate((e) => { e.scrollTop = 0; }); await expect(bericht(60)).toHaveCount(1); await expect(bericht(72)).toBeInViewport();
  await ik.locator(".chat-zoek").fill("geetst"); await ik.locator(".chat-lijst .chat-rij", { hasText: "code van het hek" }).click(); await expect(wolk(ik, "code van het hek")).toBeInViewport(); await expect(bericht(110)).toHaveCount(0);
  // Wat er nu bij komt, meldt zich onderaan; je leest rustig verder waar je was.
  await zeg(sanne, g, "Net binnen"); await expect(ik.locator("[data-nieuwste]")).toBeVisible(); await expect(wolk(ik, "code van het hek")).toBeInViewport(); await ik.locator("[data-nieuwste]").click(); await expect(wolk(ik, "Net binnen")).toBeInViewport();
});

/** Op een trage telefoon duurt het even voor een half getypt bericht van de vorige keer uit de opslag komt. */
const traag = (page: Page) => page.addInitScript(() => { const o = CacheStorage.prototype.open; CacheStorage.prototype.open = async function (naam: string) { if (naam.includes("lade")) await new Promise((r) => setTimeout(r, 1500)); return o.call(this, naam); }; });
test("wat je meteen na het openen typt blijft staan, en wat er tijdens het laden binnenkomt mis je niet", async ({ browser }) => {
  const g = (await vraag(ik, "POST", "/api/chat/gesprekken", { mens: id.Sanne })).id, sanne = await mens(browser, "sanne", true); await zeg(sanne, g, "Ben je er?"); await traag(ik);
  await naar(ik, `#deel/chat/${g}`); await expect(wolk(ik, "Ben je er?")).toBeVisible(); await veld(ik).fill("Ja, ik kom"); await expect.poll(() => antwoord(ik, "/lade/chat-klad")).toEqual({ [g]: "Ja, ik kom" }); await expect(veld(ik)).toHaveValue("Ja, ik kom");
  await ik.reload(); await expect(wolk(ik, "Ben je er?")).toBeVisible(); await ik.locator(".chat-zoek").fill("ben"); await expect(veld(ik)).toHaveValue("Ja, ik kom"); await expect(ik.locator(".chat-zoek")).toBeFocused(); await ik.locator(".chat-zoek").fill(""); await ik.getByRole("button", { name: "Versturen" }).click(); await expect(wolk(ik, "Ja, ik kom")).toBeVisible(); await expect(veld(ik)).toHaveValue("");
  // Het blad is al opgehaald, en dan pas komt er een bericht: het antwoord van de server is nog onderweg.
  await expect.poll(() => vraag(ik, "GET", `/api/chat/${g}`).then((r) => r.berichten.length)).toBe(2); await naar(ik, "#deel/chat");
  await ik.context().route(`**/api/chat/${g}?aantal=40`, async (r) => { const a = await r.fetch(); await zeg(sanne, g, "Neem brood mee"); await new Promise((k) => setTimeout(k, 800)); await r.fulfill({ response: a }); }, { times: 1 });
  await ik.locator(".chat-rij", { hasText: "Sanne" }).click(); await expect(wolk(ik, "Ja, ik kom")).toBeVisible(); await expect(wolk(ik, "Neem brood mee")).toBeVisible({ timeout: 3000 });
  // Mislukt het ophalen van dat ene bericht, dan probeert het gesprek het zelf nog eens.
  await ik.context().route(`**/api/chat/${g}?na=*`, (r) => r.abort(), { times: 1 }); await zeg(sanne, g, "En kaas"); await expect(wolk(ik, "En kaas")).toBeVisible({ timeout: 4000 });
});

test("een gast ziet alleen het gesprek waar je hem bij zet, en schrijft daar mee", async ({ browser }) => {
  const link = (await vraag(ik, "POST", "/api/gasten", { naam: "Karel van buiten", email: "karel@elders.test", dagen: 30 })).inviteUrl as string, buiten = await browser.newContext({ locale: "nl-NL", baseURL: ADRES, viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const gast = await buiten.newPage(); open.push(gast); gast.on("pageerror", (e) => errors.push(e.message)); await gast.addInitScript(volgLaden);
  await gast.goto(link.replace(/^https?:\/\/[^/]+/, "")); for (const v of await gast.locator("#invite input[type=password]").all()) await v.fill("karel-password-1"); await gast.locator("#invite button.primary, #invite button[type=submit]").first().click(); await expect(gast.locator("#gast")).toBeVisible();
  await naar(ik, "#deel/chat"); await ik.locator("[data-nieuw]").first().click(); await ik.locator("#chatDlg").getByRole("button", { name: "Karel van buiten" }).click(); await expect(ik.locator(".chat-naam")).toContainText("Gast van buiten je cloud"); await stuur(ik, "Welkom Karel");
  await gast.reload(); await gast.locator("#gast .meer-row", { hasText: "1 nieuw bericht" }).click(); await expect(wolk(gast, "Welkom Karel")).toBeVisible(); await past(gast, "het gesprek van een gast"); await expect(gast.getByRole("button", { name: "Foto of bestand meesturen" })).toHaveCount(0);
  await stuur(gast, "Dank je"); await expect(wolk(ik, "Dank je")).toBeVisible(); await stuur(ik, "Tot zo"); await expect(wolk(gast, "Tot zo")).toBeVisible(); await gast.locator(".chat-terug").click(); await expect(gast.locator("#gast .meer-row")).toHaveCount(1);
  // Viel de lijn even weg, dan haalt de gast daarna zelf op wat hij miste: in de lijst, en in een open gesprek.
  await gast.locator("#gast .meer-row").click(); await expect(wolk(gast, "Tot zo")).toBeVisible(); await buiten.setOffline(true); await stuur(ik, "Neem je pas mee"); await expect(wolk(ik, "Neem je pas mee")).not.toHaveClass(/wacht/); await expect(wolk(gast, "Neem je pas mee")).toHaveCount(0);
  await buiten.setOffline(false); await expect(wolk(gast, "Neem je pas mee")).toBeVisible();
});
