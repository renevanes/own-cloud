import { test, expect, type Page } from "@playwright/test";
import type { lijst, overzicht, voorbeeld } from "../../src/backups/overzicht.js";
import { schermen } from "../helpers/hoogte.js";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

type Overzicht = Awaited<ReturnType<typeof overzicht>>; type Plek = Overzicht["plekken"][number]; type Lijst = Awaited<ReturnType<typeof lijst>>; type Los = Overzicht["los"][number];
const DAG = 864e5, NU = Date.now(), GB = 1e9, niets = { dag: 0, week: 0, maand: 0, kwartaal: 0, jaar: 0 }, ALLES = { alles: 0, ...niets, kort: "gewoon", lang: "gewoon" } as Overzicht["schema"];
const PROFIELEN = [
  { id: "alles", schema: ALLES }, { id: "generaties", schema: { ...ALLES, alles: 7, dag: 7, week: 4, maand: 12 } }, { id: "jaar", schema: { ...ALLES, alles: 30, maand: 12, kwartaal: 4, jaar: 1 } }, { id: "maanden", schema: { ...ALLES, alles: 92, maand: -1 } },
  { id: "administratie", schema: { ...ALLES, alles: 30, maand: 12, jaar: 8, lang: "archief" } }, { id: "zuinig", schema: { ...ALLES, alles: 14, week: 4, maand: 3, kort: "zuinig", lang: "zuinig" } },
] as Overzicht["profielen"];
const SCW = { gewoon: { prijs: 0.0146 }, zuinig: { prijs: 0.00752 }, archief: { prijs: 0.00254 } }, UPC = { gewoon: { prijs: 0.02 }, zuinig: null, archief: null };
const straks = (recent: number, ouder: number) => ({ recent, ouder, bytes: (recent + ouder) * 0.3 * GB, kost: (recent + ouder) * 0.3 * 0.0146 });
const plek = (id: string, naam: string, land: string, o = {}) => ({ id, naam, land, opslag: `opslag-${id}`, doel: "backup", dicht: false, anders: false, soorten: SCW, stil: false, schema: ALLES, profiel: "alles", slot: 0, aantal: 140, bytes: 39e9, grootte: 0.3 * GB, wijzigingen: { aantal: 90_000, bytes: 2e9 }, telt: false, gat: false, sinds: NU - 140 * DAG, nieuwste: NU - 3600e3, kost: 0.6, weg: { aantal: 0, bytes: 0, wijzigingen: 0 }, naarLang: 0, straks: { jaar: straks(365, 0), vol: null }, ...o }) as Plek;
const AMS = plek("ams", "Amsterdam · Scaleway", "NL", { dicht: true }), UP = plek("upc", "Frankfurt · UpCloud", "DE", { soorten: UPC }), NAS = plek("nas", "Kopie thuis", "NL", { doel: "eigen", schema: null, profiel: null, weg: null, straks: null });
const LOS: Los = { id: "l1", naam: "Jaarafsluiting 2026", reden: "Voor de accountant", door: "Rene", gevraagd: NU - 2 * DAG, vast: false, moment: NU - 2 * DAG, grootte: 0.3 * GB, tot: NU + 2555 * DAG, laag: "archief", slot: true, gaatWeg: false, plekken: [{ id: "ams", naam: AMS.naam, land: "NL", stand: "klaar", laag: "archief", slotTot: NU + 2555 * DAG, fout: null, na: null }, { id: "upc", naam: UP.naam, land: "DE", stand: "klaar", laag: "gewoon", slotTot: 0, fout: null, na: null }] };
const rij = (i: number, o = {}): Lijst["lijst"][number] => ({ naam: `000000${1000 - i}-1-${NU - i * DAG}`, at: NU - i * DAG, grootte: 0.3 * GB, waarom: [], los: null, plekken: [{ id: "ams", naam: AMS.naam, land: "NL", laag: "gewoon", weg: false, dooi: null }, { id: "upc", naam: UP.naam, land: "DE", laag: "gewoon", weg: false, dooi: null }], ...o });
const WEG: Overzicht["weggegooid"] = { dagen: 365, plekken: [{ naam: AMS.naam, land: "NL", dicht: true, eigen: false, aantal: 128_400, bytes: 512e9, eerst: NU - 500 * DAG, soorten: { fotos: [90_000, 480e9], mail: [30_000, 20e9], bestanden: [8000, 11e9], anders: [400, 1e9] }, klaar: { 183: [120_000, 5e11], 365: [90_000, 4e11], 730: [0, 0] }, vast: [1200, 3e9] }] };
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
/** Steekt er in dit vak iets uit? */
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

