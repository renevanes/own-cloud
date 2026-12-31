import { test, expect } from "@playwright/test";
import { PROFIELEN, TREDEN, kenmerk, kiesOpslag, weeg, type Kandidaat, type Opslagplek, type Staat } from "../../src/cluster/afweging.js";
import { PAST_BIJ } from "../../src/cluster/bijwerktijd.js";
import { gevolgen, inHetKort } from "../../src/cluster/gevolgen.js";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const plek = (provider: string, naam: string, stad: string, country: string, d: number, g: number, oordeel: string): Kandidaat[] => (["data", "witness"] as const).map((kind) => ({ kind, provider, naam, region: stad, stad, country, size: "s", bedrag: kind === "data" ? d : g, oordeel, cpus: 2, ram: 2, schijf: 25 }));
const aanbod = [...plek("scaleway", "Scaleway", "Amsterdam", "NL", 11.62, 11.62, "europees"), ...plek("scaleway", "Scaleway", "Parijs", "FR", 11.62, 11.62, "europees"), ...plek("scaleway", "Scaleway", "Warschau", "PL", 11.62, 11.62, "europees"), ...["Amsterdam", "Parijs"].flatMap((stad) => [{ cpus: 4, ram: 8, schijf: 25, bedrag: 38 }, { cpus: 2, ram: 4, schijf: 160, bedrag: 27 }].map((m): Kandidaat => ({ kind: "data", provider: "scaleway", naam: "Scaleway", region: stad, stad, country: "NL", size: "g", oordeel: "europees", ...m }))), ...plek("hetzner", "Hetzner Cloud", "Neurenberg", "DE", 6.4, 6.4, "kanttekening")];
const staat: Staat[] = [{ ...aanbod[0], nodeId: "n1", vast: false }];
const opslag: Opslagplek[] = [["Scaleway", "Amsterdam"], ["Scaleway", "Parijs"], ["UpCloud", "Helsinki"]].map(([bedrijf, plek], i) => ({ naam: `b${i}`, provider: bedrijf.toLowerCase(), bedrijf, plek, oordeel: "europees", heel: true, bekend: true, werk: false }));
const kost = (n: string[]) => n.reduce((a, x) => a + (x === "b2" ? 5 : 0.6), 0), ALLE = kost(opslag.map((s) => s.naam));

