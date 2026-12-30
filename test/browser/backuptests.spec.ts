import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const DAG = 864e5, NU = Date.now(), TOEN = { versie: "1.275", servers: 2, opslag: 3 };
const goed = (naam: string, land: string, o = {}) => ({ naam, land, ok: true, leeg: false, reden: null, melding: null, tot: NU - 2 * DAG, duur: 38 * 60_000, totaal: 78415, goed: 78415, mist: 0, stuk: 0, archief: 0, bytes: 16.13e9, inhoud: { mails: 76720, afspraken: 812, fotos: 1340, bestanden: 355 }, ...o });
const PLEKKEN = [goed("Amsterdam · Scaleway", "NL"), goed("Parijs · Scaleway", "FR", { archief: 12 }), goed("Frankfurt · UpCloud", "DE")];
const MIS = [PLEKKEN[0], goed("Parijs · Scaleway", "FR", { ok: false, reden: "bestanden", goed: 78412, mist: 2, stuk: 1, nagekeken: { goed: 1, hersteld: 2, mis: 0, stil: 0 } }), goed("Frankfurt · UpCloud", "DE", { ok: false, reden: "anders", melding: "socket hang up", totaal: null, goed: null, inhoud: null, bytes: null, tot: null, duur: 900 })];
const geschiedenis = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 1000 - i, at: NU - (2 + i * 7) * DAG, uit: i === 3 ? "mis" : "goed", buiten: false, verslag: null, toen: i ? null : TOEN, plekken: i === 3 ? MIS : i === 24 ? [] : i ? PLEKKEN : [PLEKKEN[0]] }));
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const niets = { totaal: 0, goed: 0, bytes: 0, duur: 900, inhoud: { mails: 0, afspraken: 0, fotos: 0, bestanden: 0 } };
const LEEG = { id: 900, at: NU - 6 * DAG, uit: "leeg", buiten: false, verslag: null, plekken: [goed("Frankfurt · UpCloud", "DE", { leeg: true, weg: true, tot: NU - 6 * DAG, ...niets })] };
const BUITEN = { id: 1100, at: NU - DAG, uit: "goed", buiten: true, verslag: "https://github.com/iemand/cloud/actions/runs/42", plekken: [goed("Frankfurt · UpCloud", "DE", { inhoud: null, duur: 12 * 60_000 })] };
const LOOPT = { sinds: NU - 3 * 3600e3, wacht: null as object | null, plekken: [{ naam: "Amsterdam · Scaleway", land: "NL", stand: "goed" }, { naam: "Parijs · Scaleway", land: "FR", stand: "nu", begin: NU - 3600e3, keer: 1, gedaan: 12345, van: 78415, eerder: 0 } as Record<string, unknown>, { naam: "Frankfurt · UpCloud", land: "DE", stand: "straks" }] };
/** Steekt er in dit vak iets uit? */
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

const NAMEN = [["Amsterdam · Scaleway", "NL"], ["Parijs · Scaleway", "FR"], ["Frankfurt · UpCloud", "DE"]];
const plek = (i: number, o = {}) => ({ naam: NAMEN[i][0], land: NAMEN[i][1], stand: "goed", gelukt: NU - 3600e3, at: NU - 3600e3, totaal: 78415, mist: 0, stuk: 0, ...o });
const KEUZES = { compleet: [1, 3, 7, 14], heel: [14, 30, 60, 90, 180], terug: [14, 30, 60, 90, 180], ramp: [30, 90, 180, 365, 0], hack: [30, 90, 180, 365, 0] };
const doel = (id: keyof typeof KEUZES, dagen: number, o = {}) => ({ id, stand: "goed", gelukt: NU - 3600e3, dagen, standaard: dagen, eigen: false, keuzes: KEUZES[id], volgende: NU + 20 * 3600e3, plek: null, bezig: null, plekken: [0, 1, 2].map((i) => plek(i)), ...o });
const KAN = { bezig: null, waarom: null, plek: "Frankfurt · UpCloud", prijs: 0.13, grens: 1, grenzen: [0.5, 1, 2, 5, 10] };
/** Alles in orde, op een paar gewone dagen na. */
const doelen = (o: Partial<Record<keyof typeof KEUZES, object>> = {}) => [
  doel("compleet", 1, o.compleet), doel("heel", 30, { plekken: [plek(0, { deel: 1 }), plek(1, { deel: 0.734, hersteld: 1 }), plek(2, { deel: 1 })], ...o.heel }),
  doel("terug", 30, { volgende: NU + 12 * DAG, plek: "Parijs · Scaleway", gelukt: NU - 2 * DAG, ...o.terug }), doel("ramp", 90, { stand: "nooit", gelukt: null, volgende: null, plekken: [], ...o.ramp }),
  doel("hack", 90, { volgende: NU + 80 * DAG, gelukt: NU - 10 * DAG, plekken: [plek(0, { totaal: 8 }), plek(1, { totaal: 8 }), plek(2, { stand: "leeg", totaal: 0, waarom: "zonder", gelukt: null })], ...o.hack }),
];