async function open(page: Page, o: Partial<Overzicht> = {}, rijen = Array.from({ length: 40 }, (_, i) => rij(i))) {
  const d = { enabled: true, langslot: null, profielen: PROFIELEN, keuzes: { alles: [0, 7, 14, 30, 92, 183, 365, 730, 1826], dag: [0, 7, 14, 31], week: [0, 4, 8, 13, 26, 52], maand: [0, 3, 6, 12, 24, 36, -1], kwartaal: [0, 4, 8, 12, -1], jaar: [0, 1, 2, 3, 5, 8, 11, -1] }, uren: { nu: 24, eigen: null, keuzes: [6, 12, 24, 48] }, schema: ALLES, profiel: "alles", gekozen: false, vanaf: null, laatste: NU - 3600e3, volgende: NU + 23 * 3600e3, bezig: false, plekken: [AMS, UP], los: [], hooguit: 50, weggegooid: WEG, ...o } as unknown as Overzicht;
  const vraagt: { wat: string; body: any }[] = [], stand = { d, rijen, voorbeeld: null as Awaited<ReturnType<typeof voorbeeld>> | null };
  await page.request.post("/__test/reset"); page.on("dialog", (x) => void x.accept());
  await page.route(/\/api\/backups(\/.*)?(\?.*)?$/, (r) => {
    const u = new URL(r.request().url()), pad = u.pathname.slice("/api/backups".length), m = r.request().method(), q = u.searchParams;
    if (m === "GET" && !pad) return r.fulfill({ json: stand.d });
    if (m === "GET") { const alle = stand.rijen.filter((x) => x.at < Number(q.get("voor") ?? Infinity) && (q.get("alleen") !== "los" || x.los) && (q.get("alleen") !== "ouder" || x.waarom.some((w) => w !== "recent"))); return r.fulfill({ json: { aantal: alle.length, stil: [], lijst: alle.slice(0, 30) } satisfies Lijst }); }
    if (pad === "/voorbeeld") return r.fulfill({ json: stand.voorbeeld ?? { profiel: "alles", plekken: stand.d.plekken.filter((p) => p.doel === "backup") } });
    vraagt.push({ wat: `${m} ${pad}`, body: r.request().postDataJSON() }); return r.fulfill({ json: { ok: true, id: "l2" } });
  });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/backups"); const root = page.locator('.settings-sec[data-sec="backups"]'); await expect(root.locator(".meer-status")).toBeVisible();
  return { root, stand, vraagt, kop: (t: string) => root.locator("summary", { hasText: t }) };
}

test("een profiel kiezen: eerst zien wat er weg gaat en wat het kost, dan pas opslaan", async ({ page }) => {
  const fout: string[] = []; page.on("pageerror", (e) => fout.push(e.message)); const { root, stand, vraagt } = await open(page), dlg = page.locator("#backupSchemaDlg");
  await expect(root.locator(".meer-status")).toContainText("Op 2 plekken buiten je server"); await expect(root.locator("[data-schema]")).toContainText("Altijd alles bewaren"); await expect(root.locator("[data-schema]")).toContainText("Je kunt naar elk moment terug.");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="backups"]')).toEqual([]); await shot(page, "backups");
  await root.locator("[data-schema]").click(); await expect(dlg.getByRole("radio")).toHaveCount(7); await expect(dlg.locator("[data-gevolg]")).toContainText("Er gaat niets weg."); await expect(dlg.locator("[data-zelf]")).toBeHidden();
  stand.voorbeeld = { profiel: "generaties", plekken: [{ ...AMS, weg: { aantal: 117, bytes: 36.2e9, wijzigingen: 80_000 }, slot: 31, straks: { jaar: straks(31, 19), vol: null } } as Plek, { ...UP, weg: { aantal: 120, bytes: 37e9, wijzigingen: 80_000 }, straks: { jaar: straks(7, 19), vol: null } } as Plek] };
  await dlg.getByText("Grootvader, vader, zoon").click(); const ams = dlg.locator("[data-gevolg] li").first();
  await expect(ams).toContainText("Er gaat 36,2 GB weg, waaronder 117 volledige back-ups."); await expect(ams).toContainText("Het blijft daarom 31 dagen."); await expect(ams).toContainText("Dat doe jij in Beheer, bij Back-ups opruimen."); await expect(ams).toContainText(/Na een jaar: 50 volledige back-ups, samen 15 GB, ongeveer €\s0,22 per maand\./);
  expect(await past(page, "#backupSchemaDlg")).toEqual([]); await shot(page, "backups-schema"); await dlg.locator("[data-gevolg]").scrollIntoViewIfNeeded(); await shot(page, "backups-schema-onder");
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toHaveCount(0); expect(vraagt).toEqual([{ wat: "PUT /schema", body: PROFIELEN[1].schema }]); await expect(page.locator("#melding")).toContainText("op zijn vroegst morgen"); expect(fout).toEqual([]);
});

