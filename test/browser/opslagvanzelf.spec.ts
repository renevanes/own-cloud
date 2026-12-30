/** Zelf ruimte maken: het bericht vooraf, en op het scherm Soorten opslag nu beginnen, niet doen, uitzetten en weer aanzetten. */
import { expect, test, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { naarRust, openOp, past } from "./toestel.js";
// De nagebootste stand van het cluster komt via route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

type Stand = { stand: "aan" | "uit" | null; vanaf: number | null; bezig: boolean; telt: boolean; kan: boolean; reden: string | null };
const DAG = 864e5, straks = (): Stand => ({ stand: "aan", vanaf: Date.now() + 7 * DAG, bezig: false, telt: true, kan: true, reden: null });
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SCHERM}/verplaatsen-${naam}.png` }); } };

/** Een cloud zonder profiel, met opslag in twee steden. */
async function doeAlsof(page: Page, v: Stand, meer: Record<string, unknown> = {}) {
  const s = { v, gevraagd: [] as string[], log: [] as object[], fout: "" }, nul = { gewoon: 0, zuinig: 0, archief: 0 }, noteer = (wat: string, naar: string) => { s.gevraagd.push(`${wat}:${naar}`); s.log.unshift({ at: Date.now(), door: "Rene", wat, naar }); };
  await page.context().route(/\/api\/cluster\/opslagsoorten(\/\w+)?$/, (r) => {
    const q = r.request();
    if (q.method() !== "GET" && s.fout) return r.fulfill({ status: 409, json: { error: s.fout } });
    if (q.url().endsWith("/nu")) { s.v = { ...s.v, stand: "aan", vanaf: Date.now() - 1, bezig: true }; noteer("nu", "aan"); return r.fulfill({ json: { ok: true } }); }
    if (q.url().endsWith("/vanzelf")) { const { stand } = q.postDataJSON(); s.v = { ...s.v, stand, vanaf: stand === "aan" ? Date.now() - 1 : null, bezig: stand === "aan" }; noteer("vanzelf", stand); return r.fulfill({ json: { ok: true } }); }
    const geldt = s.v.bezig ? { dagen: 90, backup: "gewoon", alleenServer: true } : null, wacht = geldt && { gewoon: 90, groot: 90, soms: 180, vaak: 360 };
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
  await venster.getByRole("button", { name: "Naar Soorten opslag" }).click(); await expect(venster).toBeHidden();
  await expect(blok(page)).toContainText("Vanaf "); await expect(blok(page)).toContainText("Tot die dag gebeurt er niets"); expect(await hoog(page)).toBeLessThan(1.3); await shot(page, "scherm-vooraf");

  await knop(page, "Niet doen").click(); await expect(blok(page)).toContainText("Oude bestanden blijven op je servers"); await expect(knop(page, "Nu verplaatsen")).toHaveCount(0);
  await expect(page.locator('[data-soort="mail"]')).toContainText("Blijft op je servers");
  expect(s.gevraagd).toEqual(["vanzelf:uit"]); await expect(knop(page, "Aanzetten")).toBeFocused(); await shot(page, "scherm-uit");
});

test("nu verplaatsen, uitzetten en weer aanzetten; een fout staat bij de knop en verandert niets", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await start(page, request); const s = await doeAlsof(page, straks()); await openOp(page, "#instellingen/opslagsoorten");
  s.fout = "Nog niet elke server is bijgewerkt."; await knop(page, "Nu verplaatsen").click(); await expect(blok(page).getByRole("alert")).toContainText("Nog niet elke server is bijgewerkt."); await expect(knop(page, "Nu verplaatsen")).toBeEnabled(); expect(s.gevraagd).toEqual([]);
  s.fout = ""; await knop(page, "Nu verplaatsen").click(); await expect(blok(page)).toContainText("Is een server bijna vol"); await shot(page, "scherm-aan");
  const root = page.locator('.settings-sec[data-sec="opslagsoorten"]'); await expect(root.locator('[data-soort="fotos"]')).toContainText("Vanzelf, na 90 dagen");
  await knop(page, "Uitzetten").click(); await expect(knop(page, "Aanzetten")).toBeVisible(); await knop(page, "Aanzetten").click(); await expect(knop(page, "Uitzetten")).toBeVisible();
  expect(s.gevraagd).toEqual(["nu:aan", "vanzelf:uit", "vanzelf:aan"]);
  await root.locator("summary", { hasText: "Wat er veranderd is" }).click(); for (const zin of ["Vanzelf ruimte maken: uit", "Nu verplaatsen"]) await expect(root).toContainText(zin);
  await root.locator("summary", { hasText: "Hoe het werkt" }).click(); await expect(root).toContainText("dan gaat het van je servers af"); await expect(root).not.toContainText("Boven 100 MB al");
  await root.locator("summary", { hasText: "Wat gaat waar" }).click(); await root.locator('[data-soort="fotos"]').click(); const dlg = page.locator("dialog[open]"); await expect(dlg).toContainText("Vanzelf"); await expect(dlg.locator('input[value="snel"]')).toBeVisible(); await shot(page, "zelf-kiezen");
  expect(errors).toEqual([]);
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
  await laat({ reden: "prijs", stand: null, vanaf: null }, "Ophalen uit jouw opslag kan geld kosten", ["Aanzetten"]);
  await laat({ stand: null, vanaf: null }, "Je krijgt eerst bericht, een week van tevoren", ["Nu verplaatsen", "Niet doen"]);
  await laat({}, "Tot die dag gebeurt er niets", ["Nu verplaatsen", "Niet doen"]);
});