async function open(page: Page, tests: object[], o: object = {}, bezig: object | null = null) {
  const stand = { bezig, tests, doelen: doelen() as Record<string, any>[], oefening: KAN as object };
  await page.request.post("/__test/reset");
  await page.route("**/api/backuptests/oefening", (r) => r.fulfill({ json: stand.oefening }));
  await page.route("**/api/backuptests*", (r) => {
    const voor = Number(new URL(r.request().url()).searchParams.get("voor") ?? Infinity), l = stand.tests as { id: number; uit: string }[], tel = (uit: string) => l.filter((t) => t.uit === uit).length;
    const na = voor === Infinity ? l : l.slice(l.findIndex((t) => t.id === voor) + 1);
    return r.fulfill({ json: { cluster: true, doelen: stand.doelen, aantal: l.length, mislukt: tel("mis"), leeg: tel("leeg"), bezig: stand.bezig, gevuld: true, tests: na.slice(0, 20), ...o } });
  });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/backuptests");
  return { root: page.locator('.settings-sec[data-sec="backuptests"]'), stand };
}

test("de vijf vragen, met per vraag de uitslag van elke opslagplaats", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { root } = await open(page, geschiedenis(3)), dlg = page.locator("#backupdoelDlg"), rij = root.locator("[data-doelen] [data-doel]"), dicht = async () => { await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page); };
  await expect(root.locator(".meer-status.ok")).toContainText("Je back-up werkt"); await expect(rij).toHaveCount(5); await expect(rij.locator(".sv-merk.goed")).toHaveCount(4);
  await expect(rij.nth(1)).toContainText("73% nagekeken, de rest volgt"); await expect(rij.nth(3)).toContainText("Nog niet");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="backuptests"]')).toEqual([]); await shot(page, "backuptests");
  await rij.nth(0).click(); await expect(dlg.locator("li")).toHaveCount(3); await expect(dlg.locator("li").first()).toContainText("Alle 78.415 bestanden staan er, en de database is bij."); await expect(dlg).toContainText("De volgende keer is"); expect(await past(page, "#backupdoelDlg")).toEqual([]); await shot(page, "doel-compleet"); await dicht();
  await rij.nth(1).click(); await expect(dlg.locator("li").nth(1)).toContainText("Opnieuw neergezet omdat ze stuk of weg waren: 1. Nu 73% van alles nagekeken."); await expect(dlg.locator("li").first()).toContainText("Alles is een keer nagekeken."); await shot(page, "doel-heel"); await dicht();
  await rij.nth(2).click(); await expect(dlg).toContainText("Parijs · Scaleway is de volgende, rond"); await expect(dlg.getByRole("button", { name: "Geschiedenis" })).toHaveCount(0); await shot(page, "doel-terug"); await dicht();
  await rij.nth(3).click(); await expect(dlg).toContainText(/Een oefening kost nu ongeveer €\s0,13, in Frankfurt · UpCloud\./); await expect(dlg.getByRole("button", { name: "Nu oefenen" })).toBeEnabled(); expect(await past(page, "#backupdoelDlg")).toEqual([]); await shot(page, "doel-oefening"); await dicht();
  expect(errors).toEqual([]);
});

