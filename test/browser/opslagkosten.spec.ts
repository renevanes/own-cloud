/** Opslag en kosten: wat je cloud nu en straks kost, je grens, en het profiel voor je opslag met het archief als eigen keuze. */
import { expect, test, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { inTaal, naar, openOp, past } from "./toestel.js";
// De nagebootste stand van het cluster komt via route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const nul = { gewoon: 0, zuinig: 0, archief: 0 }, GELD = () => ({ enabled: true, bedrag: 41, bekend: true, slaapt: false, btw: true, grens: { bedrag: 60 as number | null, bevestigd: true }, maanden: 6, meet: false, straks: 52 as number | null, vol: null as object | null, plekken: 2, goedkoper: { bytes: 180e9, scheelt: 1.6 },
  trede: null as number | null, telt: true, gerekend: true, profielen: [{ trede: 0, verschil: 1.6 as number | null }, { trede: 1, verschil: -0.8 as number | null }, { trede: 2, verschil: -2.35 as number | null }, { trede: 3, verschil: -4.1 as number | null }], archief: { kan: true, aan: false, scheelt: 0.6 } });
async function doeAlsof(page: Page, geld: any) {
  const s = { geld, gevraagd: [] as object[], log: [] as object[], fout: "" };
  await page.context().route("**/api/cluster/opslagkosten", (r) => {
    const q = r.request(); if (q.method() === "GET") return r.fulfill({ json: s.geld });
    if (s.fout) return r.fulfill({ status: 409, json: { error: s.fout } });
    const b = q.postDataJSON(); s.gevraagd.push(b); s.geld.trede = b.trede; if ("archief" in b) s.geld.archief.aan = b.archief;
    s.log.unshift({ at: Date.now(), door: "Rene", wat: "opslagprofiel", naar: String(b.trede) }, ...(b.archief ? [{ at: Date.now(), door: "Rene", wat: "archiefkopie", naar: "aan" }] : [])); return r.fulfill({ json: { ok: true } });
  });
  await page.context().route(/\/api\/cluster\/opslagsoorten(\/servers)?$/, (r) => r.fulfill({ json: r.request().url().endsWith("/servers") ? { servers: [] } : { enabled: true, opties: { slim: true, oud: true, inpakken: true, koppelen: true, opslagInpakken: false }, log: s.log, dagen: [30, 90, 365], profiel: null, eenKopie: false, werkopslag: true, gemeten: 214, klein: 0, vast: [],
    vanzelf: { stand: "aan", vanaf: 1, bezig: true, telt: true, kan: true, reden: null }, soorten: ["fotos", "mail", "bestanden"].map((id) => ({ id, wijze: "profiel", dagen: 90, geldt: { dagen: 90, backup: "gewoon" }, wacht: { gewoon: 90, groot: 90, soms: 180, vaak: 360 } })), wijzen: { profiel: { lagen: [], scheelt: 0 }, snel: { lagen: [], scheelt: 0 }, goedkoop: { lagen: [], scheelt: 1.7 }, archief: { lagen: [], scheelt: 2.2 } },
    opslagen: [{ naam: "scaleway-nl-ams", doel: "replica", bedrijf: "Scaleway", plek: "Amsterdam", stap: null, prijs: { gewoon: 0.016, zuinig: 0.0075, archief: null }, heeft: { zuinig: true, archief: false } }],
    stand: { at: 1, server: { bytes: 38e9, aantal: 312 }, opslag: [{ naam: "scaleway-nl-ams", doel: "replica", bytes: { ...nul, gewoon: 52e9, zuinig: 180e9 }, kosten: 0.8, zonder: 2.4, soorten: { fotos: { ...nul, gewoon: 41e9 }, mail: { ...nul, gewoon: 3e9 }, bestanden: { ...nul, gewoon: 8e9 } } }] } } }));
  return s;
}
const WEG = "#instellingen/opslagsoorten", start = async (page: Page, request: { post: (u: string) => Promise<unknown> }, breed = 390) => { await request.post("/__test/reset"); await page.addInitScript(volgLaden); await page.setViewportSize({ width: breed, height: 780 }); };
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SCHERM}/verplaatsen-${naam}.png` }); } };
const root = (page: Page) => page.locator('.settings-sec[data-sec="opslagsoorten"]'), kop = (page: Page) => root(page).locator("[data-opslagkosten]"), vak = (page: Page) => root(page).locator(".os-profiel"), klap = (page: Page, naam: string) => root(page).locator("summary", { hasText: naam }).click();
const hoog = (page: Page) => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);

test("bovenaan staat wat het kost, je grens en over een half jaar; een profiel kies je met het bedrag erbij", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await start(page, request); const s = await doeAlsof(page, GELD()); await openOp(page, WEG);
  for (const zin of ["€ 41,00 per maand voor je hele cloud, met btw", "Je grens is € 60,00.", "over een half jaar ongeveer € 52,00", "op 2 plekken buiten je servers", "180 GB aan oude bestanden staat goedkoper"]) await expect(kop(page)).toContainText(zin);
  expect(await hoog(page)).toBeLessThan(1.3); await shot(page, "kosten-boven");
  await klap(page, "Profiel voor je opslag"); await expect(vak(page)).toContainText("Je koos nog niets"); await expect(vak(page).locator("input:checked")).toHaveCount(0); await expect(vak(page).getByRole("checkbox")).toBeHidden();
  await expect(vak(page)).toContainText("Je cloud kost dan ongeveer € 38,65 per maand, € 2,35 minder dan nu."); await expect(vak(page)).toContainText("€ 1,60 meer dan nu");
  await vak(page).getByRole("button", { name: "Opslaan" }).click(); await expect(vak(page).getByRole("alert")).toHaveText("Kies eerst een profiel."); expect(s.gevraagd).toEqual([]);
  await expect(vak(page).getByRole("radio", { name: /^Na een jaar/ })).toBeVisible(); await vak(page).getByRole("radio", { name: /^Na drie maanden/ }).check(); await expect(vak(page).getByRole("alert")).toBeEmpty(); await expect(vak(page).getByRole("checkbox")).toBeHidden(); await vak(page).scrollIntoViewIfNeeded(); await shot(page, "opslagprofiel");
  s.fout = "Je servers worden nog bijgewerkt."; await vak(page).getByRole("button", { name: "Opslaan" }).click(); await expect(vak(page).getByRole("alert")).toHaveText("Je servers worden nog bijgewerkt."); s.fout = "";
  await vak(page).getByRole("button", { name: "Opslaan" }).click(); await expect(vak(page)).not.toContainText("Je koos nog niets"); expect(s.gevraagd).toEqual([{ trede: 2 }]);
  await vak(page).getByRole("radio", { name: /^Na een maand/ }).check(); const archief = vak(page).getByRole("checkbox"); await expect(archief).toBeVisible(); await expect(archief).not.toBeChecked(); await expect(vak(page)).toContainText("Scheelt ongeveer € 0,60 per maand voor elke 100 GB"); await past(page, "met archief"); 
  await archief.check(); await archief.scrollIntoViewIfNeeded(); await shot(page, "opslagprofiel-archief"); await vak(page).getByRole("button", { name: "Opslaan" }).click(); await expect.poll(() => s.gevraagd.length).toBe(2); expect(s.gevraagd[1]).toEqual({ trede: 3, archief: true });
  await expect(root(page).locator("summary", { hasText: "Profiel voor je opslag" })).toContainText("Na een maand");
  await klap(page, "Wat er veranderd is"); for (const zin of ["Profiel voor je opslag: Na een maand", "Eén back-up in het archief: aan"]) await expect(root(page)).toContainText(zin);
  await kop(page).getByRole("link", { name: "€ 60,00" }).click(); await expect(page).toHaveURL(/#instellingen\/kosten$/); expect(errors).toEqual([]);
});

test("mist er een prijs, dan staat er geen verzonnen bedrag; de grens is nog niet bevestigd, en een volle server valt op", async ({ page, request }) => {
  await start(page, request, 320); const g = GELD(); Object.assign(g, { bekend: false, straks: null, telt: false, vol: { id: "n-ams", naam: "Scaleway Amsterdam", dagen: 40 }, grens: { bedrag: 60, bevestigd: false }, plekken: 1, goedkoper: { bytes: 0, scheelt: null }, archief: { kan: false, aan: false, scheelt: null } }); for (const p of g.profielen) p.verschil = null;
  const s = await doeAlsof(page, g); await openOp(page, WEG);
  for (const zin of ["Niet van alles is de prijs in euro's bekend", "nog niet bevestigd", "Scaleway Amsterdam is over ongeveer 40 dagen vol", "op één plek"]) await expect(kop(page)).toContainText(zin);
  await expect(kop(page)).not.toContainText("half jaar ongeveer"); await shot(page, "kosten-onbekend"); await klap(page, "Profiel voor je opslag"); await expect(vak(page)).toContainText("want er mist een prijs"); await expect(vak(page)).toContainText("Vanzelf ruimte maken staat niet aan"); await expect(vak(page)).not.toContainText("€");
  await vak(page).getByRole("radio", { name: /^Na een maand/ }).check(); await expect(vak(page).getByRole("checkbox")).toHaveCount(0); await past(page, "smal, zonder prijs");
  s.geld = { ...GELD(), bedrag: null, grens: { bedrag: null, bevestigd: false } }; await naar(page, "#instellingen"); await naar(page, WEG); await expect(kop(page)).toContainText("De kosten zijn nog niet bekend");
  s.geld = { ...GELD(), straks: 63, grens: { bedrag: 60, bevestigd: true }, trede: 1 }; await naar(page, "#instellingen"); await naar(page, WEG); await expect(kop(page)).toContainText("Dan kom je boven je grens"); await klap(page, "Profiel voor je opslag"); await expect(vak(page).getByRole("radio", { name: /^Na een jaar/ })).toBeChecked(); await expect(vak(page)).not.toContainText("na een jaar goedkoper");
});

test("in het Engels past het ook, en zonder antwoord blijft de rest van het scherm werken", async ({ page, request }) => {
  await start(page, request, 320); await doeAlsof(page, GELD()); await page.context().route("**/api/cluster/opslagkosten", (r) => r.fulfill({ status: 500, json: { error: "stuk" } }));
  await openOp(page, WEG); await expect(root(page).locator('[data-soort="mail"]')).toBeVisible(); await expect(kop(page)).toHaveCount(0); const en = await inTaal(page, "en"); await en.addInitScript(volgLaden); await en.setViewportSize({ width: 320, height: 780 }); await doeAlsof(en, { ...GELD(), trede: 3 });
  await naar(en, WEG); await expect(kop(en)).toContainText("Your limit is"); await expect(kop(en)).toContainText("in six months"); await shot(en, "kosten-en"); await klap(en, "Profile for your storage"); await expect(vak(en).getByRole("checkbox")).toBeVisible(); await expect(vak(en).getByRole("radio", { name: /^After three months/ })).toBeVisible(); await vak(en).scrollIntoViewIfNeeded(); await shot(en, "opslagprofiel-en"); await past(en, "Engels, smal");
});

/** Wat je cloud doet als een server vol raakt. `past` klapt alles open en meet het. */
async function groeien(page: Page, g: object, s: { log: object[] }) {
  const k = { g: { enabled: true, stand: "vraag", grens: { bedrag: 60, bevestigd: true }, hand: false, anderBetaalt: false, profiel: false as boolean | null, ...g }, gestuurd: [] as object[], fout: "" };
  await page.context().route("**/api/cluster/groeien/keuze", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: k.g }); if (k.fout) return r.fulfill({ status: 409, json: { error: k.fout } });
    const b = r.request().postDataJSON() as { stand: string }; k.gestuurd.push(b); k.g.stand = b.stand; s.log.unshift({ at: Date.now(), door: "Rene", wat: "groeien", naar: b.stand }); return r.fulfill({ json: { ok: true } });
  });
  return k;
}
const groei = (page: Page) => root(page).locator(".os-groei");

test("een grotere server: eerst vragen is de standaard, en vanzelf kies je zelf", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await start(page, request); const k = await groeien(page, {}, await doeAlsof(page, GELD())); await openOp(page, WEG);
  const kopje = root(page).locator("summary", { hasText: "Grotere server" }), keus = (naam: string, stand: string) => groei(page).locator(`input[name="${naam}"][value="${stand}"]`), opslaan = () => groei(page).getByRole("button", { name: "Opslaan" }).click();
  await expect(kopje).toContainText("Eerst vragen"); expect(await hoog(page)).toBeLessThan(1.3); await shot(page, "groei-dicht"); await klap(page, "Grotere server"); await expect(keus("groei", "vraag")).toBeChecked(); await expect(keus("krimpen", "vraag")).toBeChecked();
  for (const zin of ["binnen je grens van € 60,00 per maand", "Je hoort het een dag van tevoren en kunt het tegenhouden.", "Let op: dit is nog niet met echte servers geprobeerd.", "Dit gaat alleen over een server die vol raakt. Verhuizen naar wat bij je profiel past, doet je cloud niet zelf.", "Wat doet je cloud als een server twee maanden lang half leeg is?"]) await expect(groei(page)).toContainText(zin);
  await groei(page).scrollIntoViewIfNeeded(); await shot(page, "groei"); await keus("groei", "vanzelf").check(); expect(k.gestuurd).toEqual([]);
  k.fout = "Je servers worden nog bijgewerkt."; await opslaan(); await expect(groei(page).getByRole("alert")).toHaveText(k.fout); k.fout = ""; await opslaan();
  await expect(page.locator("body")).toContainText("Opgeslagen. Je hoort het een dag van tevoren als er een grotere server komt."); await expect(kopje).toContainText("Vanzelf"); expect(k.gestuurd).toEqual([{ stand: "vanzelf", krimpen: "vraag" }]);
  await keus("groei", "uit").check(); await opslaan(); await expect(kopje).toContainText("Niet doen"); await klap(page, "Wat er veranderd is"); for (const zin of ["Grotere server: vanzelf", "Grotere server: niet doen"]) await expect(root(page)).toContainText(zin); expect(errors).toEqual([]);
});

test("een grotere server vanzelf kan alleen met een bevestigde grens, en niet als een ander betaalt", async ({ page, request }) => {
  await start(page, request, 320); const s = await doeAlsof(page, GELD()), k = await groeien(page, { grens: { bedrag: 60, bevestigd: false } }, s), vanzelf = groei(page).locator('input[name="groei"][value="vanzelf"]'), weer = async () => { await naar(page, "#instellingen"); await naar(page, WEG); };
  await openOp(page, WEG); await klap(page, "Grotere server"); await expect(vanzelf).toBeDisabled(); await expect(groei(page).getByRole("link", { name: "Grens bevestigen" })).toHaveAttribute("href", "#instellingen/kosten"); await groei(page).scrollIntoViewIfNeeded(); await shot(page, "groei-grens"); await past(page, "groei, smal");
  k.g.grens = { bedrag: null as unknown as number, bevestigd: false }; await weer(); await expect(groei(page).locator('a[href="#instellingen/kosten"]')).toHaveText("Grens kiezen"); await expect(vanzelf).toBeDisabled();
  // Wie vanzelf koos en daarna zijn grens weghaalt, kan het nog wel uitzetten.
  k.g.stand = "vanzelf"; await weer(); await expect(vanzelf).toBeChecked(); await expect(vanzelf).toBeEnabled(); await expect(groei(page).locator('input[name="krimpen"][value="vanzelf"]')).toBeDisabled();
  Object.assign(k.g, { stand: "vraag", grens: { bedrag: 60, bevestigd: true }, hand: true }); await weer(); await expect(groei(page)).toContainText("Je houdt je DNS zelf bij."); await expect(vanzelf).toBeEnabled();
  Object.assign(k.g, { hand: false, anderBetaalt: true }); await weer(); await expect(groei(page)).toContainText("je aanbieder betaalt je servers"); await expect(vanzelf).toBeDisabled();
  Object.assign(k.g, { anderBetaalt: false, profiel: true }); await weer(); await expect(groei(page)).toContainText("doet je cloud ook zelf"); k.g.profiel = null; await weer(); await expect(vanzelf).toBeAttached(); await expect(groei(page)).not.toContainText("bij je profiel past");
  k.g.enabled = false; await weer(); await expect(vak(page)).toBeAttached(); await expect(groei(page)).toHaveCount(0);
  k.g.enabled = true; const en = await inTaal(page, "en"); await en.addInitScript(volgLaden); await en.setViewportSize({ width: 320, height: 780 }); const t = await doeAlsof(en, GELD()); await groeien(en, { grens: { bedrag: 60, bevestigd: false } }, t);
  await naar(en, WEG); await klap(en, "Bigger server"); await expect(groei(en)).toContainText("this has not been tried with real servers yet"); await groei(en).scrollIntoViewIfNeeded(); await shot(en, "groei-en"); await past(en, "groei, Engels");
});