test("zelf samenstellen, met wat ouder is in het archief; en één opslagplaats anders", async ({ page }) => {
  const { root, stand, vraagt, kop } = await open(page), dlg = page.locator("#backupSchemaDlg"); await root.locator("[data-schema]").click(); await dlg.getByText("Zelf samenstellen").click();
  await dlg.locator("[name=alles]").selectOption("30"); await dlg.locator("[name=maand]").selectOption("12"); await dlg.locator("[name=kwartaal]").selectOption("4"); await dlg.locator("[name=jaar]").selectOption("-1"); await dlg.getByLabel("Wat ouder is in").selectOption("archief");
  await expect(dlg.locator("[data-gevolg]")).toContainText("30 dagen lang kun je naar elk moment terug. Verder blijft van elke maand één, 12 maanden lang; van elk kwartaal één, 4 kwartalen lang; van elk jaar één, voor altijd."); await expect(dlg.locator("[data-archief]")).toContainText("€ 0,009 per GB");
  expect(await past(page, "#backupSchemaDlg")).toEqual([]); await dlg.locator("[data-zelf]").scrollIntoViewIfNeeded(); await shot(page, "backups-zelf"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toHaveCount(0);
  const eigen = { ...ALLES, alles: 30, maand: 12, kwartaal: 4, jaar: -1, lang: "archief" as const }; expect(vraagt.pop()).toEqual({ wat: "PUT /schema", body: eigen });
  Object.assign(stand.d, { schema: eigen, profiel: "eigen", vanaf: NU + DAG, plekken: [{ ...AMS, schema: eigen, profiel: "eigen", weg: { aantal: 98, bytes: 30e9, wijzigingen: 9 } }, { ...UP, anders: true }, NAS] }); await page.reload();
  await expect(root).toContainText("Je cloud haalt niets weg vóór"); await expect(root.locator("[data-schema]")).toContainText("Wat ouder is: archief."); await kop("Waar ze staan").click();
  await expect(root.locator('[data-plek="ams"]')).toContainText("Er mag 30 GB weg, maar hier mag je cloud dat niet zelf."); await expect(root.locator('[data-plek="upc"]')).toContainText("Eigen keuze: Altijd alles bewaren."); await expect(root).toContainText("Die machine ruimt zelf op."); await expect(root).toContainText("doe jij dat in Beheer, bij Back-ups opruimen");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "backups-plekken"); await expect(root.getByRole("link", { name: /Kopie thuis/ })).toHaveAttribute("href", "#instellingen/onderdelen/opslag-nas"); await root.locator('[data-plek="upc"]').click(); await expect(dlg.getByRole("link", { name: "Alle gegevens hiervan" })).toHaveAttribute("href", "#instellingen/onderdelen/opslag-upc"); await expect(dlg.getByRole("radio", { name: "Altijd alles bewaren" })).toBeChecked(); await expect(dlg.getByLabel("Nieuwe back-ups in").locator("option", { hasText: "Goedkoop (heeft jouw opslag niet)" })).toHaveCount(1);
  await dlg.getByText("Zoals de andere opslagplaatsen").click(); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toHaveCount(0); expect(vraagt.pop()?.wat).toBe("DELETE /schema/upc");
});

