import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { volgLaden } from "../helpers/kaders.js";
import { onleesbaar } from "../helpers/leesbaar.js";
import { slechtOpDePunten } from "../helpers/opdepunten.js";
import { naar, naarRust, openOp, opPlank, past } from "./toestel.js";
// Een stijl (in de code: skin) verandert de vorm van knoppen, kaarten en balken, bij elk thema. Een paar zitten in de app (web/shared/skins.css), de rest zijn
// losse pakketten (stijlen/). Een nieuwe stijl doet hier vanzelf mee.
const { SKINS } = await import("../../web/shared/stijl.js" as string) as { SKINS: Record<string, object> };
const LOS = fs.readdirSync("stijlen", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name), ALLE = [...Object.keys(SKINS), ...LOS];

let kop: { authorization: string }; const fouten: string[] = [];
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const skin = (page: Page) => page.evaluate(() => document.documentElement.dataset.skin ?? "strak");
const gebruik = async (page: Page, id: string) => { await naar(page, `#meer/stijl-${id}`); await page.locator("[data-gebruik]").click(); await expect(page.locator(".stijl-aan")).toBeVisible(); };
const klapUit = (page: Page, naam: string) => page.locator("details.fold:not([open]) > summary:visible", { hasText: naam }).click();
const vanCloud = async (page: Page) => (await (await page.request.get("/api/me", { headers: kop })).json()).user.thema;

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: "light" });
// Elke stijl geeft hier twee proeven erbij. Als één blok deed één werker ze na elkaar terwijl de andere al klaar was, en paste het bestand niet over twee delen.
test.describe.configure({ mode: "parallel" });
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
});
test.afterEach(() => { expect(fouten).toEqual([]); });

test("een stijl kiezen op de plank in Meer: los van het thema, ook in de Kluis, en in de Android-app", async ({ page }) => {
  await page.addInitScript(() => { const w = window as any; w.gekregen = []; w.EigenPhone = { info: () => "null", thema: (t: string) => w.gekregen.push(t) }; });
  await openOp(page, "meer"); await page.locator("#meerTabs").getByRole("link", { name: "Stijl" }).click(); const plank = page.locator("#meerStijlen .stijl-plank"), mijn = page.locator(".stijl-nu");
  await expect(mijn).toContainText("Strak"); await expect(mijn.locator("img")).toBeVisible(); expect(await skin(page)).toBe("strak");
  // De andere staan per blad van zes; van elke stijl is er een plaatje.
  const gezien: string[] = []; for (;;) { gezien.push(...await plank.locator("img").evaluateAll(async (l) => { for (const i of l as HTMLImageElement[]) { i.loading = "eager"; await i.decode(); } return l.map((i) => i.closest("a")!.hash.slice("#meer/stijl-".length)); })); const verder = page.locator('#meerStijlen [data-blad="1"]:enabled'); if (!await verder.count()) break; await verder.click(); }
  expect(gezien.sort()).toEqual(ALLE.filter((s) => s !== "strak").sort());
  await (await opPlank(page, "glas")).click(); await expect(page.locator("#schermTitel")).toHaveText("Glas"); await page.locator("[data-gebruik]").click(); await expect(page.locator(".stijl-aan")).toBeFocused(); expect(await skin(page)).toBe("glas"); await foto(page, "skin-glas");
  const naarApp = JSON.parse(await page.evaluate(() => (window as any).gekregen.at(-1))); expect(naarApp.skin).toBe("glas"); expect(naarApp.licht["--accent"]).toBe("#0c6b4e");
  // Een ander thema laat de stijl staan, en andersom.
  await naar(page, "#instellingen/thema"); await expect(page.locator(".thema-stijl")).toContainText("Glas"); await page.locator("[data-kies=zee]").click(); await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", skin: "glas" }); expect(await skin(page)).toBe("glas");
  await page.route("**/app.js", (r) => r.abort()); await page.reload(); expect(await skin(page)).toBe("glas"); await page.unroute("**/app.js");
  await page.goto("/kluis/"); expect(await skin(page)).toBe("glas");
  await page.goto("/#instellingen/thema"); await page.locator("[data-standaard]").click(); await expect.poll(() => skin(page)).toBe("strak"); await expect.poll(() => vanCloud(page)).toBeUndefined();
  await page.getByRole("button", { name: "Ongedaan maken" }).click(); await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", skin: "glas" });
});

