import { test, expect, type Page } from "@playwright/test";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const LEEG = { nodig: true, waarom: null as string | null, hoogstens: 3, eis: { procent: 90, uren: 24 }, telefoons: [] as object[] };
const TEL = { id: "tel-1", naam: "Google Pixel 9", sinds: 1, stemt: true, er: true, procent: 97, dagen: 6, uren: 130, laatst: Date.UTC(2026, 11, 28, 20) };
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const hoogte = (page: Page) => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);
/** Een uitklapblok openen. Het vorige klapt vanzelf dicht, maar pas even later (de browser meldt het achteraf): meet dus niet voordat er nog één open staat. */
const klap = async (page: Page, kop: string) => { await page.locator("#tab-instellingen summary", { hasText: kop }).click(); await expect(page.locator("#tab-instellingen details[open]")).toHaveCount(1); await expect(page.locator("#tab-instellingen details[open] > summary")).toContainText(kop); };
/** De app zoals de webpagina hem ziet (MainActivity.java): `vrij` = Android zet hem niet stil. */
async function telefoon(page: Page, over: { kan?: boolean; vrij?: boolean } = {}) {
  await page.addInitScript((o) => {
    const w = window as any; w.scheids = { aan: false, id: null, vrij: false, stand: null, gevraagd: 0, ...o };
    const roep = () => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag: "scheids" } }));
    w.EigenPhone = { info: () => JSON.stringify({ device: "Google Pixel 9", backup: {} }), set() {}, scheids: () => JSON.stringify(w.scheids),
      scheidsAan: (json: string) => { if (o.kan === false) return false; w.gekregen = JSON.parse(json); w.scheids.aan = true; w.scheids.id = w.gekregen.id; roep(); return true; },
      scheidsUit: () => { w.scheids.aan = false; w.scheids.id = null; roep(); }, scheidsVrij: () => { w.scheids.gevraagd++; setTimeout(() => { w.scheids.vrij = true; roep(); }, 300); } };
  }, over);
}
async function open(page: Page, waar = "meebeslissen") {
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/");
  await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto(`/#instellingen/${waar}`); return page.locator(`.settings-sec[data-sec="${waar}"]`);
}
/** De cloud nagebootst: koppelen en weghalen veranderen de lijst. */
async function cloud(page: Page, begin: typeof LEEG) {
  const c = { stand: structuredClone(begin), gestuurd: [] as string[] };
  await page.route(/\/api\/cluster\/telefoon(\/[\w-]+)?$/, (r) => {
    const m = r.request().method(); if (m !== "GET") c.gestuurd.push(`${m} ${JSON.stringify(r.request().postDataJSON() ?? r.request().url().split("/").pop())}`);
    if (m === "POST") { c.stand.telefoons = [{ ...TEL, stemt: false, er: true, procent: null, dagen: 0, uren: 0 }]; return r.fulfill({ json: { id: "tel-1", sleutel: "s".repeat(43), host: "wolk.voorbeeld", servers: [{ id: "n1", adres: "https://192.0.2.1" }] } }); }
    if (m === "DELETE") c.stand.telefoons = [];
    return r.fulfill({ json: c.stand });
  });
  return c;
}

test("in de app: koppelen met één tik, daarna de vraag van Android, en weer weghalen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => { expect(d.message()).toContain("Daarna beslist er niemand meer mee"); void d.accept(); });
  await request.post("/__test/reset"); await telefoon(page); const c = await cloud(page, LEEG), root = await open(page);
  await expect(root).toContainText("Nu beslist niemand mee"); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "meebeslissen-leeg");
  await root.getByRole("button", { name: "Deze telefoon laten meebeslissen" }).click();
  await expect(root.locator("li", { hasText: "Google Pixel 9" })).toContainText("Deze telefoon."); await expect(root).toContainText("Je cloud meet nog hoe vaak hij bereikbaar is"); await expect(root.locator("[data-koppel]")).toHaveCount(0);
  expect(c.gestuurd).toEqual(['POST {"naam":"Google Pixel 9"}']); expect(await page.evaluate(() => [(window as any).gekregen.id, (window as any).scheids.gevraagd])).toEqual(["tel-1", 1]);
  await expect(root.locator("[data-vrij]")).toHaveCount(0); // de eigenaar zei ja tegen Android
  // Even later doet hij mee: het scherm hoort dat vanzelf.
  c.stand.telefoons = [TEL]; await expect(root).toContainText("Google Pixel 9 beslist nu mee", { timeout: 20_000 }); await expect(root).toContainText("97% van de tijd bereikbaar, 6 dagen gemeten"); await shot(page, "meebeslissen-aan");
  await klap(page, "Wat is het risico?"); await expect(root).toContainText("Je raakt niets kwijt"); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "meebeslissen-risico");
  await klap(page, "Wat kost het je telefoon?"); await expect(root).toContainText("een paar MB per dag"); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "meebeslissen-kost");
  await klap(page, "Telefoons"); await root.locator("[data-weg]").click();
  await expect(root).toContainText("Nu beslist niemand mee"); expect(await page.evaluate(() => (window as any).scheids.aan)).toBe(false); expect(c.gestuurd.at(-1)).toBe('DELETE "tel-1"');
  expect(errors).toEqual([]);
});