test("een losse back-up maken, bekijken en weghalen", async ({ page }) => {
  const { root, stand, vraagt, kop } = await open(page), dlg = page.locator("#backupLosDlg"); await root.getByRole("button", { name: "Losse back-up", exact: true }).click();
  await dlg.getByLabel("Naam").fill("Jaarafsluiting 2026"); await dlg.getByLabel("Waarom").fill("Voor de accountant"); await dlg.getByLabel("Bewaren").selectOption({ label: "Zeven jaar" }); await dlg.getByLabel("Soort opslag").selectOption("archief"); await dlg.getByLabel("Op slot tot die datum").check();
  await expect(dlg.locator("[data-kost]")).toContainText(/Samen 600 MB, ongeveer €\s0,01 per maand\. Uit het archief halen duurt een paar minuten tot een dag\./); expect(await past(page, "#backupLosDlg")).toEqual([]); await shot(page, "backups-los");
  await dlg.getByRole("button", { name: "Maken" }).click(); await expect(dlg).toHaveCount(0); const { wat, body } = vraagt.pop()!; expect(wat).toBe("POST /los"); expect({ ...body, tot: Math.round((body.tot - NU) / DAG / 365.25) }).toEqual({ naam: "Jaarafsluiting 2026", reden: "Voor de accountant", tot: 7, laag: "archief", slot: true, plekken: ["ams", "upc"] });
  stand.d.los = [LOS, { ...LOS, id: "l3", naam: "Voor de verhuizing", reden: "", tot: null, slot: false, grootte: null, moment: null, plekken: [{ ...LOS.plekken[0], stand: "wacht", laag: null, slotTot: null }] }]; await page.reload(); await kop("Losse back-ups").click();
  await expect(root.locator('[data-r="l1"]')).toContainText("Blijft tot"); await expect(root.locator('[data-r="l3"]')).toContainText("Wordt gemaakt"); await shot(page, "backups-losse"); await root.locator('[data-r="l1"]').click();
  await expect(dlg).toContainText("Gevraagd door Rene"); await expect(dlg.locator("li").first()).toContainText("Staat hier, in opslag: archief. Op slot tot"); await expect(dlg.locator("li").nth(1)).toContainText("Niet op slot: deze opslagplaats kan dat niet"); await expect(dlg.getByRole("button", { name: "Weghalen" })).toBeDisabled(); await shot(page, "backups-los-open");
  await dlg.getByRole("button", { name: "Annuleren" }).click(); await vensterDicht(page); await root.locator('[data-r="l3"]').click(); await dlg.getByRole("button", { name: "Weghalen" }).click(); await expect(dlg).toHaveCount(0); expect(vraagt.pop()?.wat).toBe("DELETE /los/l3");
});

test("alle back-ups: waarom er een blijft, uit het archief halen, vasthouden en bekijken met de tijdmachine", async ({ page }) => {
  const rijen = Array.from({ length: 40 }, (_, i) => rij(i, i < 8 ? { waarom: ["recent"] } : {})); rijen[39] = rij(40, { waarom: ["maand"], plekken: [{ ...rijen[0].plekken[0], laag: "archief" }] }); rijen[2] = rij(2, { waarom: ["recent"], los: { id: "l1", naam: LOS.naam, tot: LOS.tot } });
  const { root, vraagt, kop } = await open(page, { schema: PROFIELEN[1].schema, profiel: "generaties", los: [LOS] }, rijen), dlg = page.locator("#backupDlg"), rows = root.locator("[data-b]"); await kop("Alle back-ups").click(); await expect(rows).toHaveCount(4); await expect(rows.nth(2)).toContainText("Jaarafsluiting 2026"); await shot(page, "backups-alle");
  await shot(page, "backups-alle"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); for (let n = 8; n <= 40; n += 4) { await root.getByRole("button", { name: "Meer laten zien" }).click(); await expect(rows).toHaveCount(n); }
  await root.getByLabel("Laat zien").selectOption({ label: "Van langer geleden" }); await expect(rows).toHaveCount(1); await expect(rows.first()).toContainText("Maand"); await rows.first().click(); await expect(dlg).toContainText("Blijft als de back-up van die maand."); await expect(dlg.getByRole("button", { name: "Bekijken" })).toBeDisabled(); await shot(page, "backups-een");
  await dlg.getByRole("button", { name: "Uit archief halen" }).click(); await expect(dlg).toHaveCount(0); expect(vraagt.pop()).toEqual({ wat: "POST /ontdooi", body: { plek: "ams", naam: rijen[39].naam } });
  await root.getByLabel("Laat zien").selectOption({ label: "Alle" }); await rows.nth(1).click(); await dlg.getByRole("button", { name: "Vasthouden" }).click(); const los = page.locator("#backupLosDlg"); await expect(los).toContainText("Er komt een eigen exemplaar, los van je schema."); await los.getByRole("button", { name: "Vasthouden" }).click(); await expect(los).toHaveCount(0); expect(vraagt.pop()?.body.bron).toBe(rijen[1].naam);
  await rows.nth(3).click(); await dlg.getByRole("button", { name: "Bekijken" }).click(); await expect(page).toHaveURL(/#instellingen\/tijdmachine/);
});

test("elke maand een back-up die niemand kan weghalen: eerst zeggen dat het niet terug kan, dan zien hoe het ervoor staat", async ({ page }) => {
  const uit = { maanden: 0, keuzes: [0, 3, 6], volgende: null, plekken: [{ id: "ams", naam: AMS.naam, land: "NL", kan: true, tot: null, moment: null, bezig: false, fout: null, bestanden: "bezig", wacht: 0 }, { id: "upc", naam: UP.naam, land: "DE", kan: false, tot: null, moment: null, bezig: false, fout: null, bestanden: "bezig", wacht: 0 }] } as unknown as NonNullable<Overzicht["langslot"]>;
  const { root, stand, vraagt, kop } = await open(page, { langslot: uit }), keuze = root.getByLabel("Zo lang op slot"), gevraagd: string[] = []; page.on("dialog", (d) => void gevraagd.push(d.message()));
  await kop("Op slot voor iedereen").click(); await expect(root).toContainText("ook jij en de aanbieder niet"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="backups"]')).toEqual([]); await shot(page, "backups-langslot-uit");
  stand.d = { ...stand.d, langslot: { ...uit, maanden: 3, plekken: [{ ...uit.plekken[0], tot: NU + 91 * DAG, moment: NU, bestanden: "deels", wacht: 1240 }, uit.plekken[1]] } }; await keuze.selectOption("3");
  await expect(root).toContainText("Nog 1.240 bestanden volgen zodra hun eerste slot eraf is."); await expect(root).toContainText("Kan hier niet: deze opslag kent zo'n slot niet."); expect(vraagt).toEqual([{ wat: "PUT /langslot", body: { maanden: 3 } }]); expect(gevraagd[0]).toContain("kan drie maanden lang niemand weghalen");
  expect(await past(page, '.settings-sec[data-sec="backups"]')).toEqual([]); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "backups-langslot");
});

