/** Bestanden en Kluis naast elkaar: Kluismappen, soorten documenten, bladeren in Bestanden vanuit de Kluis, en kiezen waar je iets bewaart. */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { aanvraag } from "../helpers/formulierpdf.js";
import { KLUIS, kluisMaken } from "../helpers/kluisscherm.js";
const WW = "browser-test-password";
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(350).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
let auth: Record<string, string>, fouten: string[];
test.beforeEach(async ({ page, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(); auth = { authorization: `Bearer ${token}` }; fouten = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill(WW); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor();
});
test.afterEach(() => { expect(fouten).toEqual([]); });
const map = async (r: APIRequestContext, naam: string, ouder?: number) => (await (await r.post("/api/bestanden/map", { headers: auth, data: { naam, ...(ouder ? { map: ouder } : {}) } })).json()).id as number;
const bestand = async (r: APIRequestContext, naam: string, inMap?: number, buffer = Buffer.from(`inhoud van ${naam}`)) => (await (await r.post(`/api/bestanden/upload${inMap ? `?map=${inMap}` : ""}`, { headers: auth, multipart: { file: { name: naam, mimeType: "application/octet-stream", buffer } } })).json())[0].id as number;
const inMap = async (r: APIRequestContext, m?: number) => (await (await r.get(`/api/bestanden${m ? `?map=${m}` : ""}`, { headers: auth })).json()).items.map((f: { naam: string }) => f.naam) as string[];
const namen = (page: Page) => page.locator(".lijst .regel b"), tab = (page: Page, naam: string) => page.getByRole("tab", { name: naam });
const naarKluis = async (page: Page, hash = "") => { await page.goto("about:blank"); await page.goto(`/kluis/${hash}`); await openen(page); };
/** Openen, ook als de Kluis niet op de lijst begint. */
const openen = async (page: Page) => { await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Openen", exact: true }).click(); await expect(page.locator("[name=w]")).toHaveCount(0); };

test("een Kluismap: zichtbaar in Bestanden, en wat erin komt gaat op slot zodra de Kluis opengaat", async ({ page, request }) => {
  const m = await map(request, "Medisch"), sub = await map(request, "Uitslagen", m); await bestand(request, "brief.txt", m); await bestand(request, "bloed.txt", sub); await bestand(request, "vakantie.txt");
  await kluisMaken(page, auth); await shot(page, "kluis-leeg");
  await page.goto("/#bestanden"); await expect(page.locator("#kluisRij")).toContainText("Op slot, alleen jij kunt erbij"); await page.getByLabel("Meer voor Medisch").click(); await shot(page, "bestanden-meer"); await page.getByRole("link", { name: "Op slot zetten in je Kluis" }).click(); await openen(page);
  await expect(page.locator("#kluis")).toContainText("2 bestanden"); await expect(page.locator("#blijf")).toBeChecked(); await shot(page, "map-op-slot"); await page.locator("#zet").click();
  await expect(page.locator("#bezig")).toHaveText("2 bestanden staan nu op slot. Het origineel ligt in de prullenbak van Bestanden."); await expect(page.locator("h1")).toHaveText("Medisch"); await expect(namen(page)).toHaveText(["Uitslagen", "brief.txt"]);
  expect(await inMap(request, m)).toEqual(["Uitslagen"]); expect(await inMap(request, sub)).toEqual([]);
  // In Bestanden staat de map er nog, met een slotje. Nieuw erin: wacht, en gaat vanzelf op slot als je de Kluis opent.
  await bestand(request, "recept.txt", m); await page.goto("/#bestanden"); const rij = page.locator("#fileList li", { hasText: "Medisch" }); await expect(rij).toContainText("Kluismap"); await expect(page.locator("#kluisRij")).toContainText("1 bestand kan op slot"); await shot(page, "bestanden-kluismap");
  await page.goto(`/#bestanden/${m}`); await expect(page.locator("#filesNote")).toContainText("nog niet op slot"); await shot(page, "bestanden-in-kluismap"); await page.goto("/#bestanden");
  await rij.locator("[data-open]").click(); await openen(page); await expect(page.locator("#bezig")).toHaveText("1 bestand staat nu op slot."); await expect(page.locator("h1")).toHaveText("Medisch"); await expect(namen(page)).toHaveText(["Uitslagen", "recept.txt", "brief.txt"]);
  await page.locator(".regel", { hasText: "recept.txt" }).click(); await expect(page.locator(".kijker")).toContainText("inhoud van recept.txt"); await page.locator("#ks").click(); expect(await inMap(request, m)).toEqual(["Uitslagen"]);
  // Een andere naam, op beide plekken.
  await page.locator("#terug").click(); await expect(page.locator(".regel", { hasText: "Medisch" })).toContainText("staat ook in Bestanden"); await shot(page, "kluis-met-kluismap"); await page.getByLabel("Meer voor Medisch").click(); await page.locator("[data-doe=naam]").click(); await page.locator("dialog [name=n]").fill("Gezondheid"); await page.getByRole("button", { name: "Opslaan" }).click(); await expect(namen(page)).toHaveText(["Gezondheid"]); expect(await inMap(request)).toContain("Gezondheid");
  // Weer een gewone map, met alles terug op zijn plek.
  await page.getByLabel("Meer voor Gezondheid").click(); await page.locator("[data-doe=uit]").click(); await expect(page.locator("#kluis")).toContainText("3 bestanden"); await shot(page, "weer-gewoon"); await page.getByRole("button", { name: "Ja, met alles terug naar Bestanden" }).click();
  await expect(page.locator("#bezig")).toHaveText("De map Gezondheid staat nu in Bestanden."); await expect(namen(page)).toHaveCount(0); expect(await inMap(request, m)).toEqual(["Uitslagen", "brief.txt", "recept.txt"]); expect(await inMap(request, sub)).toEqual(["bloed.txt"]);
  await page.goto("/#bestanden"); await expect(page.locator("#fileList li", { hasText: "Gezondheid" })).not.toContainText("Kluismap");
});

test("wat volgens je keuzes in de Kluis hoort staat klaar; jij beslist", async ({ page, request }) => {
  const werk = await map(request, "Werk"); await bestand(request, "Paspoort Rene.txt"); await bestand(request, "Loonstrook juni.txt", werk); await bestand(request, "Testament.txt"); await bestand(request, "foto van zee.txt"); await kluisMaken(page, auth);
  await expect(page.locator(".let-op")).toContainText("2 bestanden horen volgens je keuzes in je Kluis."); await shot(page, "kluis-voorstel"); await page.locator(".let-op").click(); await expect(namen(page)).toHaveText(["Paspoort Rene.txt", "Testament.txt"]); await shot(page, "wacht");
  // Eén laat je staan, de ander gaat op slot, in een map voor die soort.
  await page.getByRole("checkbox", { name: /Paspoort/ }).uncheck(); await page.locator("#laat").click(); await expect(namen(page)).toHaveText(["Paspoort Rene.txt"]); await page.locator("#zet").click(); await expect(page.locator("#bezig")).toContainText("1 bestand staat nu op slot."); await expect(namen(page)).toHaveText(["Identiteitsbewijzen"]); await expect(page.locator(".let-op")).toHaveCount(0);
  expect(await inMap(request)).toEqual(["Werk", "foto van zee.txt", "Testament.txt"]);
  // Zelf kiezen: loonstroken horen er ook in, en voortaan alles vanzelf.
  await page.goto("/#instellingen/kluisgedrag"); const sec = page.locator("section[data-sec=kluisgedrag]"), klaar = sec.locator("[role=status]"), blok = (n: string) => sec.locator("summary", { hasText: n }).click(); await expect(sec).toContainText("Een Kluismap staat gewoon in Bestanden"); await shot(page, "keuzes-mappen");
  await blok("Soorten documenten"); await expect(sec).toContainText("Te herkennen aan: loonstrook, salaris"); await shot(page, "keuzes-soorten"); await sec.locator("[name=geld]").selectOption("kluis"); await expect(klaar).toHaveText("Opgeslagen."); await sec.locator("#kluiswoorden").fill("zee, , ZEE"); await sec.locator("#kluiswoorden").blur(); await expect(sec.locator("#kluiswoorden")).toHaveValue("zee");
  await blok("Op slot zetten"); await expect(sec).toContainText("Van 1 bestand koos je dat het in Bestanden blijft."); await sec.locator("[name=hoe]").selectOption("alles"); await expect(klaar).toHaveText("Opgeslagen."); await shot(page, "keuzes-slot"); await blok("Wat je in de Kluis maakt"); await shot(page, "keuzes-bewaren"); await blok("Goed om te weten"); await shot(page, "keuzes-weten");
  await naarKluis(page); await expect(page.locator("#bezig")).toHaveText("2 bestanden staan nu op slot."); await expect(namen(page)).toHaveText(["Geld", "Identiteitsbewijzen", "Op slot"]); expect(await inMap(request)).toEqual(["Werk", "Testament.txt"]); expect(await inMap(request, werk)).toEqual([]);
});

test("vanuit de Kluis bladeren, zoeken en kiezen in Bestanden, en terug naar een map die je zelf kiest", async ({ page, request }) => {
  const werk = await map(request, "Werk"), diep = await map(request, "Contracten", werk); await map(request, "Archief"); for (const n of ["een.txt", "twee.txt", "drie.txt"]) await bestand(request, n, diep); await bestand(request, "los.txt"); await kluisMaken(page, auth);
  await tab(page, "Bestanden").click(); await expect(namen(page)).toHaveText(["Archief", "Werk", "los.txt"]); await shot(page, "kluis-bestanden"); await page.locator(".regel", { hasText: "los.txt" }).click(); await expect(page.locator(".kijker pre")).toHaveText("inhoud van los.txt"); await page.getByRole("button", { name: "Op slot zetten", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("los.txt"); await shot(page, "bestand-op-slot"); await page.locator("#zet").click(); await expect(page.locator("#bezig")).toHaveText("1 bestand staat nu op slot. Het origineel ligt in de prullenbak van Bestanden."); await expect(namen(page)).toHaveText(["los.txt"]);
  await tab(page, "Bestanden").click(); await expect(namen(page)).toHaveText(["Archief", "Werk"]); await page.locator("#zoek").fill("DRIE"); await expect(namen(page)).toHaveText(["drie.txt"]); await expect(page.locator(".regel small")).toContainText("in Werk / Contracten"); await page.locator("#zoek").fill(""); await expect(namen(page)).toHaveCount(2);
  await page.locator(".regel", { hasText: "Werk" }).click(); await page.locator(".regel", { hasText: "Contracten" }).click(); await expect(page.locator("h1")).toHaveText("Contracten"); await page.locator("#meer").click(); await page.getByRole("checkbox", { name: /een.txt/ }).check(); await page.getByRole("checkbox", { name: /twee.txt/ }).check(); await shot(page, "meer-kiezen"); await page.getByRole("button", { name: "Op slot zetten (2)" }).click();
  await expect(page.locator("h1")).toHaveText("2 bestanden"); await page.locator("#zet").click(); await expect(page.locator("#bezig")).toContainText("2 bestanden staan nu op slot."); expect(await inMap(request, diep)).toEqual(["drie.txt"]);
  // Terug: waar het stond staat klaar, maar je kiest zelf een andere map.
  await page.getByLabel("Meer voor een.txt").click(); await page.locator("[data-doe=uit]").click(); await expect(page.locator("#naar")).toHaveText("Contracten"); await shot(page, "naar-bestanden"); await page.locator("#naar").click(); const kiezer = page.locator("dialog.kiezer"); await kiezer.locator("[data-op]").click(); await kiezer.locator("[data-op]").click(); await shot(page, "map-kiezen");
  await kiezer.getByRole("button", { name: "Archief" }).click(); await expect(kiezer).toContainText("Hier zijn geen mappen."); await kiezer.getByRole("button", { name: "Deze map" }).click(); await expect(page.locator("#naar")).toHaveText("Archief"); await page.locator("#zet").click(); await expect(page.locator("#bezig")).toHaveText("een.txt staat nu in Bestanden.");
  // Een map die alleen in de Kluis staat ook in Bestanden tonen.
  await page.locator("#mapbij").click(); await page.locator("dialog [name=n]").fill("Recepten"); await page.getByRole("button", { name: "Maken" }).click(); await page.getByLabel("Meer voor Recepten").click(); await shot(page, "map-acties"); await page.locator("[data-doe=toon]").click(); await expect(page.locator("#bezig")).toContainText("Recepten staat nu ook in Bestanden."); expect(await inMap(request)).toEqual(["Archief", "Recepten", "Werk"]);
  // Zoeken in Bestanden gaat door in de Kluis, met dezelfde term.
  await page.goto("/#bestanden"); await page.locator("#filesSearch").fill("twee"); await page.locator("#kluisZoek").click(); await openen(page); await expect(page.locator("#zoek")).toHaveValue("twee"); await expect(namen(page)).toHaveText(["twee.txt"]); await page.locator("#sluit").click(); await expect(page).toHaveURL(/\/#bestanden$/);
});

test("een ingevuld formulier: jij kiest waar het heen gaat, en dat staat de volgende keer klaar", async ({ page, request }) => {
  await request.put("/api/gebruik", { headers: auth, data: { soort: "gezin" } }); const m = await map(request, "Gemeente"), pdf = await bestand(request, "Vergunning.pdf", m, Buffer.from(await aanvraag())); await kluisMaken(page, auth);
  await naarKluis(page, `#formulieren/${pdf}`); await page.locator("#zelf").click(); await page.locator("#klaar").click(); const d = page.locator("dialog:not(.kiezer)"); await expect(d.getByRole("radio", { checked: true })).toHaveCount(0); await shot(page, "waar-bewaren"); await d.getByRole("button", { name: "Bewaren", exact: true }).click(); await expect(d.locator(".fout")).toHaveText("Kies eerst waar je het bewaart");
  await d.getByRole("radio", { name: /^Bestanden/ }).check(); await expect(d.locator("#plek")).toHaveText("Gemeente"); await d.locator("[name=n]").fill("Vergunning ingevuld"); await shot(page, "waar-bewaren-bestanden"); await d.getByRole("button", { name: "Bewaren", exact: true }).click(); await expect(page.locator("h1")).toHaveText("Gemeente"); await expect(page.locator("#bezig")).toHaveText("Vergunning ingevuld.pdf staat in Bestanden."); expect(await inMap(request, m)).toEqual(["Vergunning ingevuld.pdf", "Vergunning.pdf"]); await shot(page, "bewaard-in-bestanden");
  // De volgende keer staat Bestanden klaar. Met een eigen keuze bij de instellingen gaat die voor.
  await page.goto("/kluis/#formulieren"); await page.locator("#cloudpdf").click(); await page.locator("dialog.kiezer").getByRole("button", { name: "Gemeente" }).click(); await page.locator("dialog.kiezer").getByRole("button", { name: "Vergunning.pdf", exact: true }).click(); await page.locator("#zelf").click(); await page.locator("#klaar").click(); await expect(d.getByRole("radio", { name: /^Bestanden/ })).toBeChecked();
  await d.getByRole("radio", { name: /^Kluis/ }).check(); await d.getByRole("button", { name: "Bewaren", exact: true }).click(); await expect(page.locator(".kijker canvas")).toBeVisible(); await page.locator("#ks").click(); await expect(namen(page)).toHaveText(["Vergunning.pdf"]);
});