test("profiel op de telefoon: kiezen na een voorbeeld, bijstellen en doorvoeren", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  let v: any = null, werk: any = null, wacht: string | null = null; let los: any[] = [], adres: any = null, dnsGoed = false; const gestuurd: any[] = [];
  const reken = (k: any) => { const { los } = kiesOpslag(k, opslag, ["scaleway"], kost), x = weeg(k, aanbod, staat, kost(opslag.filter((s) => !los.includes(s)).map((s) => s.naam)), { los, opslagNu: ALLE }, undefined, { aan: false, klaar: false, plekken: opslag.filter((s) => !los.includes(s)).map((s) => ({ provider: s.provider, stad: s.plek })) }); return x && { ...x, wat: kenmerk(x) }; };
  const regels = { snapshotEveryHours: 24, drillEveryDays: 7, retentionDays: 30, opslag: 0, kopieen: opslag.map((s) => s.bedrijf) };
  const wat = (k: any) => gevolgen(k, reken(k)!.servers, { ...regels, opslag: k.opslag, kopieen: opslag.filter((s) => !reken(k)!.los.includes(s)).map((s) => s.bedrijf) }, { servers: staat as never, regels });
  await page.route(/\/api\/cluster\/profiel(\/\w+)?$/, (r) => {
    const url = r.request().url(), body = r.request().method() === "GET" ? null : r.request().postDataJSON();
    if (url.endsWith("voorbeeld")) return r.fulfill({ json: reken(body) ? { plan: reken(body), kort: inHetKort(reken(body)!.servers, 3 - reken(body)!.los.length, body.beslist === 1, body.beslist === 2), gevolgen: wat(body) } : { plan: null, kort: null, gevolgen: null } });
    if (url.endsWith("doen")) { gestuurd.push(body); werk = { fase: "bij", sinds: 1, begonnen: 1, vanzelf: false, fout: null, wacht: null }; return r.fulfill({ json: { ok: true } }); }
    if (url.endsWith("adres")) return r.fulfill({ json: { goed: dnsGoed, leesbaar: true } });
    if (body) { if (body.zelf && body.max === null) return r.fulfill({ status: 400, json: { error: "Vul eerst in wat je cloud hooguit mag kosten." } }); v = body; return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { enabled: true, voorkeur: v, treden: TREDEN, max: v?.max ?? null, grens: { bedrag: v?.max ?? null, bevestigd: !wacht, botst: null }, kostenBedrag: 22.5, kostenBtw: false, plan: v && (wacht ? { ...reken(v)!, vanzelf: wacht, eenmalig: 8.5, over: "Deze maand kan je cloud ongeveer € 50,34 kosten, omdat oude en nieuwe servers even naast elkaar draaien. Dat is meer dan je grens van € 50,00.", alles: reken(v)!.bedrag + 6 } : reken(v)), gevolgen: v && wat(v), vooraf: null, werk, terug: false, losgekoppeld: los,
      verdeling: { at: 1, server: { bytes: 4.2e9, aantal: 312 }, opslag: [{ naam: "Scaleway Amsterdam", doel: "replica", bytes: { gewoon: 2.1e9, zuinig: 9.4e9, archief: 0 }, kosten: 0.1, zonder: 0.18 }, { naam: "Scaleway Parijs", doel: "backup", bytes: { gewoon: 1e9, zuinig: 0, archief: 10.5e9 }, kosten: 0.04, zonder: 0.18 }] }, ruimte: "vraag", adresVanzelf: false, adres, sleutels: 2,
      profielen: PROFIELEN.map((p) => { const x = reken({ profiel: p.id, ...p.v, max: v?.max ?? null, zelf: false }); return { ...p, aanrader: !!p.aanrader, bedrag: x?.bedrag ?? null, gehaald: !!x?.gehaald, kort: x && inHetKort(x.servers, 3 - x.los.length, p.v.beslist === 1, p.v.beslist === 2) }; }) } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await expect(page.locator("#tab-vandaag")).toBeVisible(); await page.goto("/#instellingen/profiel");
  const root = page.locator('.settings-sec[data-sec="profiel"]'), dlg = page.locator("dialog[open]");
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  const hoog = () => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);
  await expect(root.locator("[data-profiel]")).toHaveCount(PROFIELEN.length); await expect(root).toContainText("Aanrader"); await expect(page.getByRole("navigation", { name: "Plek in het menu" })).toBeVisible(); // de regel met waar je bent hoort bij de hoogte
  expect(await hoog()).toBeLessThan(1.3); await shot("kiezen");

  // Het goedkoopste: van alles één, met het risico er open bij. Bekijken verandert niets.
  await expect(root.locator('[data-profiel="goedkoopst"]')).toContainText("1 server, 1 stad, 1 cloud, 1 back-up");
  await root.locator('[data-profiel="goedkoopst"]').click(); await expect(dlg).toContainText("ben je alles kwijt"); await expect(dlg).toContainText("1 kopie buiten je servers, bij Scaleway"); await expect(dlg).toContainText("Nu: 3 kopieën");
  await shot("goedkoopst"); await dlg.locator("[data-dicht]").click(); await expect(dlg).toHaveCount(0); expect(v).toBeNull();

  await root.locator('[data-profiel="gewoon"]').click();
  await expect(dlg).toContainText("Hetzner Cloud, Neurenberg"); await expect(dlg).toContainText("Blijft"); await expect(dlg).toContainText("2 met al je gegevens"); await expect(dlg).toContainText("Nu: 1 server"); await expect(dlg).toContainText("Na drie maanden"); await shot("voorbeeld");
  expect(v).toBeNull(); await dlg.locator("[data-kies]").click(); await expect(dlg).toHaveCount(0);
  expect(v.uitval).toBe(2); expect(v.opslag).toBe(2); expect(gestuurd).toEqual([]);
  await expect(root.locator("[data-doen]")).toBeVisible(); await expect(root).toContainText("Je cloud kost € 22,50 per maand, zonder btw"); expect(await hoog()).toBeLessThan(1.3); await shot("advies");

  await root.locator("summary", { hasText: "Oude bestanden" }).click(); await expect(root).toContainText("Na drie maanden"); await expect(root).toContainText("Je cloud vraagt het eerst"); await expect(root).toContainText("312 grote bestanden"); await expect(root).toContainText("€ 0,22"); await expect(root.locator("[data-doen]")).toBeHidden(); await expect.poll(hoog).toBeLessThan(1.3); await shot("oude-bestanden");
  await root.locator("summary", { hasText: "Vanzelf doorvoeren" }).click();
  await root.locator("input[name=zelf]").check(); await root.locator("#profielZelf button").click(); await expect(root.locator("#profielZelf .error")).toContainText("hooguit"); await shot("vanzelf");
  await root.locator("input[name=max]").fill("45,50"); await root.locator("input[name=zelf]").uncheck(); await root.locator("#profielZelf button").click();
  await expect.poll(() => v.max).toBe(45.5); expect(v.bevestig).toBe(true);
  await root.locator("[data-bijstellen]").click(); const prijs = dlg.locator("[data-prijs]"), schuif = (naam: string) => dlg.locator(`input[name=${naam}]`), tekst = (naam: string) => schuif(naam).locator("xpath=..").locator("b");
  await expect(schuif("uitval")).toHaveValue("2"); await expect(prijs).toContainText("3 servers, 3 steden"); await shot("bijstellen");
  expect(await dlg.evaluate((d) => d.scrollHeight - d.clientHeight)).toBeLessThan(10);
  // Schuiven rekent meteen, maar bewaart niets.
  await schuif("uitval").fill("0"); await expect(tekst("uitval")).toContainText("Eén server"); await expect(prijs).toContainText("1 server, 1 stad"); expect(v.uitval).toBe(2);
  await dlg.locator("summary", { hasText: "Wat dit betekent" }).click(); await expect(dlg).toContainText("Even offline");
  await dlg.locator("[data-standaard]").click(); await expect(schuif("uitval")).toHaveValue("2"); await expect(dlg).toContainText("2 met al je gegevens"); await expect(dlg.locator("[data-standaard]")).toBeHidden();
  await dlg.locator("summary", { hasText: "Wat dit betekent" }).click();
  // Je telefoon in plaats van een derde server: een server minder, met het risico er meteen bij.
  await schuif("beslist").fill("1"); await expect(tekst("beslist")).toContainText("Je telefoon"); await expect(prijs).toContainText("2 servers"); await expect(dlg).toContainText("Koppel daarna je telefoon bij Meebeslissen"); await shot("bijstellen-telefoon");
  // Of je eigen opslag: ook een server minder, en je hoort waar je het aanzet.
  await schuif("beslist").fill("2"); await expect(tekst("beslist")).toContainText("Je eigen opslag"); await expect(prijs).toContainText("2 servers, je opslag beslist mee"); await expect(dlg).toContainText("Zet daarna je opslag aan bij Meebeslissen"); await shot("bijstellen-opslag");
  await schuif("beslist").fill("0"); await expect(prijs).toContainText("3 servers");
  // Slepen, en met de pijltjes.
  await schuif("uitval").scrollIntoViewIfNeeded(); const vlak = (await schuif("uitval").boundingBox())!, y = vlak.y + vlak.height / 2;
  await page.mouse.move(vlak.x + vlak.width / 2, y); await page.mouse.down(); await page.mouse.move(vlak.x + 4, y, { steps: 5 }); await page.mouse.up(); await expect(schuif("uitval")).toHaveValue("0");
  await schuif("uitval").focus(); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await expect(schuif("uitval")).toHaveValue("2");
  await dlg.locator(".seg label", { hasText: "Back-ups" }).click(); await expect(tekst("kopie")).toContainText("Alle back-ups"); await schuif("kopie").fill("0"); await expect(prijs).toContainText("1 back-up"); await shot("bijstellen-backups");
  expect(await dlg.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThan(2); await schuif("kopie").fill("2"); await expect(prijs).toContainText("3 back-ups");
  await dlg.locator(".seg label", { hasText: "Kosten" }).click(); await expect(tekst("max")).toContainText("Hooguit € 45,50"); await schuif("rust").fill("2"); await expect(dlg).toContainText("Met Opslaan bevestig je een andere grens"); await shot("bijstellen-kosten");
  await dlg.locator(".seg label", { hasText: "Servers" }).click(); await schuif("kracht").fill("3"); await expect(prijs).toContainText("Dit past niet"); await schuif("kracht").fill("0"); await expect(prijs).toContainText("per maand");
  await expect(tekst("kleiner")).toContainText("Nooit kleiner dan nu");
  await shot("bijstellen-servers"); await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0);
  await expect(root.locator("[data-anders]")).toHaveText("1 aangepast"); expect([v.rust, v.max]).toEqual([2, 45.5]);
  // Wat hij aanpaste staat bij elkaar, en gaat per stuk of samen terug. Zijn grens blijft van hemzelf.
  const blok = root.locator("summary", { hasText: "Anders dan Goede balans" }); await blok.click(); const rij = root.locator(".pf-anders li"); await expect(rij).toHaveCount(1); await expect(rij).toContainText(`Goede balans: ${TREDEN.find((t) => t.id === "rust")!.opties[1]}`); await expect.poll(hoog).toBeLessThan(1.3); await shot("anders");
  await rij.locator("button").click(); await expect(dlg).toContainText("Terug naar Goede balans?"); await expect(dlg.locator("[data-prijs]")).toContainText("per maand"); await expect(dlg).toContainText("Er verhuist pas iets als je het advies doorvoert."); await shot("terugzetten"); expect(v.rust).toBe(2);
  await dlg.locator("[data-ja]").click(); await expect(dlg).toHaveCount(0); await expect(root.locator("[data-anders]")).toHaveCount(0); await expect(blok).toHaveCount(0); expect([v.rust, v.max, v.profiel]).toEqual([1, 45.5, "gewoon"]);
  // In het venster staat onder elke schuif die anders is wat het profiel zegt.
  await root.locator("[data-bijstellen]").click(); await dlg.locator(".seg label", { hasText: "Back-ups" }).click(); const was = dlg.locator("[data-was=opslag]"); await expect(was).toBeHidden(); await schuif("opslag").fill("0"); await expect(was).toContainText("Goede balans: Na drie maanden"); await shot("schuif-was");
  await was.locator("button").click(); await expect(was).toBeHidden(); await expect(schuif("opslag")).toHaveValue("2"); await expect(schuif("opslag")).toBeFocused();
  await schuif("opslag").fill("0"); await dlg.locator(".seg label", { hasText: "Kosten" }).click(); await schuif("rust").fill("2"); await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0); await expect(root.locator("[data-anders]")).toHaveText("2 aangepast");
  await blok.click(); await root.locator('[data-zetterug=""]').click(); await expect(dlg).toContainText("Dit gaat meteen in: "); await shot("alles-terugzetten"); await dlg.locator("[data-ja]").click(); await expect(dlg).toHaveCount(0); await expect(root.locator("[data-anders]")).toHaveCount(0); expect([v.opslag, v.rust, v.max]).toEqual([2, 1, 45.5]);
  // Vanuit een ander profiel beginnen: de schuiven staan dan zoals dat profiel, en er is nog niets gekozen.
  await root.locator("summary", { hasText: "Kies een profiel" }).click(); await expect(root.locator("summary", { hasText: "Meer profielen" })).toHaveCount(0); await expect(root.locator("[data-profiel]")).toHaveCount(6); await expect(root).not.toContainText("Reserve met je telefoon"); await expect(root).not.toContainText("Veel ruimte");
  await root.locator('[data-profiel="veilig"]').click(); await dlg.locator("[data-schuif]").click();
  await dlg.locator(".seg label", { hasText: "Back-ups" }).click(); await expect(schuif("backup")).toHaveValue("2"); await expect(prijs).toContainText("per maand"); await dlg.locator("[data-dicht]").click(); await expect(dlg).toHaveCount(0); expect(v.profiel).toBe("gewoon");
  await root.locator("summary", { hasText: "Advies" }).click();

  // Wisselen houdt aan wat aangevinkt is. Alles staat eerst aan.
  await root.locator("[data-bijstellen]").click(); await dlg.locator(".seg label", { hasText: "Kosten" }).click(); await schuif("rust").fill("2"); await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0);
  await root.locator("summary", { hasText: "Kies een profiel" }).click(); await root.locator('[data-profiel="veilig"]').click();
  const houd = dlg.locator("[data-houd=rust]"); await expect(houd).toBeChecked(); await expect(dlg).toContainText("Meteen na Kiezen"); await expect(dlg).toContainText("Pas als je op Nu doorvoeren tikt"); await shot("wisselen");
  await dlg.locator("[data-kies]").click(); await expect(dlg).toHaveCount(0); expect([v.profiel, v.rust, v.max]).toEqual(["veilig", 2, 45.5]);
  await root.locator("summary", { hasText: "Kies een profiel" }).click(); await root.locator('[data-profiel="gewoon"]').click(); await dlg.locator("[data-houd=rust]").uncheck(); await dlg.locator("[data-kies]").click(); await expect(dlg).toHaveCount(0);
  expect([v.profiel, v.rust, v.max]).toEqual(["gewoon", 1, 45.5]);

  // Je cloud mag het zelf, maar wacht: dan staat er waarom, en wat het eenmalig kost.
  wacht = "Je hebt je grens per maand nog niet bevestigd. Tot dan beslis jij."; v = { ...v, zelf: true }; await page.reload();
  await expect(root).toContainText("Dit gaat niet vanzelf. Je hebt je grens per maand nog niet bevestigd."); await expect(root.locator('.note a[href="#instellingen/kosten"]')).toBeVisible(); await expect(root).toContainText("Met verkeer, vaste kosten en btw:");
  expect(await hoog()).toBeLessThan(1.3); await shot("grens-wacht");
  await root.locator("[data-doen]").click(); await expect(dlg).toContainText("betaal je even voor allebei: eenmalig ongeveer € 8,50."); await expect(dlg.locator("[data-over]")).toContainText("€ 50,34"); await expect(dlg.locator("[data-over]")).toContainText("Je grens verandert niet."); await expect(dlg.locator("[data-ja]")).toBeEnabled(); await dlg.locator("[data-over]").scrollIntoViewIfNeeded(); await shot("grens-doorvoeren"); await dlg.locator("[data-dicht]").click(); await expect(dlg).toHaveCount(0);
  wacht = null; v = { ...v, zelf: false }; await page.reload();

  await root.locator("[data-doen]").click(); await expect(dlg).toContainText("betaal je even voor allebei"); await expect(dlg.locator("[data-over]")).toHaveCount(0); await shot("doorvoeren");
  await dlg.locator("[data-ja]").click(); await expect(root).toContainText("De nieuwe servers worden gemaakt."); expect(gestuurd).toHaveLength(1); expect(gestuurd[0].wat).toContain("+data/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Wie zijn DNS zelf bijhoudt: precies wat er moet veranderen, en nakijken wanneer je wilt.
  adres = { domein: "voorbeeld.nl", erbij: ["203.0.113.20"], weg: ["203.0.113.10", "2001:db8:1234:5678:9abc:def0:1234:5678"], leesbaar: true, nodig: true, goed: false, klaar: null };
  werk = { fase: "kijk", sinds: 1, begonnen: 1, vanzelf: false, fout: null, wacht: null }; await page.reload();
  await expect(root).toContainText("Pas nu je DNS aan"); await expect(root).toContainText("cloud.voorbeeld.nl"); await expect(root.locator(".pf-dns li")).toHaveCount(3); await expect(root.locator(".pf-dns [data-ip]")).toHaveCount(1); await shot("dns");
  expect(await hoog()).toBeLessThan(1.3); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await root.locator("[data-adres]").click(); await expect(page.locator("body")).toContainText("Je DNS klopt nog niet. Een wijziging kan een paar minuten duren.");
  adres = { ...adres, erbij: [], weg: [], goed: true, klaar: Date.now() + 1.8e6 }; dnsGoed = true; await root.locator("[data-adres]").click(); await expect(root).toContainText("Je oude server gaat pas weg na"); await shot("dns-klopt");
  adres = null; werk = null; los = [{ bedrijf: "UpCloud", naam: "mijn-kopie", url: "https://upcloud.com/" }]; await page.reload(); await expect(root).toContainText("mijn-kopie bij UpCloud wordt niet meer gebruikt");
  if (process.env.SCHERM) { werk = null; await page.setViewportSize({ width: 1100, height: 1100 }); await page.reload(); await expect(root.locator("[data-doen]")).toBeVisible(); await shot("computer"); await root.locator("[data-bijstellen]").click(); await expect(dlg.locator("[data-prijs]")).toContainText("per maand"); await shot("computer-schuiven"); }
  expect(errors).toEqual([]);
});