test("in de Android-app zet de app zelf de stijl op de Kluis en Beheer, en die blijft staan", async ({ page }) => {
  // Zoals ThemaRegel.pagina: deze pagina's zitten in de app en weten niets van wat de webapp op het toestel bewaart.
  await page.context().route("**/kluis/", async (r) => { const antwoord = await r.fetch(); await r.fulfill({ response: antwoord, body: (await antwoord.text()).replace("<html", '<html data-skin="glas"') }); });
  await page.goto("/kluis/"); expect(await skin(page)).toBe("glas"); await page.emulateMedia({ colorScheme: "dark" }); await page.waitForTimeout(100); expect(await skin(page)).toBe("glas");
});

test("snel achter elkaar kiezen: je nieuwste keuze springt niet terug als het antwoord op de vorige later komt", async ({ page }) => {
  await openOp(page, "instellingen/thema"); await page.context().route("**/api/settings/thema", async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.continue(); });
  await page.evaluate(() => { const w = window as any; w.gezien = []; new MutationObserver(() => w.gezien.push(document.documentElement.dataset.skin ?? "strak")).observe(document.documentElement, { attributeFilter: ["data-skin"] }); });
  await page.locator("[data-kies=zee]").click(); await naar(page, "#meer/stijl-strip"); await page.locator("[data-gebruik]").click(); await naar(page, "#meer/stijl-glas"); await page.locator("[data-gebruik]").click();
  await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", skin: "glas" }); await expect(page.locator("#melding")).toContainText("Glas staat aan");
  expect([...new Set(await page.evaluate(() => (window as any).gezien))]).toEqual(["strip", "glas"]);
});

test("het thema en de stijl zijn elk apart vast te zetten", async ({ page, request }) => {
  const zet = async (id: string, stand: string, waarde?: string) => expect((await request.put("/api/beleid", { headers: kop, data: { id, stand, waarde } })).ok()).toBe(true);
  await zet("skin", "verplicht", "strip"); await openOp(page, "instellingen/thema"); expect(await skin(page)).toBe("strip");
  const vast = page.locator(".note:visible", { hasText: "De eigenaar van de cloud heeft de stijl voor je gekozen." }); await expect(vast).toBeVisible(); await naar(page, "#meer/stijl-glas"); await expect(vast).toBeVisible(); await expect(page.locator("[data-gebruik]")).toHaveCount(0);
  await naar(page, "#instellingen/thema"); await page.locator("[data-kies=bos]").click(); await expect.poll(() => vanCloud(page)).toEqual({ thema: "bos", skin: "strip", skinVast: "cloud" });
  await zet("skin", "vrij"); await zet("thema", "verplicht", "zand"); await page.reload(); await expect(page.locator("[data-kies]")).toHaveCount(0); await expect(page.locator("details.fold", { hasText: "Zelf aanpassen" })).toHaveCount(0);
  await gebruik(page, "vlak"); await expect.poll(() => vanCloud(page)).toEqual({ thema: "zand", vast: "cloud", skin: "vlak" });
  await naar(page, "#instellingen/thema"); await page.locator("[data-standaard]").click(); await expect.poll(() => skin(page)).toBe("strak"); // alleen wat je zelf mag kiezen
});