test("ook na een inbraak: de uitslag per back-up, wat niet meetelt, en nu oefenen", async ({ page }) => {
  const { root, stand } = await open(page, []), dlg = page.locator("#backupdoelDlg"), rij = root.locator('[data-doel="hack"]'), li = dlg.locator("li"), gestuurd: string[] = [], dicht = async () => { await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page); };
  await page.route("**/api/backuptests/hack/nu", (r) => { gestuurd.push(r.request().method()); stand.doelen = doelen({ hack: { bezig: { sinds: NU, naam: "Amsterdam · Scaleway", gedaan: null, van: null } } }); return r.fulfill({ json: { ok: true } }); });
  await expect(rij).toContainText("Ook na een inbraak?"); await rij.click(); await expect(li).toHaveCount(3); await expect(li.first()).toContainText("Voorgoed wissen lukte niet."); await expect(li.nth(2)).toContainText("Deze opslagplaats bewaart geen oude versies."); await expect(li.nth(2)).toContainText("Telt niet mee");
  await expect(dlg).toContainText("De volgende oefening is rond"); await expect(dlg.getByLabel("Hoe vaak")).toHaveValue(""); expect(await past(page, "#backupdoelDlg")).toEqual([]); await shot(page, "doel-hack");
  await dlg.getByRole("button", { name: "Nu oefenen" }).click(); await expect(dlg.locator('[role="status"]')).toContainText("De oefening is begonnen."); expect(gestuurd).toEqual(["POST"]); await expect(dlg.getByRole("button", { name: "Bezig" })).toBeDisabled(); await dicht();
  // Mis: bovenaan staat dat de back-up werkt, maar nog niet na een inbraak.
  stand.doelen = doelen({ hack: { stand: "mis", plekken: [plek(0, { stand: "mis", waarom: "wisbaar" }), plek(1, { stand: "mis", waarom: "kwijt", mist: 2, stuk: 1 })] } }); await page.reload();
  await expect(root.locator(".meer-status.warn")).toContainText("Je back-up werkt, maar nog niet na een inbraak"); await rij.click(); await expect(li.first()).toContainText("Je servers kunnen hier oude versies voorgoed wissen"); await expect(li.nth(1)).toContainText("Ontbreekt: 2. Beschadigd: 1."); await shot(page, "doel-hack-mis"); await dicht();
  // Geen enkele back-up die meetelt, en nog nooit geoefend: dat maakt de rest niet slechter.
  stand.doelen = doelen({ hack: { stand: "leeg", gelukt: null, plekken: [plek(0, { stand: "leeg", waarom: "zicht", gelukt: null })] } }); await page.reload(); await expect(root.locator(".meer-status.ok")).toBeVisible(); await expect(rij).toContainText("Geen back-up die oude versies bewaart"); await expect(rij).toContainText("Telt niet mee");
  stand.doelen = doelen({ hack: { stand: "nooit", gelukt: null, volgende: null, plekken: [] } }); await page.reload(); await expect(rij).toContainText("Nog niet geoefend"); await rij.click(); await expect(dlg).toContainText("Dit begint zodra een volledige proef is gelukt.");
});