test("nee tegen Android: het scherm zegt wat er dan misgaat; en kan de app zijn sleutel niet bewaren, dan blijft er niets half staan", async ({ page, request }) => {
  await request.post("/__test/reset"); await telefoon(page, { kan: false }); const c = await cloud(page, LEEG), root = await open(page);
  await root.locator("[data-koppel]").click(); await expect(page.locator("body")).toContainText("kon zijn sleutel niet bewaren"); await expect.poll(() => c.gestuurd.length).toBe(2); expect(c.gestuurd[1]).toBe('DELETE "tel-1"');
  await page.evaluate(() => { const w = window as any; w.scheids = { aan: true, id: "tel-1", vrij: false, gevraagd: 0 }; }); c.stand.telefoons = [{ ...TEL, stemt: false, er: false, procent: 41, dagen: 1, uren: 20 }];
  await expect(root).toContainText("Android zet de app stil", { timeout: 20_000 }); await expect(root).toContainText("41% van de tijd bereikbaar, 20 uur gemeten"); await expect(root).toContainText("Niet bereikbaar"); await shot(page, "meebeslissen-stil");
  await root.locator("[data-vrij]").click(); await expect(root.locator("[data-vrij]")).toHaveCount(0);
});

test("buiten de app, met een scheidsrechter: je ziet wat het zou schelen en waar je het regelt", async ({ page, request }) => {
  await request.post("/__test/reset"); await cloud(page, { ...LEEG, nodig: false, waarom: "scheidsrechter" }); const root = await open(page);
  await expect(root).toContainText("Een scheidsrechter beslist mee"); await expect(root).toContainText("Koppelen doe je op de telefoon zelf"); await expect(root.locator("[data-koppel]")).toHaveCount(0); await shot(page, "meebeslissen-web");
  await expect(root.getByRole("link", { name: "Naar Profiel" })).toHaveAttribute("href", "#instellingen/profiel");
});

/** Opslag zoals de cloud hem opgeeft: een op een derde plek, een bij de reserve, en een waarvan de aanbieder niets belooft. */
const O = { id: "ovh-gra", naam: "Gravelines · OVHcloud", stemt: false, er: false, getest: false, niet: null as string | null, bijHoofd: false };
const OPSLAG = { aan: false, lijst: [O, { ...O, id: "upcloud-europe-2", naam: "Frankfurt · UpCloud", niet: "reserve" }, { ...O, id: "hetzner-fsn1", naam: "Falkenstein · Hetzner", niet: "belofte" }] };

test("je eigen opslag: eerst testen en dan aanzetten, zien welke meebeslist en waarom een ander niet, en weer uitzetten", async ({ page, request }) => {
  const errors: string[] = [], vragen: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => { vragen.push(d.message()); void d.accept(); });
  await request.post("/__test/reset"); const c = await cloud(page, { ...LEEG, opslag: structuredClone(OPSLAG) } as never), stand = c.stand as never as { opslag: typeof OPSLAG }; let keur = false; const gestuurd: boolean[] = [];
  await page.route("**/api/cluster/opslagstem", (r) => {
    const { aan } = r.request().postDataJSON(); gestuurd.push(aan);
    if (aan && !keur) { stand.opslag.lijst[0].niet = "dubbel"; return r.fulfill({ status: 409, json: { error: "Je opslag kwam niet goed door de test. Bij elke opslag staat waarom." } }); }
    stand.opslag.aan = aan; stand.opslag.lijst[0] = { ...O, getest: true, er: aan, stemt: false }; return r.fulfill({ json: c.stand });
  });
  const root = await open(page), rij = (naam: string) => root.locator("li", { hasText: naam }); await expect(root).toContainText("Nu beslist niemand mee"); await expect(rij("Gravelines")).toContainText("Nog niet getest"); await expect(rij("Frankfurt")).toContainText("Staat bij je reserve"); await expect(rij("Falkenstein")).toContainText("Kan niet");
  await expect(rij("Gravelines").getByRole("link")).toHaveAttribute("href", /ovh-gra/); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "opslag-uit");
  // Komt hij niet door de test, dan blijft het uit en zegt het scherm waarom.
  await root.getByRole("button", { name: "Testen en aanzetten" }).click(); await expect(page.locator("body")).toContainText("kwam niet goed door de test"); await expect(rij("Gravelines")).toContainText("twee hoofdservers tegelijk"); await expect(root.locator('[data-opslag="uit"]')).toHaveCount(0);
  keur = true; await root.getByRole("button", { name: "Testen en aanzetten" }).click(); await expect(rij("Gravelines")).toContainText("Staat klaar"); expect(gestuurd).toEqual([true, true]);
  // Even later telt hij mee: het scherm hoort dat vanzelf.
  stand.opslag.lijst[0].stemt = true; await expect(root).toContainText("Je opslag beslist nu mee", { timeout: 20_000 }); await expect(rij("Gravelines")).toContainText("Beslist mee"); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "opslag-aan");
  await klap(page, "Wat is het risico?"); await expect(root).toContainText("Je opslag geeft geen antwoord terwijl je hoofdserver uitvalt"); expect(await hoogte(page)).toBeLessThan(1.3); await shot(page, "opslag-risico");
  await klap(page, "Je opslag"); await root.getByRole("button", { name: "Uitzetten" }).click(); await expect(root).toContainText("Nu beslist niemand mee"); expect(vragen.join()).toContain("Daarna beslist er niemand meer mee"); expect(gestuurd.at(-1)).toBe(false); expect(errors).toEqual([]);
});

test("met een scheidsrechter en opslag die klaarstaat: je hoort dat die hem kan vervangen", async ({ page, request }) => {
  await request.post("/__test/reset"); await cloud(page, { ...LEEG, nodig: false, waarom: "scheidsrechter", opslag: { aan: true, lijst: [{ ...O, er: true, getest: true }] } } as never); const root = await open(page);
  await expect(root).toContainText("Je opslag staat klaar om die te vervangen"); await expect(root.getByRole("link", { name: "Naar Profiel" })).toBeVisible(); await shot(page, "opslag-scheids");
});