test("alles blijft leesbaar, in elke stijl met elk thema, licht en donker", async ({ page }) => {
  await openOp(page, "instellingen/thema");
  const slecht = await page.evaluate(async () => {
    const { contrast, maakStijl, SKINS, THEMAS } = await import("/shared/stijl.js" as string), plek = document.body.appendChild(document.createElement("i")), kopje = document.querySelector(".bovenbalk")!.appendChild(document.createElement("i")), uit: string[] = [];
    type Kleur = [number, number, number, number];
    const lees = (tekst: string): Kleur[] => [...tekst.matchAll(/color\(srgb ([^)]+)\)|rgba?\(([^)]+)\)/g)].map((m) => { const [r, g, b, a = 1] = (m[1] ?? m[2]).split(/[\s,/]+/).filter(Boolean).map(Number), x = m[1] ? 255 : 1; return [r * x, g * x, b * x, a]; });
    /** De kleuren die een vlak kan hebben: bij een verloop zijn dat er meer. */
    const vlak = (el: HTMLElement, w: string) => { el.style.background = w; const s = getComputedStyle(el); return [...lees(s.backgroundColor), ...lees(s.backgroundImage)].filter((k) => k[3] > 0); };
    const over = (boven: Kleur[], onder: Kleur[]) => (boven.length ? boven.flatMap((b) => onder.map((o): Kleur => [0, 1, 2].map((i) => b[i] * b[3] + o[i] * (1 - b[3])).concat(1) as Kleur)) : onder);
    const hex = (k: Kleur) => `#${k.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
    const { stijlen } = await (await fetch("/api/stijlen")).json(), los = (skin: string) => stijlen.find((s: { id: string }) => s.id === skin);
    const er = async (blad?: string) => { while (blad && ![...document.styleSheets].some((s) => s.href?.endsWith(blad))) await new Promise((r) => setTimeout(r, 20)); };
    for (const skin of [...Object.keys(SKINS).filter((s) => s !== "strak"), ...stijlen.map((s: { id: string }) => s.id)]) for (const thema of Object.keys(THEMAS)) for (const licht of ["licht", "donker"]) {
      const s = maakStijl({ skin, thema, pakket: los(skin) }); (window as any).eigenBegin({ thema: licht }, s); await er(s.blad);
      const bg = vlak(plek, "var(--vol-bg)"), behang = over(vlak(plek, "var(--behang)").filter((k) => skin !== "strip" || k[3] === 1), bg), blad = over(vlak(plek, "var(--blad)"), behang);
      const meet = (el: HTMLElement, vlakken: Record<string, Kleur[]>, teksten: string[]) => { for (const t of teksten) { el.style.color = `var(${t})`; const inkt = lees(getComputedStyle(el).color); for (const [naam, lijst] of Object.entries(vlakken)) for (const v of lijst) { const c = contrast(hex(over(inkt, [v])[0]), hex(v)); if (c < 4.5) uit.push(`${skin} ${thema} ${licht}: ${t} op ${naam} ${c.toFixed(2)}`); } } };
      const op = (w: string) => over(vlak(plek, w), blad);
      meet(plek, { blad, kaart: op("var(--kaart)"), veld: op("var(--veld)"), panel: op("var(--panel)"), sunk: op("var(--sunk)") }, ["--text", "--muted", "--accent"]);
      meet(kopje, { kop: over(vlak(kopje, "var(--kop-vlak)"), behang) }, ["--text", "--muted"]);
    }
    plek.remove(); kopje.remove(); return uit;
  });
  expect(slecht).toEqual([]);
});

/** De melding onderin ligt over het scherm heen: een dicht vlak met tekst die je ziet, bij elke stijl en elk thema. */
const meldingLeesbaar = (page: Page, sel: string) => page.evaluate(async (sel) => {
  const { contrast, maakStijl, SKINS, THEMAS } = await import("/shared/stijl.js" as string), el = document.querySelector<HTMLElement>(sel)!, uit: string[] = [];
  const lees = (tekst: string) => { const [r, g, b, a = 1] = tekst.match(/[\d.]+/g)!.map(Number); return { hex: `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`, dicht: a }; };
  const { stijlen } = await (await fetch("/api/stijlen")).json(), er = async (blad?: string) => { while (blad && ![...document.styleSheets].some((s) => s.href?.endsWith(blad))) await new Promise((r) => setTimeout(r, 20)); };
  for (const skin of [...Object.keys(SKINS), ...stijlen.map((s: { id: string }) => s.id)]) for (const thema of Object.keys(THEMAS)) for (const [licht, weergave] of Object.entries({ licht: { thema: "licht" }, donker: { thema: "donker" }, zwart: { thema: "donker", zwart: true } })) {
    const s = maakStijl({ skin, thema, pakket: stijlen.find((p: { id: string }) => p.id === skin) }) ?? {}; (window as any).eigenBegin(weergave, s); await er(s.blad); const vlak = lees(getComputedStyle(el).backgroundColor);
    for (const t of [el, ...el.querySelectorAll("*")]) { const inkt = lees(getComputedStyle(t).color), c = contrast(inkt.hex, vlak.hex); if (vlak.dicht < 1 || inkt.dicht < 1 || c < 4.5) uit.push(`${skin} ${thema} ${licht}: ${t.tagName} ${c.toFixed(2)}, vlak ${vlak.dicht}, tekst ${inkt.dicht}`); }
  }
  (window as any).eigenBegin(); return uit;
}, sel);
test("de korte melding onderin is te lezen, in elke stijl met elk thema, ook in de Kluis", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await openOp(page, "instellingen/profiel"); // zonder overgangen: de kleur van een knop is er meteen
  await page.evaluate(async () => { const { melding } = await import("/features/melding.js" as string); melding("Profiel gekozen. Je servers veranderen pas als je het advies doorvoert.", async () => {}, 60_000); });
  await expect(page.locator("#melding button")).toBeVisible(); expect(await meldingLeesbaar(page, "#melding")).toEqual([]);
  await page.goto("/kluis/"); await page.evaluate(() => { const p = document.createElement("p"); p.className = "ww-zeg"; p.textContent = "Gekopieerd"; document.body.append(p); });
  expect(await meldingLeesbaar(page, ".ww-zeg")).toEqual([]);
});

for (const naam of ALLE.filter((s) => s !== "strak")) test(`niets valt buiten zijn kader: ${naam}`, async ({ page, request }) => {
  await page.addInitScript(volgLaden); const lang = "Burgemeester van der Heijden-Oosterhuis en kinderen", morgen = new Date().setHours(34, 0, 0, 0);
  for (const [pad, data] of [["events", { title: lang, start: morgen, end: morgen + 36e5 }], ["taken", { titel: lang }], ["bestanden/map", { naam: lang }], ["contacts", { name: lang, email: "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test" }]] as const) expect((await request.post(`/api/${pad}`, { headers: kop, data })).ok(), pad).toBe(true);
  await request.put("/api/settings/thema", { headers: kop, data: { skin: naam, thema: "contrast" } });
  await openOp(page, "vandaag"); expect(await skin(page)).toBe(naam);
  for (const scherm of ["vandaag", "mail", "agenda", "taken", "bestanden", "contacten", "meer", "instellingen", "instellingen/thema", "instellingen/ondertekening", "instellingen/meldingen"]) { await naarRust(page, `#${scherm}`); await past(page, `${naam}: ${scherm}`); await foto(page, `kader-${naam}-${scherm.replace("/", "-")}`); }
  await naar(page, "#agenda"); if (await page.locator("#balkNieuw").isVisible()) { await page.locator("#balkNieuw").click(); await past(page, `${naam}: nieuw`); await page.locator("[data-nieuw=agenda]").click(); } else if (await page.locator("#doeBalk").isVisible()) { await page.locator("#doeBalk").click(); await past(page, `${naam}: zoek of doe iets`); await page.locator("#doeDlg [data-i]", { hasText: "Afspraak" }).click(); } else await page.locator("#newEvent").click();
  await expect(page.locator("#eventDlg")).toBeVisible(); await past(page, `${naam}: afspraak`); await foto(page, `kader-${naam}-afspraak`);
});