test("profiel toont de groepen, wat er later bij kwam, en dezelfde schakelaar voor groeien", async ({ page, request }) => {
  await request.post("/__test/reset");
  const gewoon = PROFIELEN.find((p) => p.id === "gewoon")!;
  let groei = "vraag", bij = { wacht: 0, proef: 0, rust: 1, alleen: 30, extra: "" };
  await page.route(/\/api\/cluster\/profiel(\/\w+)?$/, (r) => r.fulfill({ json: {
    enabled: true, voorkeur: { profiel: "gewoon", ...gewoon.v, max: null, zelf: false, eisen: {} }, later: [], treden: TREDEN, max: null, grens: { bedrag: null, bevestigd: false },
    plan: { bedrag: 20, nu: 12, erbij: [], weg: [], servers: [], weer: [], los: [], waarom: [], letOp: [], alles: 20 }, gevolgen: [], vooraf: null, werk: null, terug: false, losgekoppeld: [],
    verdeling: null, ruimte: "vraag", adresVanzelf: true, sleutels: 1, prijzen: { nagekeken: 1 }, eisen: {}, criteria: [], wegingen: [],
    bijwerken: bij, bijwerkenLater: true, onderhoud: { stand: "regel", eigen: false, vanProfiel: "regel" },
    profielen: PROFIELEN.map((p) => ({ ...p, aanrader: !!p.aanrader, bedrag: 20, gehaald: true, kort: [], eisen: {}, bijwerken: PAST_BIJ[p.id], onderhoud: p.id === "veilig" ? "ingrepen" : "regel" })),
  } }));
  await page.route("**/api/cluster/groeien/keuze", (r) => {
    if (r.request().method() === "PUT") groei = r.request().postDataJSON().stand;
    return r.fulfill({ json: { enabled: true, stand: groei, krimpen: "vraag", anderBetaalt: false, grens: { bedrag: 40, bevestigd: true }, hand: false, profiel: false } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/profiel");
  const root = page.locator('.settings-sec[data-sec="profiel"]');
  await root.locator("summary", { hasText: "Wat je profiel invult" }).click();
  await expect(root.locator("summary", { hasText: "Als er iets uitvalt" })).toBeVisible();
  await expect(root.locator("summary", { hasText: "Bijwerken" })).toBeVisible();
  await root.locator("summary", { hasText: "Bijwerken" }).click();
  await expect(root).toContainText("Dit kwam erbij nadat je koos");
  await expect(root).toContainText("Die gaat niet vanzelf aan");
  await root.locator("summary", { hasText: "Kosten en verhuizen" }).click();
  await expect(root.locator("details.fold:not([data-fold])", { hasText: "Kosten en verhuizen" })).toContainText("Verhuizen");
  await root.locator("summary", { hasText: "Grotere server" }).click();
  await expect(root.locator('input[name=groei][value=vraag]')).toBeChecked();
  await root.locator('input[name=groei][value=uit]').check();
  await root.locator(".os-groei button.primary").click();
  await expect.poll(() => groei).toBe("uit");
});