test("er is iets mis, of nog niet alles is bewezen", async ({ page }) => {
  const { root, stand } = await open(page, []), dlg = page.locator("#backupdoelDlg"), rij = root.locator("[data-doelen] [data-doel]"), dicht = async () => { await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page); };
  stand.doelen = doelen({ compleet: { stand: "mis", plekken: [plek(0), plek(1, { stand: "mis", mist: 12, achter: 3 }), plek(2, { stand: "wacht", onderweg: 500 })] }, heel: { stand: "stil", plekken: [plek(0, { stand: "stil" }), plek(1, { stand: "mis", stuk: 1 })] }, terug: { stand: "nooit", gelukt: null, volgende: null, plek: null, plekken: [plek(0, { stand: null, gelukt: null, at: null })] } });
  await vensterDicht(page); await page.reload();
  await expect(root.locator(".meer-status.fail")).toContainText("Er is iets mis met je back-up"); await expect(rij.nth(0)).toContainText("Parijs · Scaleway"); await expect(rij.nth(0)).toContainText("Niet goed"); await expect(rij.nth(1)).toContainText("Geen antwoord"); await expect(rij.nth(2)).toContainText("Nog geen uitslag"); await shot(page, "doelen-mis");
  await rij.nth(0).click(); await expect(dlg).toContainText("Er ontbreken 12 van 78.415 bestanden. Je cloud zet ze er opnieuw neer. De database mist 3 wijzigingen."); await expect(dlg).toContainText("Nog onderweg: 500 van 78.415 bestanden."); expect(await past(page, "#backupdoelDlg")).toEqual([]); await shot(page, "doel-mis"); await dicht();
  await rij.nth(1).click(); await expect(dlg).toContainText("Deze opslagplaats gaf geen antwoord."); await expect(dlg).toContainText("Beschadigd: 1. Ontbreekt: 0. Een goed exemplaar terugzetten lukte niet."); await dicht();
  await rij.nth(2).click(); await expect(dlg).toContainText("Nog niet aan de beurt geweest."); await expect(dlg).toContainText("De volgende keer begint zodra alles op elke opslagplaats staat."); await dicht();
  stand.doelen = doelen({ terug: { stand: "deels", volgende: 0, plek: "Frankfurt · UpCloud" } }); await page.reload(); await expect(root.locator(".meer-status.warn")).toContainText("Nog niet alles is bewezen"); await rij.nth(2).click(); await expect(dlg).toContainText("Frankfurt · UpCloud is nu aan de beurt. Dat begint binnen een kwartier.");
});

test("zelf kiezen hoe vaak, nu testen, en de eerdere keren", async ({ page }) => {
  const { root, stand } = await open(page, geschiedenis(1)), dlg = page.locator("#backupdoelDlg"), gestuurd: unknown[] = [];
  const oud = (id: number) => ({ id, at: NU - (100 - id) * DAG, stand: id === 98 ? "mis" : "goed", toen: TOEN, plekken: [{ ...plek(0), duur: 900 }, { ...plek(1, id === 98 ? { stand: "mis", mist: 4 } : {}), duur: 900 }] });
  await page.route("**/api/backuptests/**", (r) => {
    const q = r.request(), u = new URL(q.url()); gestuurd.push([q.method(), u.pathname.split("/backuptests/")[1] + u.search, q.postDataJSON()]);
    if (q.method() === "PATCH") { const { dagen } = q.postDataJSON(); stand.doelen = doelen({ compleet: { dagen: dagen ?? 1, eigen: dagen !== null } }); return r.fulfill({ json: { ok: true } }); }
    if (q.method() === "POST") { stand.doelen = doelen({ compleet: { bezig: { sinds: NU, naam: "Amsterdam · Scaleway", gedaan: 2000, van: 78415 } } }); return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { aantal: 12, tests: u.search ? [oud(89), oud(88)] : Array.from({ length: 10 }, (_, i) => oud(99 - i)) } });
  });
  await root.locator('[data-doel="compleet"]').click(); const kies = dlg.getByLabel("Hoe vaak"); await expect(kies.locator("option")).toHaveText(["Volgens je profiel (elke dag)", "Elke dag", "Elke drie dagen", "Elke week", "Elke twee weken"]);
  await kies.selectOption("7"); await expect(dlg.locator('[role="status"]')).toHaveText("Opgeslagen."); await expect(kies).toHaveValue("7"); await kies.selectOption(""); await expect.poll(() => gestuurd).toEqual([["PATCH", "compleet", { dagen: 7 }], ["PATCH", "compleet", { dagen: null }]]); await expect(kies).toHaveValue("");
  await dlg.getByRole("button", { name: "Geschiedenis" }).click(); const eerder = dlg.locator("h4 + ul > li"); await expect(eerder).toHaveCount(10); await expect(eerder.nth(1)).toContainText("Parijs · Scaleway: Er ontbreken 4 van 78.415 bestanden."); await expect(eerder.first()).toContainText("Versie 1.275. Je cloud had toen 2 servers en 3 opslagplaatsen."); await shot(page, "doel-eerder");
  await dlg.getByRole("button", { name: "Meer laten zien" }).click(); await expect(eerder).toHaveCount(12); await expect(dlg.getByRole("button", { name: "Meer laten zien" })).toHaveCount(0); expect(gestuurd.at(-1)).toEqual(["GET", "compleet?voor=90", null]); expect(await past(page, "#backupdoelDlg")).toEqual([]);
  await dlg.getByRole("button", { name: "Nu testen" }).click(); await expect(dlg.getByRole("button", { name: "Bezig" })).toBeDisabled(); await expect(dlg.locator('[role="status"]')).toContainText("De test is gestart."); await expect(root.locator('[data-doel="compleet"]')).toContainText("Nu bezig: 2.000 van 78.415 bestanden"); expect(gestuurd.at(-1)).toEqual(["POST", "compleet/nu", null]);
  // De uitslag komt er vanzelf, ook in het open venster.
  stand.doelen = doelen({ compleet: { gelukt: Date.now() } }); await expect(dlg.locator('[role="status"]')).toHaveText("De test is klaar.", { timeout: 15_000 }); await expect(dlg.getByRole("button", { name: "Nu testen" })).toBeEnabled();
});