for (const naam of LOS) test(`een losse stijl op echte schermen: ${naam}, met zijn eigen kleuren en met een thema`, async ({ page, request }) => {
  await page.addInitScript(volgLaden); const om = (uur: number) => new Date().setHours(uur, 0, 0, 0);
  for (const [pad, data] of [["events", { title: "Overleg", start: om(9), end: om(10) }], ["events", { title: "Avondeten", start: om(23), end: om(23) + 18e5 }], ["taken", { titel: "Offerte nakijken", datum: new Date().toISOString().slice(0, 10) }]] as const) expect((await request.post(`/api/${pad}`, { headers: kop, data })).ok(), pad).toBe(true);
  // Staat er een foto achter, dan zegt de opmaak niet hoe goed iets te lezen is: dan meten we op het beeld zelf. Dat duurt langer.
  const opFoto = /"achter": "foto/.test(fs.readFileSync(`stijlen/${naam}/stijl.json`, "utf8")), slecht: string[] = []; if (opFoto) { test.setTimeout(150_000); await page.emulateMedia({ reducedMotion: "reduce" }); } await openOp(page, "vandaag");
  for (const thema of ["standaard", "contrast"]) for (const [licht, w] of Object.entries({ licht: { thema: "licht" }, donker: { thema: "donker" }, zwart: { thema: "donker", zwart: true } })) {
    await request.put("/api/settings/thema", { headers: kop, data: { skin: naam, thema } }); await page.evaluate((w) => localStorage.setItem("eigen-weergave", w), JSON.stringify(w));
    await page.goto("/#vandaag"); await page.reload(); await expect(page.locator("#dagHeld svg:visible, .opbouw svg:visible").first()).toBeVisible();
    for (const scherm of ["vandaag", "mail", "agenda", "meer", "instellingen", "instellingen/thema"]) { await naarRust(page, `#${scherm}`); slecht.push(...(opFoto ? await slechtOpDePunten(page, "body", 2) : await onleesbaar(page)).map((t) => `${thema} ${licht} ${scherm}: ${t}`)); }
  }
  expect(slecht).toEqual([]);
});