test("op de computer staat alles onder elkaar", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 }); const { root } = await open(page, { los: [LOS], plekken: [AMS, UP, NAS] }); await expect(root.getByRole("heading", { name: "Alle back-ups" })).toBeVisible(); await expect(root.locator("[data-b]")).toHaveCount(10); await shot(page, "backups-computer");
  await root.locator("[data-schema]").click(); await expect(page.locator("#backupSchemaDlg [data-gevolg] li")).toHaveCount(2); await shot(page, "backups-computer-schema");
});

test("in het Engels, en een cloud met één losse server", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "taal", value: "en", url: baseURL! }]); const { root } = await open(page), dlg = page.locator("#backupSchemaDlg"); await expect(root.locator("[data-schema]")).toContainText("Always keep everything"); await root.locator("[data-schema]").click();
  await expect(dlg).toContainText("Grandfather, father, son"); await expect(dlg.locator("[data-gevolg]")).toContainText("Nothing is removed."); expect(await past(page, "#backupSchemaDlg")).toEqual([]); await shot(page, "backups-engels");
  await page.unroute(/\/api\/backups(\/.*)?(\?.*)?$/); await page.reload(); await expect(root).toContainText("This cloud runs on a single server");
});

for (const taal of ["nl", "en"]) test(`niets valt buiten zijn kader op een smalle telefoon, en het gaat ook met toetsen en een schermlezer (${taal})`, async ({ page, baseURL }) => {
  test.setTimeout(90_000); await page.setViewportSize({ width: 360, height: 780 }); await page.context().addCookies([{ name: "taal", value: taal, url: baseURL! }]); await page.addInitScript(volgLaden); const LANG = "Burgemeester van der Heijden-Oosterhuis, jaarrekening en polis", eigen = { ...ALLES, alles: 30, dag: 31, week: 52, maand: 12, kwartaal: 4, jaar: -1, kort: "zuinig", lang: "archief" } as Overzicht["schema"];
  const los = [{ ...LOS, naam: LANG, reden: LANG }, { ...LOS, id: "l2", gaatWeg: true, plekken: LOS.plekken.map((p) => ({ ...p, stand: "dicht" as const })) }], rijen = [rij(0, { waarom: ["recent"], los: { id: "l1", naam: LANG, tot: null } }), rij(400, { waarom: ["kwartaal", "jaar"], plekken: rij(1).plekken.map((p) => ({ ...p, laag: "archief" as const, dooi: p.id === "upc" ? { at: NU, klaar: false } : null })) }), rij(410, { plekken: rij(1).plekken.map((p) => ({ ...p, weg: true })) })];
  const { stand } = await open(page, { schema: eigen, profiel: "eigen", vanaf: NU + DAG, los, plekken: [{ ...AMS, schema: eigen, profiel: "eigen", weg: { aantal: 98, bytes: 30e9, wijzigingen: 9 } }, { ...UP, anders: true }, NAS, { ...AMS, id: "x", stil: true } as Plek] }, rijen), fout: string[] = await page.evaluate(meet) as string[];
  stand.voorbeeld = { profiel: "eigen", plekken: [{ ...AMS, naarLang: 12, slot: 31, weg: { aantal: 117, bytes: 36.2e9, wijzigingen: 80_000 }, straks: { jaar: straks(31, 19), vol: { dagen: 3650, ...straks(31, 40) } } } as Plek] };
  for (const v of ["[data-schema]", "[data-plek=upc]", "[data-los]", "[data-r=l1]", "[data-r=l2]", ...rijen.map((b) => `[data-b="${b.naam}"]`), `[data-b="${rijen[2].naam}"] >> #backupDlg [data-vast]`]) fout.push(...await meetVenster(page, v));
  expect(fout).toEqual([]);
});

