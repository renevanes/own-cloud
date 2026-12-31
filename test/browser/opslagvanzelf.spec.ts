/** Zelf ruimte maken: het bericht vooraf, en op het scherm Opslag en kosten kiezen wanneer (vanzelf, eerst vragen, niet), nu, en per server. */
import { expect, test, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { inTaal, naarRust, openOp, past } from "./toestel.js";
// De nagebootste stand van het cluster komt via route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

type Stand = { stand: "aan" | "vraag" | "uit" | null; vanaf: number | null; bezig: boolean; telt: boolean; kan: boolean; reden: string | null };
const DAG = 864e5, straks = (): Stand => ({ stand: "aan", vanaf: Date.now() + 7 * DAG, bezig: false, telt: true, kan: true, reden: null });
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SCHERM}/verplaatsen-${naam}.png` }); } };

const SERVERS = () => [
  { id: "n-ams", naam: "Scaleway Amsterdam", hier: true, mee: true, stand: { eraf: { aantal: 312, bytes: 38e9 }, terug: { aantal: 9, bytes: 2.1e9 }, bezig: false }, kan: { gewoon: 12e9, zoveel: 54e9 } },
  { id: "n-hel", naam: "UpCloud Helsinki", hier: false, mee: true, stand: { eraf: { aantal: 1, bytes: 4e6 }, terug: { aantal: 0, bytes: 0 }, bezig: false }, kan: { gewoon: 7e9, zoveel: 31e9 } },
  { id: "n-huis", naam: "Kastje thuis", hier: false, mee: false, stand: { eraf: { aantal: 0, bytes: 0 }, terug: { aantal: 0, bytes: 0 }, bezig: false }, kan: { gewoon: 0, zoveel: 0 } },
  { id: "n-stil", naam: "Hetzner Neurenberg", hier: false, mee: true, stand: null, kan: null }];
/** Een cloud zonder profiel, met opslag in twee steden. */
async function doeAlsof(page: Page, v: Stand, meer: Record<string, unknown> = {}) {
  const s = { v, gevraagd: [] as string[], log: [] as object[], fout: "", servers: SERVERS() }, nul = { gewoon: 0, zuinig: 0, archief: 0 }, noteer = (wat: string, naar: string) => { s.gevraagd.push(`${wat}:${naar}`); s.log.unshift({ at: Date.now(), door: "Rene", wat, naar }); };
  await page.context().route(/\/api\/cluster\/opslagsoorten(\/\w+)?(\?kan=1)?$/, (r) => {
    const q = r.request();
    if (q.method() !== "GET" && s.fout) return r.fulfill({ status: 409, json: { error: s.fout } });
    if (/\/servers/.test(q.url())) { const kan = q.url().includes("kan=1"); return r.fulfill({ json: { servers: s.servers.map(({ kan: k, stand, ...x }) => ({ ...x, stand: stand && { ...stand, ...(kan ? { kan: k } : {}) } })) } }); }
    if (q.url().endsWith("/server")) { const b = q.postDataJSON(), x = s.servers.find((y) => y.id === b.id)!; x.mee = b.mee; noteer("server", b.mee ? "mee" : "houdt"); return r.fulfill({ json: { ok: true } }); }
    if (q.url().endsWith("/nu")) { const b = q.postDataJSON(); for (const x of s.servers) if (x.stand && x.mee && (!b.server || b.server === x.id)) x.stand.bezig = true; noteer("nu", b.server ? `${b.hoeveel}@${b.server}` : b.hoeveel); return r.fulfill({ json: { ok: true } }); }
    if (q.url().endsWith("/vanzelf")) { const { stand } = q.postDataJSON(); s.v = { ...s.v, stand, vanaf: stand === "aan" ? Date.now() - 1 : null, bezig: stand === "aan" }; noteer("vanzelf", stand); return r.fulfill({ json: { ok: true } }); }
    const geldt = s.v.bezig ? { dagen: 90, backup: "gewoon", zonderKosten: true } : null, wacht = geldt && { gewoon: 90, groot: 90, soms: 180, vaak: 360 };
    return r.fulfill({ json: { enabled: true, opties: { slim: true, oud: true, inpakken: true, koppelen: true, opslagInpakken: false }, log: s.log, dagen: [30, 90, 365], profiel: null, eenKopie: false, werkopslag: true, gemeten: 214, klein: 0, vast: [], vanzelf: s.v,
      soorten: ["fotos", "mail", "bestanden"].map((id) => ({ id, wijze: "profiel", dagen: 90, geldt, wacht })), wijzen: { profiel: { lagen: [], scheelt: 0 }, snel: { lagen: [], scheelt: 0 }, goedkoop: { lagen: [], scheelt: 1.7 }, archief: { lagen: [], scheelt: 2.2 } },
      opslagen: [{ naam: "scaleway-nl-ams", doel: "replica", bedrijf: "Scaleway", plek: "Amsterdam", stap: null, prijs: { gewoon: 0.016, zuinig: 0.0075, archief: null }, heeft: { zuinig: true, archief: false } }],
      stand: { at: 1, server: { bytes: s.v.bezig ? 38e9 : 0, aantal: s.v.bezig ? 312 : 0 }, opslag: [{ naam: "scaleway-nl-ams", doel: "replica", bytes: { ...nul, gewoon: 52e9 }, kosten: 0.8, zonder: 0.8, soorten: { fotos: { ...nul, gewoon: 41e9 }, mail: { ...nul, gewoon: 3e9 }, bestanden: { ...nul, gewoon: 8e9 } } }] }, ...meer } });
  });
  return s;
}
const start = async (page: Page, request: { post: (u: string) => Promise<unknown> }, breed = 390) => { await request.post("/__test/reset"); await page.addInitScript(volgLaden); await page.setViewportSize({ width: breed, height: 780 }); };
const blok = (page: Page) => page.locator('.settings-sec[data-sec="opslagsoorten"] .os-vanzelf'), knop = (page: Page, naam: string) => blok(page).getByRole("button", { name: naam });
const hoog = (page: Page) => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);

test("het bericht zegt wat er verandert en brengt je naar het scherm waar je nee kunt zeggen", async ({ page, request }) => {
  await start(page, request); const s = await doeAlsof(page, straks()); await request.post("/__test/verplaatsen");
  await openOp(page, "#meldingen"); const venster = page.locator("#meldingDetail");
  await page.locator("#meldingList .file-row", { hasText: "zelf ruimte" }).click(); await expect(venster).toBeVisible();
  for (const zin of ["Er raakt niets kwijt", "duurt de eerste keer langer", "ongeveer 38 GB", "kies Niet doen", "Vind je het goed, dan hoef je niets te doen"]) await expect(venster).toContainText(zin);
  await past(page, "het bericht"); await shot(page, "bericht");
  await venster.getByRole("button", { name: "Naar Opslag en kosten" }).click(); await expect(venster).toBeHidden();
  await expect(blok(page)).toContainText("Vanaf "); await expect(blok(page)).toContainText("Tot die dag gebeurt er niets"); expect(await hoog(page)).toBeLessThan(1.3); await shot(page, "scherm-vooraf");

  await knop(page, "Niet doen").click(); await expect(blok(page)).toContainText("Oude bestanden blijven op je servers"); await expect(knop(page, "Niet doen")).toHaveCount(0);
  await expect(page.locator('[data-soort="mail"]')).toContainText("Blijft op je servers");
  expect(s.gevraagd).toEqual(["vanzelf:uit"]); await expect(knop(page, "Ruimte maken")).toBeFocused(); await shot(page, "scherm-uit");
});

const root = (page: Page) => page.locator('.settings-sec[data-sec="opslagsoorten"]'), venster = (page: Page) => page.locator("dialog[open]"), klap = (page: Page, naam: string) => root(page).locator("summary", { hasText: naam }).click();

test("kiezen wanneer: eerst vragen, niet doen en vanzelf; een fout staat in het venster en verandert niets", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await start(page, request); const s = await doeAlsof(page, { ...straks(), vanaf: Date.now() - 1, bezig: true }); await openOp(page, "#instellingen/opslagsoorten"); await expect(blok(page)).toContainText("Is een server bijna vol"); await shot(page, "scherm-aan");
  await expect(root(page).locator('[data-soort="fotos"]')).toContainText("Vanzelf, na 90 dagen"); expect(await hoog(page)).toBeLessThan(1.3);
  const kies = async (naam: string) => { await knop(page, "Aanpassen").click(); await venster(page).getByRole("radio", { name: naam }).check(); await past(page, naam); };
  await kies("Eerst vragen"); await shot(page, "wanneer"); s.fout = "Nog niet elke server is bijgewerkt."; await venster(page).getByRole("button", { name: "Opslaan" }).click(); await expect(venster(page).getByRole("alert")).toContainText("Nog niet elke server is bijgewerkt."); expect(s.gevraagd).toEqual([]);
  s.fout = ""; await venster(page).getByRole("button", { name: "Opslaan" }).click(); await expect(venster(page)).toHaveCount(0); await expect(blok(page)).toContainText("Er gaat niets van je servers af tot je ja zegt"); await expect(root(page).locator('[data-soort="mail"]')).toContainText("Eerst vragen"); await shot(page, "scherm-vraag");
  await klap(page, "Hoe het werkt"); await expect(root(page)).toContainText("Je cloud vraagt het eerst, voordat"); await klap(page, "Hoe het werkt");
  for (const naam of ["Niet doen", "Vanzelf"]) { await kies(naam); await venster(page).getByRole("button", { name: "Opslaan" }).click(); await expect(venster(page)).toHaveCount(0); }
  expect(s.gevraagd).toEqual(["vanzelf:vraag", "vanzelf:uit", "vanzelf:aan"]);
  await klap(page, "Hoe het werkt"); await expect(root(page)).toContainText("dan gaat het van je servers af"); await expect(root(page)).not.toContainText("Boven 100 MB al");
  await klap(page, "Wat er veranderd is"); await expect(root(page)).toContainText("Vanzelf ruimte maken: eerst vragen"); expect(errors).toEqual([]);
});

test("nu ruimte maken: eerst hoeveel, dan pas ja, op alle servers of op één", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await start(page, request); const s = await doeAlsof(page, { ...straks(), stand: "vraag", vanaf: null }); await openOp(page, "#instellingen/opslagsoorten");
  await knop(page, "Ruimte maken").click(); const v = venster(page), ja = v.getByRole("button", { name: "Ruimte maken" }); await expect(v).toContainText("Ongeveer 19 GB vrij"); await expect(v).toContainText("Ongeveer 85 GB vrij"); await expect(v).toContainText("weten we het nu niet: Hetzner Neurenberg"); await expect(v).toContainText("doet niet mee: Kastje thuis"); await past(page, "ruimte maken"); await shot(page, "ruimte-maken");
  await v.getByRole("button", { name: "Annuleren" }).click(); expect(s.gevraagd).toEqual([]);
  await knop(page, "Ruimte maken").click(); await expect(v.locator("select option")).toHaveText(["Alle servers", "Scaleway Amsterdam", "UpCloud Helsinki"]); await v.locator("select").selectOption("n-hel"); await expect(v).toContainText("Ongeveer 31 GB vrij"); await v.getByRole("radio", { name: "Zoveel mogelijk" }).check();
  s.fout = "Deze server is er niet meer."; await ja.click(); await expect(v.getByRole("alert")).toContainText("Deze server is er niet meer."); s.fout = ""; await ja.click(); await expect(v).toHaveCount(0); expect(s.gevraagd).toEqual(["nu:zoveel@n-hel"]);
  await klap(page, "Per server"); const rij = (naam: string) => root(page).locator(".os-servers li", { hasText: naam }); await expect(rij("Helsinki")).toContainText("Bezig met ruimte maken"); s.servers[1].stand!.bezig = false; await expect(rij("Helsinki")).not.toContainText("Bezig", { timeout: 15_000 });
  for (const x of s.servers) if (x.kan) x.kan = { gewoon: 0, zoveel: 0 }; await knop(page, "Ruimte maken").click(); await expect(v).toContainText("Nu niets."); await expect(ja).toBeDisabled(); expect(errors).toEqual([]);
});

test("per server: wat eraf is, wat terugkwam, en een server die alles houdt", async ({ page, request }) => {
  await start(page, request, 320); const s = await doeAlsof(page, { ...straks(), vanaf: Date.now() - 1, bezig: true }); await openOp(page, "#instellingen/opslagsoorten"); await klap(page, "Per server");
  const rij = (naam: string) => root(page).locator(".os-servers li", { hasText: naam }), schakel = (naam: string) => root(page).getByRole("switch", { name: `${naam} doet mee` });
  await expect(rij("Amsterdam")).toContainText("Eraf: 312 bestanden, 38 GB. Terug omdat je het opende: 2,1 GB in 30 dagen"); await expect(rij("Helsinki")).toContainText("Eraf: 1 bestand, "); await expect(rij("Kastje")).toContainText("Alles staat op deze server"); await expect(rij("Neurenberg")).toContainText("Antwoordt niet");
  await expect(schakel("Kastje thuis")).not.toBeChecked(); await expect(rij("Amsterdam").getByRole("link")).toHaveAttribute("href", "#instellingen/onderdelen/n-ams"); expect(await root(page).locator("details.fold[open] > summary").allInnerTexts()).toEqual(["Per server"]); await past(page, "per server"); await page.setViewportSize({ width: 390, height: 780 }); await shot(page, "per-server");
  s.fout = "Je servers worden nog bijgewerkt."; await schakel("UpCloud Helsinki").click(); await expect(root(page).locator("[data-servers] [role=alert]")).toContainText("nog bijgewerkt"); await expect(schakel("UpCloud Helsinki")).toBeChecked();
  s.fout = ""; await schakel("UpCloud Helsinki").click(); await expect(schakel("UpCloud Helsinki")).not.toBeChecked(); await expect(schakel("UpCloud Helsinki")).toBeEnabled(); expect(s.gevraagd).toEqual(["server:houdt"]);
});

test("kan het niet, dan staat er waarom; en alles past op een smalle telefoon", async ({ page, request }) => {
  await start(page, request, 320); const s = await doeAlsof(page, straks()); await openOp(page, "#instellingen/opslagsoorten"); await expect(blok(page)).toBeVisible();
  const laat = async (v: Partial<Stand>, tekst: string, knoppen: string[]) => {
    s.v = { ...straks(), ...v }; await naarRust(page, "#instellingen/bewaren"); await naarRust(page, "#instellingen/opslagsoorten");
    await expect(blok(page)).toContainText(tekst); expect(await blok(page).getByRole("button").allInnerTexts()).toEqual(knoppen); await past(page, tekst);
  };
  await laat({ kan: false, reden: "plek", stand: null, vanaf: null }, "Je opslag staat op één plek", []);
  await laat({ kan: false, reden: "een", stand: null, vanaf: null }, "Je koos voor één back-up", []);
  await laat({ kan: false, reden: "versie", stand: null, vanaf: null }, "Je servers worden nog bijgewerkt", []);
  await laat({ reden: "prijs", stand: null, vanaf: null }, "Ophalen uit jouw opslag kan geld kosten", ["Ruimte maken", "Aanpassen"]);
  await laat({ stand: null, vanaf: null }, "Je krijgt eerst bericht, een week van tevoren", ["Ruimte maken", "Aanpassen", "Niet doen"]);
  await laat({}, "Tot die dag gebeurt er niets", ["Ruimte maken", "Aanpassen", "Niet doen"]);
});

test("scheelt het in de opslag ook, dan staat dat bij de keuze en in de uitleg; zet je het uit, dan niet meer", async ({ page, request }) => {
  const wijzen = (scheelt: number) => ({ wijzen: { profiel: { lagen: ["zuinig"], scheelt }, snel: { lagen: [], scheelt: 0 }, goedkoop: { lagen: ["zuinig"], scheelt }, archief: { lagen: ["zuinig"], scheelt } } });
  const opslagen = [{ naam: "scaleway-nl-ams", doel: "replica", bedrijf: "Scaleway", plek: "Amsterdam", stap: null, prijs: { gewoon: 0.01606, zuinig: 0.00803, archief: null }, heeft: { zuinig: true, archief: false, gebouw: true } }], meer = { opslagen, ...wijzen(0.803) };
  await start(page, request, 320); await doeAlsof(page, { ...straks(), vanaf: Date.now() - 1, bezig: true }, meer); await openOp(page, "#instellingen/opslagsoorten");
  await root(page).locator('[data-soort="fotos"]').click(); await expect(venster(page)).toContainText("Wat al een week langer niet open was, staat in je opslag goedkoper. Scheelt ongeveer"); await past(page, "de keuze"); await page.setViewportSize({ width: 390, height: 780 }); await shot(page, "opslag-keuze"); await venster(page).getByRole("button", { name: "Annuleren" }).click();
  await klap(page, "Hoe het werkt"); await expect(root(page)).toContainText("Een week later gaat het in je werkopslag naar een goedkopere soort."); await expect(root(page)).toContainText("alleen heen als er ook een kopie in een andere stad staat"); await past(page, "de uitleg"); await root(page).locator("summary", { hasText: "Hoe het werkt" }).scrollIntoViewIfNeeded(); await shot(page, "opslag-uitleg"); await klap(page, "Hoe het werkt");
  await klap(page, "Prijzen"); await expect(root(page)).toContainText("0,80"); await shot(page, "opslag-prijs"); await klap(page, "Prijzen");
  Object.assign(meer, wijzen(0)); await naarRust(page, "#instellingen/bewaren"); await naarRust(page, "#instellingen/opslagsoorten"); await klap(page, "Wat gaat waar"); await root(page).locator('[data-soort="fotos"]').click(); await expect(venster(page)).toContainText("In je opslag blijven ze staan zoals ze stonden.");
});

test("lukte de proef met een klein eigen bestand niet, dan staat er waarom en dat je bestanden blijven waar ze staan", async ({ page, request }) => {
  const opslag = (fout: string | null) => ({ opslagen: [{ naam: "scaleway-nl-ams", doel: "replica", bedrijf: "Scaleway", plek: "Amsterdam", stap: null, prijs: { gewoon: 0.01606, zuinig: 0.00803, archief: null }, heeft: { zuinig: true, archief: false, gebouw: true }, proef: { at: 1, klasse: "ONEZONE_IA", fout } }] }), meer = opslag("terug");
  await start(page, request); await doeAlsof(page, { ...straks(), vanaf: Date.now() - 1, bezig: true }, meer); await openOp(page, "#instellingen/opslagsoorten");
  const zin = root(page).getByRole("status").filter({ hasText: "goedkoper bewaren lukt niet" }); await expect(zin).toContainText("Scaleway, Amsterdam"); await expect(zin).toContainText("kwam niet terug in de gewone soort"); await expect(zin).toContainText("Je bestanden blijven staan"); await shot(page, "opslag-proef-mislukt"); expect(await hoog(page)).toBeLessThan(1.4);
  await page.setViewportSize({ width: 320, height: 780 }); await past(page, "de proef lukte niet");
  Object.assign(meer, opslag(null)); await naarRust(page, "#instellingen/bewaren"); await naarRust(page, "#instellingen/opslagsoorten"); await expect(blok(page)).toBeVisible(); await expect(zin).toHaveCount(0);
});

test("huur je je cloud bij een aanbieder, dan zie je geen prijzen of servers en kun je alleen ja of nee zeggen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const huur = { enabled: false, beheerd: true, soorten: undefined, wijzen: undefined, opslagen: undefined, stand: undefined, vast: undefined };
  await start(page, request); const s = await doeAlsof(page, straks(), huur); await openOp(page, "#instellingen/opslagsoorten");
  await expect(blok(page)).toContainText("Tot die dag gebeurt er niets"); await expect(root(page)).toContainText("Je aanbieder regelt in welke opslag alles staat"); expect(await blok(page).getByRole("button").allInnerTexts()).toEqual(["Aanpassen", "Niet doen"]); await expect(root(page)).not.toContainText(/Prijzen|Per server|€/); expect(await hoog(page)).toBeLessThan(1.3); await shot(page, "klant");
  await page.setViewportSize({ width: 320, height: 780 }); await past(page, "bij een aanbieder"); await knop(page, "Aanpassen").click(); await expect(venster(page).getByRole("radio")).toHaveCount(2); await venster(page).getByRole("radio", { name: "Niet doen" }).check(); await venster(page).getByRole("button", { name: "Opslaan" }).click(); await expect(venster(page)).toHaveCount(0);
  await expect(blok(page)).toContainText("Uit. Oude bestanden blijven op je servers"); expect(s.gevraagd).toEqual(["vanzelf:uit"]);
  s.v = { ...straks(), kan: false, reden: "pakket" }; await naarRust(page, "#instellingen/bewaren"); await naarRust(page, "#instellingen/opslagsoorten"); await expect(blok(page)).toContainText("Dit zit niet in je pakket"); await expect(blok(page).getByRole("button")).toHaveCount(0); const en = await inTaal(page, "en"); await doeAlsof(en, s.v, huur); await naarRust(en, "#instellingen/opslagsoorten"); await expect(blok(en)).toContainText("This is not in your plan"); await past(en, "in het Engels"); expect(errors).toEqual([]);
});
