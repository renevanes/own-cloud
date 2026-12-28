/** Dingen naar een andere omgeving: één tik bij het ding zelf, of een heleboel tegelijk (web/features/verplaatsen.js). */
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import sharp from "sharp";

const foto = async (page: Page, n: string) => { if (process.env.KIJK) { await page.waitForTimeout(350); await page.screenshot({ path: `${process.env.KIJK}/verplaats-${n}.png` }); } };
const naar = (page: Page, waar: string) => page.evaluate((h) => { location.hash = h; }, waar);
const binnen = async (page: Page, waar: string) => { await page.goto(`/#${waar}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); };
async function begin(request: APIRequestContext) {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const doe = async (method: "get" | "post" | "put", url: string, data?: object) => { const r = await request[method](url, { headers, data }); expect(r.ok(), `${method} ${url}: ${r.status()}`).toBe(true); return r.json(); };
  await doe("post", "/api/omgevingen/begin", {}); const [prive, werk] = (await doe("get", "/api/omgevingen")).lijst; return { doe, prive, werk, headers };
}

test("op de telefoon: een mail, afspraak, taak, contact, notitie en bestand elk met één tik naar Werk", async ({ page, request }) => {
  test.setTimeout(120_000);
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); const { doe, prive, werk } = await begin(request);
  const agenda = (await doe("get", "/api/calendars"))[0].id, om = new Date().setHours(34, 0, 0, 0); await doe("post", "/api/events", { calendar_id: agenda, title: "Overleg Acme", start: om, end: om + 36e5 });
  await doe("post", "/api/taken", { titel: "Offerte maken" }); await doe("post", "/api/contacts", { name: "Piet Acme", email: "piet@acme.test" }); await doe("post", "/api/notities", { titel: "Idee voor Acme" });
  const map = (await doe("post", "/api/bestanden/map", { naam: "Klanten" })).id; await doe("post", "/api/bestanden/map", { naam: "Acme", map });
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "mail");
  const d = page.locator("dialog:modal").last(), melding = page.locator("#melding"), werkKnop = d.getByRole("button", { name: /^Werk/ }), knop = page.locator(".bovenbalk .omg-knop"), hier = async (o: { id: number }, soort: string) => (await doe("get", `/api/omgevingen/${o.id}/los?soort=${soort}&q=acme`)).items.length;
  const open = async (naam: string) => { await knop.click(); await d.getByRole("button", { name: naam, exact: true }).click(); await expect(knop).toHaveText(naam); };

  // Mail: het gesprek krijgt een ander rondje, en in Privé is het er dan niet meer.
  const eerste = page.locator("#messages li[data-id]").first(), onderwerp = (await eerste.locator(".subj").innerText()).trim(); await eerste.click(); const chip = page.locator("#reader [data-act=omgeving]"); await page.locator("#reader .lees-kort").click(); await expect(chip).toHaveText("Privé"); await foto(page, "mail"); await chip.click();
  await expect(d).toContainText("Het hele gesprek gaat mee"); await expect(d.locator("[name=voortaan] option")).not.toHaveCount(0); await foto(page, "mail-kies"); await werkKnop.click(); await expect(melding).toContainText("Verplaatst naar Werk"); await expect(chip).toHaveText("Werk"); await foto(page, "mail-klaar");
  await page.locator("#reader [data-act=back]").click(); await open("Privé"); await expect(page.locator("#messages")).not.toContainText(onderwerp); await open("Werk"); await expect(page.locator("#messages")).toContainText(onderwerp); await foto(page, "mail-werk");
  await page.locator("#messages .ava").first().click(); await page.locator("#selectieBalk [data-doe=omgeving]").click(); await expect(d).toContainText("In welke omgeving"); await d.getByRole("button", { name: /^Privé/ }).click(); await expect(page.locator("#messages")).not.toContainText(onderwerp); await melding.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(page.locator("#messages")).toContainText(onderwerp); await open("Alles");

  await naar(page, "agenda"); await page.locator("#calGrid .day", { hasText: "Overleg Acme" }).click(); await page.locator("#dayList").getByText("Overleg Acme").click(); await expect(page.locator("#eventDlg")).toBeVisible(); await foto(page, "afspraak"); await page.locator("#eventDlg [data-naar]").click(); await expect(werkKnop).toContainText("Krijgt daar een nieuwe agenda"); await foto(page, "afspraak-kies"); await werkKnop.click();
  await expect(page.locator("dialog:modal")).toHaveCount(0); expect(await hier(werk, "afspraak")).toBe(1); await melding.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(melding).toContainText("Alles staat weer waar het stond"); expect(await hier(prive, "afspraak")).toBe(1);

  await naar(page, "taken"); await page.locator("#taskList").getByText("Offerte maken").click(); await foto(page, "taak");
  await d.locator("[name=notitie]").fill("Nog niet bewaard"); await d.locator("[data-naar]").click(); await expect(d).toContainText("Sla eerst op wat je wijzigde"); await d.getByRole("button", { name: "Sluiten" }).click(); await d.locator("form button.primary").click(); await page.locator("#taskList").getByText("Offerte maken").click(); await d.locator("[data-naar]").click(); await d.getByText("Kopie maken, dit blijft ook staan").click(); await werkKnop.click(); await expect(melding).toContainText("Kopie gemaakt in Werk"); await expect(page.locator("#taskList [data-open]")).toHaveCount(2);

  await naar(page, "contacten"); await page.locator("#contactList").getByText("Piet Acme").click(); await foto(page, "contact"); await page.locator("#contactForm [data-naar]").click(); await werkKnop.click(); await expect(melding).toContainText("Verplaatst naar Werk"); expect(await hier(werk, "contact")).toBe(1);

  await naar(page, "notities"); await page.locator("#noteList").getByText("Idee voor Acme").click(); await foto(page, "notitie"); await page.locator("#noteEditor [data-naar]").click(); await werkKnop.click(); await expect(melding).toContainText("Verplaatst naar Werk"); expect(await hier(werk, "notitie")).toBe(1);

  // Een map die in een andere map zit, ook in een map die je zelf kiest.
  const dossier = (await doe("post", "/api/bestanden/map", { naam: "Dossier" })).id; await doe("put", `/api/omgevingen/${werk.id}/dingen`, { soort: "bestand", ids: [dossier] }); await page.reload();
  await naar(page, `bestanden/${map}`); await page.locator("#fileList").getByRole("button", { name: "Meer voor Acme" }).click(); await d.getByRole("button", { name: "Naar een andere omgeving" }).click(); await d.getByRole("button", { name: "Zelf een plek kiezen" }).click(); await d.getByLabel("Waar moet het in").selectOption({ label: "Dossier" }); await foto(page, "plek"); await d.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await expect(melding).toContainText("Verplaatst naar Werk");
  expect((await doe("get", `/api/bestanden?map=${dossier}`)).items.map((f: { naam: string }) => f.naam)).toEqual(["Acme"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});

test("het hele postvak in één keer: vanuit een mail en vanuit Verplaatsen, en met één tik terug", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); const { doe, prive, werk } = await begin(request), club = (await doe("post", "/api/omgevingen", { naam: "Club", soort: "samenwerking", kleur: "#8a5a00" })).id; for (const subject of ["Oude rekening", "Kaartjes"]) await request.post("/__test/mail", { data: { subject } });
  const mails = async (o: number) => (await doe("get", `/api/mail/messages?folder=inbox&omgeving=${o}`)).length as number, alle = await mails(prive.id); expect(alle).toBeGreaterThan(1);
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "mail"); const d = page.locator("dialog:modal").last(), melding = page.locator("#melding"), mee = d.getByText("dat je zelf ergens anders zette");
  // Vanuit een mail: eerst het gesprek, en één tik verder het hele postvak.
  await page.locator("#messages li[data-id]").first().click(); await page.locator("#reader .lees-kort").click(); await page.locator("#reader [data-act=omgeving]").click(); await d.getByRole("button", { name: "Het hele postvak verplaatsen" }).click();
  await expect(d).toContainText("Mijn postvak"); await expect(d).toContainText("Alle mail gaat mee, ook wat er nog bij komt"); await expect(mee).toHaveCount(0); await foto(page, "vak-kies"); await d.getByRole("button", { name: "Terug", exact: true }).click(); await expect(d).toContainText("Het hele gesprek gaat mee"); await d.getByRole("button", { name: "Het hele postvak verplaatsen" }).click();
  await d.getByRole("button", { name: /^Werk/ }).click(); await expect(melding).toContainText("Mijn postvak staat nu in Werk"); await foto(page, "vak-klaar"); expect([await mails(prive.id), await mails(werk.id)]).toEqual([0, alle]);
  await melding.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(melding).toContainText("Alles staat weer waar het stond"); expect([await mails(prive.id), await mails(werk.id)]).toEqual([alle, 0]);

  // Eén gesprek staat bij de club: dat gaat alleen mee als je dat aanvinkt. Vanuit Verplaatsen, samen met een agenda en mappen.
  const los = (await doe("get", "/api/mail/messages?folder=inbox"))[0].id; await doe("post", `/api/omgevingen/${club}/breng`, { keuze: [{ soort: "bericht", ids: [los] }] }); const bijClub = await mails(club); for (const naam of ["Huis", "Auto", "School", "Reizen"]) await doe("post", "/api/bestanden/map", { naam });
  await page.reload(); await naar(page, "instellingen/omgevingen"); const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), rij = (naam: string) => d.locator(".omg-soorten li", { hasText: naam }); await sec.getByRole("button", { name: "Verplaatsen", exact: true }).click();
  await expect(rij("Mijn postvak")).toContainText("@"); await expect(rij("Mijn taken")).toContainText("Takenlijst"); await expect(d.getByRole("button", { name: "Verder" })).toBeDisabled(); await expect(d.getByLabel("Zoeken op woord")).toBeHidden(); await foto(page, "heel");
  await rij("Mijn postvak").getByRole("checkbox").check(); await d.getByRole("button", { name: "Zelf kiezen: Mappen" }).click(); await d.getByLabel("Auto").check(); await d.getByLabel("Huis").check(); await foto(page, "heel-mappen"); await d.getByRole("button", { name: "Klaar" }).click(); await expect(rij("Mappen")).toContainText("2 van 4 gekozen"); await d.getByLabel("Naar").selectOption({ label: "Werk" });
  await d.getByRole("button", { name: "Verder" }).click(); await expect(d).toContainText("Van Privé naar Werk"); await expect(mee).toHaveCount(1); await foto(page, "heel-verder"); await d.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await expect(melding).toContainText("3 verplaatst naar Werk"); expect([await mails(prive.id), await mails(werk.id), await mails(club)]).toEqual([0, alle - bijClub, bijClub]);
  await sec.getByRole("button", { name: "Eerder verplaatst" }).click(); await expect(d).toContainText("Postvakken: 1, Bestanden en mappen: 2"); await foto(page, "heel-eerder"); await d.locator("li", { hasText: "Postvakken: 1" }).getByRole("button", { name: "Terugzetten" }).click(); await expect(d.locator("li")).toHaveCount(1); await d.getByRole("button", { name: "Sluiten" }).click(); expect(await mails(prive.id)).toBe(alle - bijClub);

  // Bij Postvakken, en dan met dat ene gesprek erbij.
  await naar(page, "instellingen/postvakken"); await page.getByRole("button", { name: /^Hele postvak naar een andere omgeving/ }).click(); await expect(mee).toHaveCount(1); await mee.click(); await foto(page, "vak-mee"); await d.getByRole("button", { name: /^Werk/ }).click(); await expect(melding).toContainText("Mijn postvak staat nu in Werk"); expect([await mails(werk.id), await mails(club)]).toEqual([alle, 0]);
  // Een agenda gaat op dezelfde manier, en kan nu ook met één tik terug.
  await naar(page, "instellingen/omgevingen"); await sec.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await d.getByRole("button", { name: "Losse dingen" }).click(); await expect(d.getByLabel("Zoeken op woord")).toBeVisible(); await d.getByRole("button", { name: "In zijn geheel" }).click(); await expect(rij("Mijn postvak")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]);
});

test("veel tegelijk: zoeken op een bedrijf, zelf kiezen, voortaan ook, en later alles terug", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); const { doe, prive, werk } = await begin(request);
  for (const naam of ["Piet", "Els", "Kees"]) await doe("post", "/api/contacts", { name: `${naam} Acme`, email: `${naam.toLowerCase()}@acme.test` }); for (let i = 1; i <= 60; i++) await doe("post", "/api/notities", { titel: `Notitie ${i}`, tekst: i % 2 ? "acme.test" : "thuis" });
  await page.setViewportSize({ width: 1280, height: 800 }); await binnen(page, "instellingen/omgevingen");
  const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), d = page.locator("dialog:modal"), melding = page.locator("#melding"), rij = (naam: string) => d.locator(".omg-soorten li", { hasText: naam });
  await sec.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await d.getByRole("button", { name: "Losse dingen" }).click(); await expect(rij("Notities")).toContainText("60"); await expect(d.getByRole("button", { name: "Verder" })).toBeDisabled(); await foto(page, "veel");
  await d.getByLabel("Zoeken op woord").fill("@acme.test"); await expect(rij("Notities")).toContainText("30"); await expect(rij("Contacten")).toContainText("3"); await rij("Contacten").getByRole("checkbox").check();
  await rij("Notities").getByRole("button").click(); await expect(d.locator(".omg-kies label")).toHaveCount(30); await d.locator(".omg-kies input").first().check(); await d.locator(".omg-kies input").nth(1).check(); await foto(page, "zelf"); await d.getByRole("button", { name: "Klaar" }).click(); await expect(rij("Notities")).toContainText("2 van 30 gekozen"); await expect(d).toContainText("5 gekozen"); await foto(page, "gekozen");
  await d.getByRole("button", { name: "Verder" }).click(); await expect(d).toContainText("Van Privé naar Werk"); await foto(page, "verder"); await d.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await expect(melding).toContainText("5 verplaatst naar Werk"); await expect(d).toHaveCount(0);
  const n = async (o: { id: number }, soort: string) => (await doe("get", `/api/omgevingen/${o.id}/los/telling`))[soort]; expect([await n(werk, "contact"), await n(werk, "notitie"), await n(prive, "notitie")]).toEqual([3, 2, 58]);
  await sec.getByRole("button", { name: "Eerder verplaatst" }).click(); await expect(d).toContainText("Contacten: 3, Notities: 2"); await expect(d).toContainText("Van Privé naar Werk"); await foto(page, "eerder"); await d.getByRole("button", { name: "Terugzetten" }).click(); await expect(d).toContainText("Je hebt nog niets verplaatst."); expect(await n(prive, "notitie")).toBe(60); await d.getByRole("button", { name: "Sluiten" }).click();

  // Meer dan één bladzijde, met alles aan en één uitzondering; daarna mail van een adres, voortaan ook.
  await sec.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await d.getByRole("button", { name: "Losse dingen" }).click(); await rij("Notities").getByRole("button").click(); await d.locator("[data-alles]").check(); await d.getByRole("button", { name: "Meer laden" }).click(); await expect(d.locator(".omg-kies input:checked")).toHaveCount(60); await d.locator(".omg-kies input").nth(55).uncheck(); await expect(d).toContainText("59 gekozen"); await d.getByRole("button", { name: "Klaar" }).click();
  await d.getByRole("button", { name: "Verder" }).click(); await d.getByText("Kopieën maken, alles blijft ook in Privé").click(); await d.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await expect(melding).toContainText("59 kopieën gemaakt in Werk"); expect([await n(werk, "notitie"), await n(prive, "notitie")]).toEqual([59, 60]);
  const adres = (await doe("get", "/api/mail/messages?folder=inbox"))[0].from_addr; await sec.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await d.getByRole("button", { name: "Losse dingen" }).click(); await d.getByLabel("Zoeken op woord").fill(adres); await rij("Mail").getByRole("checkbox").check(); await d.getByRole("button", { name: "Verder" }).click(); await d.getByText("hoort voortaan ook in Werk").click(); await d.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await expect(melding).toContainText("naar Werk");
  await naar(page, "instellingen/automatisch"); const auto = page.locator('.settings-sec[data-sec="automatisch"]'); await expect(auto).toContainText(`${adres}: Werk`); await auto.getByRole("button", { name: new RegExp(adres) }).click(); await expect(d).toContainText("Zet het gesprek in een omgeving: Werk"); await d.getByRole("button", { name: "Wijzigen" }).click(); await expect(d.locator("[name=omgeving] option:checked")).toHaveText("Werk"); await foto(page, "regel");
  expect(fouten).toEqual([]);
});

test("zoeken terwijl het tellen nog loopt: aanvinken kan pas als de lijst bij het nieuwe woord hoort", async ({ page, request }) => {
  const { doe } = await begin(request), adres = (await doe("get", "/api/mail/messages?folder=inbox"))[0].from_addr; await page.clock.install();
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "instellingen/omgevingen"); const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), d = page.locator("dialog:modal"), lijst = d.locator(".omg-soorten"), mail = lijst.locator("[data-soort=bericht]");
  // De eerste telling komt pas binnen als je al typt, en de klok staat even stil: het zoeken begint dus nog niet.
  let los = () => {}; const wacht = new Promise<void>((r) => { los = r; }); await page.context().route(/\/los\/telling$/, async (r) => { await wacht; await r.continue(); });
  await sec.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await d.getByRole("button", { name: "Losse dingen" }).click(); await expect(lijst).toContainText("Tellen"); await page.clock.pauseAt(Date.now() + 5000); await d.getByLabel("Zoeken op woord").fill(adres); los();
  await expect(mail).toBeAttached(); await expect(lijst).toHaveAttribute("inert"); await page.clock.resume();
  await expect(lijst).not.toHaveAttribute("inert"); await mail.check(); await expect(d.getByRole("button", { name: "Verder" })).toBeEnabled();
});

test("een voorstel: mail van wie je op je werk kent", async ({ page, request }) => {
  const { doe, werk } = await begin(request), adres = (await doe("get", "/api/mail/messages?folder=inbox"))[0].from_addr;
  const boek = (await doe("post", `/api/omgevingen/${werk.id}/thuis`, { soort: "adresboek" })).id; await doe("post", "/api/contacts", { name: "Van het werk", email: adres, boek });
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "instellingen/omgevingen"); const sec = page.locator('.settings-sec[data-sec="omgevingen"]'), d = page.locator("dialog:modal");
  await expect(sec.locator(".note")).toContainText("in Privé"); await foto(page, "voorstel"); await sec.getByRole("button", { name: "Bekijken" }).click(); await expect(d.locator(".omg-soorten input:checked")).toHaveCount(1); await foto(page, "voorstel-open"); await d.getByRole("button", { name: "Sluiten" }).click();
  await sec.getByRole("button", { name: "Nee, laat zo" }).click(); await expect(sec.locator(".note")).toHaveCount(0);
});

test("foto's kiezen aan de plaatjes, en in Foto's zelf", async ({ page, request }) => {
  const { doe, prive, werk, headers } = await begin(request); for (const [i, background] of ["#c8553d", "#588b8b", "#f28f3b"].entries()) expect((await request.post("/api/photos/upload", { headers, multipart: { lastModified: String(Date.UTC(2026, 5, 1 + i)), file: { name: `f${i}.png`, mimeType: "image/png", buffer: await sharp({ create: { width: 300, height: 300, channels: 3, background } }).png().toBuffer() } } })).ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 780 }); await binnen(page, "instellingen/omgevingen"); const d = page.locator("dialog:modal"), melding = page.locator("#melding"), n = async (o: { id: number }) => (await doe("get", `/api/omgevingen/${o.id}/los/telling`)).foto ?? 0;
  await page.locator('.settings-sec[data-sec="omgevingen"]').getByRole("button", { name: "Verplaatsen", exact: true }).click(); await d.getByRole("button", { name: "Losse dingen" }).click(); await d.getByRole("button", { name: "Zelf kiezen: Foto's" }).click(); await expect(d.locator(".omg-foto img")).toHaveCount(3); await d.locator(".omg-foto").nth(1).click(); await foto(page, "fotos");
  await d.getByRole("button", { name: "Klaar" }).click(); await d.getByRole("button", { name: "Verder" }).click(); await expect(d.getByText("Kopieën maken")).toHaveCount(0); await d.getByRole("button", { name: "Verplaatsen", exact: true }).click(); await expect(melding).toContainText("Verplaatst naar Werk"); expect([await n(prive), await n(werk)]).toEqual([2, 1]);
  await naar(page, "fotos"); await page.locator("#photoGrid .ph").first().waitFor(); await page.locator("#fotoKies").click(); await page.locator("#photoGrid .ph").nth(0).click(); await page.locator("#photoGrid .ph").nth(2).click(); await page.locator("#fotoBalk").getByRole("button", { name: /^Meer/ }).click(); await foto(page, "fotos-meer"); await d.getByRole("button", { name: /omgeving/i }).click(); await d.getByRole("button", { name: /^Werk/ }).click();
  await expect(melding).toContainText("2 verplaatst naar Werk"); expect([await n(prive), await n(werk)]).toEqual([0, 3]); await melding.getByRole("button", { name: "Ongedaan maken" }).click(); await expect(melding).toContainText("Alles staat weer"); expect([await n(prive), await n(werk)]).toEqual([2, 1]);
});