test("wat je weggooide: hoeveel er nog in je back-ups staat, en wanneer het echt weg gaat", async ({ page }) => {
  const over = (aantal: number, dagen: number, klaar = {}) => ({ aantal, bytes: aantal * 2.4e6, eerst: NU - dagen * DAG, soorten: { fotos: [aantal - 40, 3e9], mail: [40, 1.2e6] }, klaar: { 183: [0, 0], 365: [0, 0], 730: [0, 0], ...klaar } });
  const plekken: Overzicht["weggegooid"]["plekken"] = [{ naam: "Amsterdam · Scaleway", land: "NL", dicht: true, eigen: false, ...over(1240, 200, { 183: [310, 7e8] }), vast: [12, 3e7] }, { naam: "Zolder", land: "NL", dicht: false, eigen: true, aantal: 0, bytes: 0, eerst: NU, soorten: {}, klaar: {} }];
  const weggegooid = { dagen: 0, plekken }, { root } = await open(page, { weggegooid }), kop = root.locator("summary", { hasText: "Wat je weggooide" }), rij = root.locator("[data-weggegooid] li"), dag = (d: number) => new Date(d).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  await expect(kop).toContainText("Altijd"); await kop.click(); await expect(root).toContainText("Daar gaat nu nooit iets van weg."); const kies = root.getByLabel("Kijk wat er weg zou gaan na"); await expect(kies).toHaveValue("365");
  await expect(rij.nth(0)).toContainText("1.240 bestanden, samen 3 GB."); await expect(rij.nth(0)).toContainText("Mail en bijlagen: 40"); await expect(rij.nth(0)).toContainText(`Er is nog niets lang genoeg weg. De eerste gaat rond ${dag(NU + 165 * DAG)}`); await expect(rij.nth(0)).toContainText("Blijft zolang je een losse back-up bewaart die ze nodig heeft: 12");
  await expect(rij.nth(0)).not.toContainText("in Beheer"); await expect(rij.nth(1)).toContainText("Hier staat niets meer van wat je weggooide.");
  expect(await past(page, '.settings-sec[data-sec="backups"]')).toEqual([]); expect(await schermen(page)).toBeLessThanOrEqual(1.5); await kop.evaluate((e) => e.scrollIntoView()); await shot(page, "backups-weggegooid");
  await kies.selectOption({ label: "Een half jaar" }); await expect(kies).toBeFocused(); await expect(rij.nth(0)).toContainText("Lang genoeg weg: 310, samen 700 MB."); await expect(kop).toContainText("Altijd");
  weggegooid.dagen = 183; await page.reload(); await expect(kop).toContainText("Een half jaar"); await kop.click(); await expect(root).toContainText("blijven nog een half jaar in je back-ups"); await expect(rij.nth(0)).toContainText("in Beheer, bij Back-ups opruimen"); await expect(rij.nth(1)).toContainText("Deze machine ruimt zelf op.");
  await root.getByRole("link", { name: "Kiezen doe je bij Regels" }).last().click(); await expect(page.locator('.settings-sec[data-sec="afspraken"]')).toContainText("Hoe lang blijft wat je weggooit in je back-ups");
});