test("de uitslag van een volledige proef, en de hele geschiedenis", async ({ page }) => {
  const { root } = await open(page, geschiedenis(25)), dlg = page.locator("#backuptestDlg");
  await root.locator("summary", { hasText: "Volledige proeven" }).click(); const rijen = root.locator(".meer-group [data-test]");
  await expect(root).toContainText("25 keer getest, waarvan 1 keer mislukt."); await expect(rijen).toHaveCount(4); await expect(rijen.first()).toBeVisible();
  await expect(root.locator("details.fold[open]")).toHaveCount(1); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "backuptests-alle");
  await root.locator("[data-vergelijk]").click(); await expect(dlg).toContainText("Opslagplaatsen vergelijken");
  await expect(dlg).toContainText("gelukt"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await rijen.nth(0).click(); await expect(dlg).toContainText("Proef gelukt"); await expect(dlg).toContainText("Versie 1.275. Je cloud had toen 2 servers en 3 opslagplaatsen."); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await rijen.nth(3).click(); await expect(dlg).toContainText("Proef mislukt"); await expect(dlg).toContainText("78.415 bestanden nagekeken. Ontbreekt: 2. Beschadigd: 1."); await expect(dlg).toContainText("Je cloud keek ze daarna zelf nog eens na. Nu staat alles goed in deze back-up."); await expect(dlg).toContainText("Opnieuw neergezet: 2."); await expect(dlg).toContainText("Melding: socket hang up"); await expect(dlg).toContainText("Terug te halen: 76.720 mails, 812 afspraken, 1.340 foto's en 355 bestanden.");
  expect(await past(page, "#backuptestDlg")).toEqual([]); await shot(page, "backuptests-mislukt"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  // De rest komt in stukken; ook de oudste is te openen.
  for (const n of [8, 12, 16, 20, 24, 25]) { await root.getByRole("button", { name: "Meer laten zien" }).click(); await expect(rijen).toHaveCount(n); }
  await expect(root.getByRole("button", { name: "Meer laten zien" })).toHaveCount(0); await rijen.nth(24).click(); await expect(dlg).toContainText("Van deze test is alleen bewaard of hij lukte."); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await root.locator("summary", { hasText: "Hoe het werkt" }).click(); await expect(root).toContainText("Een update wacht nooit op een test."); await expect(rijen.first()).toBeHidden(); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "backuptests-hoe");
});

test("een lege proef is niet gelukt, en een proef van buiten je cloud staat ertussen", async ({ page }) => {
  const { root } = await open(page, [BUITEN, LEEG]), dlg = page.locator("#backuptestDlg"), rijen = root.locator(".meer-group [data-test]"), dicht = () => dlg.getByRole("button", { name: "Sluiten" }).click();
  await root.locator("summary", { hasText: "Volledige proeven" }).click(); await expect(root).toContainText("2 keer getest, nooit mislukt. 1 keer was je cloud nog leeg."); await expect(rijen.nth(0)).toContainText("Buiten je cloud: Frankfurt · UpCloud"); await expect(rijen.nth(0)).toContainText("Gelukt"); await expect(rijen.nth(1)).toContainText("Leeg");
  await expect(root.locator("details.fold[open]")).toHaveCount(1); expect(await past(page, '.settings-sec[data-sec="backuptests"]')).toEqual([]);
  await rijen.nth(1).click(); await expect(dlg).toContainText("Lege proef"); await expect(dlg).toContainText("Er stond toen nog niets in je cloud."); await expect(dlg).toContainText("Je cloud gebruikt deze opslagplaats niet meer."); await expect(dlg).not.toContainText("0 mails"); await expect(dlg).not.toContainText("Gelukt"); await dicht();
  await rijen.nth(0).click(); await expect(dlg).toContainText("Proef gelukt"); await expect(dlg).toContainText("op een tijdelijke server"); await expect(dlg.getByRole("link", { name: "Verslag op GitHub" })).toHaveAttribute("href", BUITEN.verslag); await expect(dlg).toContainText("78.415 bestanden nagekeken, alles klopt."); await expect(dlg).not.toContainText("Terug te halen"); expect(await past(page, "#backuptestDlg")).toEqual([]); await shot(page, "backuptests-buiten-venster");
});

test("een proef die loopt: per opslagplaats hoe ver, en waarom hij wacht", async ({ page }) => {
  const { root, stand } = await open(page, geschiedenis(3), {}, LOOPT), nu = LOOPT.plekken[1], zet = (p: object, wacht: object | null = null) => { stand.bezig = { ...LOOPT, wacht, plekken: [LOOPT.plekken[0], { ...nu, ...p }, LOOPT.plekken[2]] }; };
  const rij = root.locator("details.fold[open] li"); await expect(root.locator("summary", { hasText: "De proef die nu loopt" })).toContainText("1 van 3"); await expect(rij).toHaveCount(3);
  await expect(rij.nth(0)).toContainText("Gelukt"); await expect(rij.nth(1)).toContainText("12.345 van 78.415 bestanden nagekeken"); await expect(rij.nth(1)).toContainText("15%"); await expect(rij.nth(1)).toContainText("Bezig sinds"); await expect(rij.nth(2)).toContainText("Komt hierna");
  expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, '.settings-sec[data-sec="backuptests"]')).toEqual([]); await shot(page, "backuptests-bezig");
  // Het loopt vanzelf mee.
  const later = { timeout: 15_000 };
  zet({ gedaan: 41000, keer: 2, eerder: 12000 }); await expect(rij.nth(1)).toContainText("52%", later); await expect(rij.nth(1)).toContainText("Hij ging hier verder waar hij was."); await expect(rij.nth(1).locator("progress")).toHaveJSProperty("value", 52);
  zet({ gedaan: 900, keer: 3 }); await expect(rij.nth(1)).toContainText("Dit is poging 3.", later);
  zet({ gedaan: undefined, van: undefined, eerder: undefined, keer: 3 }); await expect(rij.nth(1)).toContainText("Haalt eerst de database terug", later); await expect(rij.nth(1)).not.toContainText("poging");
  zet({}, { om: "rem", tot: Date.now() + 60_000 }); await expect(root).toContainText(/Je cloud stopte onverwacht tijdens deze test\. Hij gaat .* om \d\d:\d\d vanzelf verder\./, later); await expect(rij.nth(1)).toContainText("Wacht"); await expect(rij.nth(1)).not.toContainText("Bezig sinds"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "backuptests-wacht");
  zet({}, { om: "stil", tot: 0 }); await expect(root).toContainText("Je hebt hem stilgezet. Verder laten gaan kan bij Op de achtergrond.", later); await expect(root.getByRole("link", { name: "Op de achtergrond" })).toHaveAttribute("href", "#instellingen/achtergrond");
  // De oefeningen staan zolang in een eigen blok, zodat het scherm kort blijft.
  await expect(root.locator('[data-doel="hack"]')).toBeHidden(); await root.locator("summary", { hasText: "Oefeningen" }).click(); await expect(root.locator('[data-doel="hack"]')).toBeVisible(); await expect(root.locator('[data-doel="ramp"]')).toBeVisible();
  // Klaar: de proef staat bovenaan in de lijst.
  stand.bezig = null; stand.tests = [{ id: 1001, at: Date.now(), uit: "goed", buiten: false, verslag: null, plekken: PLEKKEN }, ...stand.tests]; await expect(root.locator("summary", { hasText: "De proef die nu loopt" })).toHaveCount(0, later); await expect(root.locator("summary", { hasText: "Volledige proeven" })).toContainText("4");
});

test("de oefening zonder je servers: wat hij kost, hoe ver hij is, stoppen, en wat eruit kwam", async ({ page }) => {
  const { root, stand } = await open(page, geschiedenis(1)), dlg = page.locator("#backupdoelDlg"), gestuurd: unknown[] = [], ramp = root.locator('[data-doel="ramp"]'), later = { timeout: 15_000 };
  const loopt = (fase: string, o = {}) => { stand.oefening = { ...KAN, waarom: "bezig", plek: null, prijs: 0.97, bezig: { fase, stap: null, begin: NU - 60_000, tot: NU + 6 * 3600e3, bron: "Parijs · Scaleway", plek: "Frankfurt · UpCloud", gedaan: null, van: null, ...o } }; stand.doelen = doelen({ ramp: { bezig: { sinds: NU - 60_000, naam: "Parijs · Scaleway", gedaan: null, van: null } } }); };
  await page.route(/api\/backuptests\/ramp/, (r) => { const q = r.request(); gestuurd.push([q.method(), q.url().split("/backuptests/")[1], q.postDataJSON()]); if (q.method() === "PATCH") stand.oefening = { ...KAN, ...q.postDataJSON() }; else if (q.url().endsWith("/nu")) loopt("eerste"); else loopt("opruimen"); return r.fulfill({ json: { ok: true } }); });
  await ramp.click(); await expect(dlg.getByLabel("Hooguit per keer").locator("option")).toHaveText(["€ 0,50", "€ 1,00", "€ 2,00", "€ 5,00", "€ 10,00"].map((t) => new RegExp(t.replace(" ", "\\s")))); await dlg.getByLabel("Hooguit per keer").selectOption("2"); await expect(dlg.locator('[role="status"]')).toHaveText("Opgeslagen."); await expect(dlg.getByLabel("Hooguit per keer")).toHaveValue("2"); expect(gestuurd).toEqual([["PATCH", "ramp", { grens: 2 }]]);
  await dlg.getByRole("button", { name: "Nu oefenen" }).click(); await expect(dlg.locator('[role="status"]')).toContainText("De oefening begint zo."); const stap = dlg.locator("[data-stappen] li"); await expect(stap).toHaveCount(5); await expect(stap.nth(0)).toContainText("Bezig"); await expect(dlg.getByLabel("Hoe vaak")).toHaveCount(0);
  loopt("terug", { stap: "bestanden", gedaan: 12345, van: 78415 }); await expect(stap.nth(1)).toContainText("Haalt de bestanden terug: 12.345 van 78.415", later); await expect(stap.nth(0)).toContainText("Klaar"); expect(await past(page, "#backupdoelDlg")).toEqual([]); await shot(page, "oefening-bezig");
  await dlg.getByRole("button", { name: "Stoppen" }).click(); await expect(dlg.locator('[role="status"]')).toContainText("De oefening stopt."); await expect(stap.nth(4)).toContainText("Bezig"); await expect(dlg.getByRole("button", { name: "Stoppen" })).toHaveCount(0); expect(gestuurd.at(-1)).toEqual(["POST", "ramp/stop", null]);
  // Klaar: de uitslag staat bij de vraag en in de geschiedenis, met hoe lang alles duurde.
  stand.oefening = KAN; stand.doelen = doelen({ ramp: { stand: "goed", gelukt: NU, volgende: NU + 90 * DAG, plekken: [plek(1, { stil: 9200 })] } });
  stand.tests = [{ id: 1200, at: NU, uit: "goed", buiten: true, verslag: null, toen: TOEN, oefening: { plek: "Frankfurt · UpCloud", server: 150_000, terug: 25 * 60_000, reserve: 11 * 60_000, stil: 9200, kosten: 0.13, scheids: "opslag" }, plekken: [PLEKKEN[1]] }, { id: 1199, at: NU - DAG, uit: "mis", buiten: true, verslag: null, toen: TOEN, oefening: { plek: "Frankfurt · UpCloud", server: null, terug: null, reserve: null, stil: null, kosten: 0.05 }, plekken: [goed("Parijs · Scaleway", "FR", { ok: false, reden: "server", melding: "de aanbieder maakte geen server: quota", totaal: null, goed: null, inhoud: null, bytes: null, tot: null, duur: 60_000 })] }, ...stand.tests];
  await expect(dlg).toContainText("De reserve nam het na 9 seconden over.", later); await expect(dlg).toContainText("De volgende oefening is rond"); await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page); await expect(ramp).toContainText("Goed");
  const uit = page.locator("#backuptestDlg"), rijen = root.locator(".meer-group [data-test]"); await root.locator("summary", { hasText: "Volledige proeven" }).click(); await expect(rijen.first()).toContainText("Oefening zonder je servers: Parijs · Scaleway"); await rijen.first().click();
  await expect(uit).toContainText("De eerste server was er na 3 minuten."); await expect(uit).toContainText("Na 9 seconden kon je cloud weer alles opslaan, op de reserve."); await expect(uit).toContainText("Een derde server was daar niet voor nodig."); await expect(uit).toContainText(/Het kostte ongeveer €\s0,13\./); expect(await past(page, "#backuptestDlg")).toEqual([]); await shot(page, "oefening-uitslag"); await uit.getByRole("button", { name: "Sluiten" }).click();
  await rijen.nth(1).click(); await expect(uit).toContainText("Je back-up is deze keer niet getest."); await expect(uit).toContainText("Melding: de aanbieder maakte geen server: quota"); await uit.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page);
  // Kan het nu niet, dan staat erbij waarom.
  stand.oefening = { ...KAN, waarom: "grens", plek: null, prijs: 3.4 }; await ramp.click(); await expect(dlg).toContainText(/ongeveer €\s3,40\. Dat is meer dan je grens\./); await expect(dlg.getByRole("button", { name: "Nu oefenen" })).toBeDisabled();
});

test("nog nooit getest, een losse server, en de weg erheen", async ({ page }) => {
  const { root, stand } = await open(page, []); stand.doelen = (["compleet", "heel", "terug", "ramp"] as const).map((id) => doel(id, 30, { stand: "nooit", gelukt: null, volgende: id === "terug" ? null : 0, plekken: [] })); await vensterDicht(page); await page.reload();
  await expect(root.locator(".meer-status.warn")).toContainText("Nog niet alles is bewezen"); await expect(root.locator('[data-doel="compleet"]')).toContainText("Begint binnen een kwartier"); await expect(root.locator("summary")).toHaveCount(1);
  await page.unroute("**/api/backuptests*"); await page.reload(); await expect(root).toContainText("Deze cloud draait op één losse server.");
});

test("op de computer staat alles onder elkaar", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 }); const { root } = await open(page, geschiedenis(9)); await expect(root.locator(".meer-group [data-test]")).toHaveCount(4); await expect(root.getByRole("heading", { name: "Volledige proeven" })).toBeVisible(); await shot(page, "backuptests-computer");
});
