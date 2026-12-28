import { test, expect, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { naar, openOp, past } from "./toestel.js";
// Een skin verandert de vorm van knoppen, kaarten en balken (web/shared/skins.css), bij elk thema. Een nieuwe skin doet vanzelf mee.
const { SKINS } = await import("../../web/shared/stijl.js" as string) as { SKINS: Record<string, object> };

let kop: { authorization: string }; const fouten: string[] = [];
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const skin = (page: Page) => page.evaluate(() => document.documentElement.dataset.skin ?? "strak");
const klapUit = (page: Page, naam: string) => page.locator("details.fold:not([open]) > summary:visible", { hasText: naam }).click();
const vanCloud = async (page: Page) => (await (await page.request.get("/api/me", { headers: kop })).json()).user.thema;

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: "light" });
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
});
test.afterEach(() => { expect(fouten).toEqual([]); });

test("een skin kiezen: los van het thema, ook in de Kluis, en in de Android-app", async ({ page }) => {
  await page.addInitScript(() => { const w = window as any; w.gekregen = []; w.EigenPhone = { info: () => "null", thema: (t: string) => w.gekregen.push(t) }; });
  await openOp(page, "instellingen/thema"); await klapUit(page, "Skin"); await expect(page.locator("[data-skinkeuze]")).toHaveCount(Object.keys(SKINS).length); await expect(page.locator("[data-skinkeuze=strak]")).toHaveAttribute("aria-pressed", "true"); expect(await skin(page)).toBe("strak");
  await page.locator("[data-skinkeuze=glas]").click(); await expect(page.locator("[data-skinkeuze=glas]")).toHaveAttribute("aria-pressed", "true"); expect(await skin(page)).toBe("glas"); await foto(page, "skin-glas");
  const naarApp = JSON.parse(await page.evaluate(() => (window as any).gekregen.at(-1))); expect(naarApp.skin).toBe("glas"); expect(naarApp.licht["--accent"]).toBe("#0c6b4e");
  // Een ander thema laat de skin staan, en andersom.
  await klapUit(page, "Thema"); await page.locator("[data-kies=zee]").click(); await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", skin: "glas" }); expect(await skin(page)).toBe("glas");
  await page.context().route("**/app.js", (r) => r.abort()); await page.reload(); expect(await skin(page)).toBe("glas"); await page.context().unroute("**/app.js");
  await page.goto("/kluis/"); expect(await skin(page)).toBe("glas");
  await page.goto("/#instellingen/thema"); await page.locator("[data-standaard]").click(); await expect.poll(() => skin(page)).toBe("strak"); await expect.poll(() => vanCloud(page)).toBeUndefined();
  await page.getByRole("button", { name: "Ongedaan maken" }).click(); await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", skin: "glas" });
});

test("in de Android-app zet de app zelf de skin op de Kluis en Beheer, en die blijft staan", async ({ page }) => {
  // Zoals ThemaRegel.pagina: deze pagina's zitten in de app en weten niets van wat de webapp op het toestel bewaart.
  await page.context().route("**/kluis/", async (r) => { const antwoord = await r.fetch(); await r.fulfill({ response: antwoord, body: (await antwoord.text()).replace("<html", '<html data-skin="glas"') }); });
  await page.goto("/kluis/"); expect(await skin(page)).toBe("glas"); await page.emulateMedia({ colorScheme: "dark" }); await page.waitForTimeout(100); expect(await skin(page)).toBe("glas");
});

test("snel achter elkaar kiezen: je nieuwste keuze springt niet terug als het antwoord op de vorige later komt", async ({ page }) => {
  await openOp(page, "instellingen/thema"); await page.context().route("**/api/settings/thema", async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.continue(); });
  await page.evaluate(() => { const w = window as any; w.gezien = []; new MutationObserver(() => w.gezien.push(document.documentElement.dataset.skin ?? "strak")).observe(document.documentElement, { attributeFilter: ["data-skin"] }); });
  await page.locator("[data-kies=zee]").click(); await klapUit(page, "Skin"); await page.locator("[data-skinkeuze=strip]").click(); await page.locator("[data-skinkeuze=glas]").click();
  await expect.poll(() => vanCloud(page)).toEqual({ thema: "zee", skin: "glas" }); await expect(page.locator(".form-msg:visible", { hasText: "Opgeslagen." })).toBeVisible();
  expect([...new Set(await page.evaluate(() => (window as any).gezien))]).toEqual(["strip", "glas"]);
});

test("het thema en de skin zijn elk apart vast te zetten", async ({ page, request }) => {
  const zet = async (id: string, stand: string, waarde?: string) => expect((await request.put("/api/beleid", { headers: kop, data: { id, stand, waarde } })).ok()).toBe(true);
  await zet("skin", "verplicht", "strip"); await openOp(page, "instellingen/thema"); expect(await skin(page)).toBe("strip");
  await klapUit(page, "Skin"); await expect(page.locator(".note:visible")).toHaveText("De eigenaar van de cloud heeft de skin voor je gekozen."); await expect(page.locator("[data-skinkeuze]")).toHaveCount(0);
  await klapUit(page, "Thema"); await page.locator("[data-kies=bos]").click(); await expect.poll(() => vanCloud(page)).toEqual({ thema: "bos", skin: "strip", skinVast: "cloud" });
  await zet("skin", "vrij"); await zet("thema", "verplicht", "zand"); await page.reload(); await expect(page.locator("[data-kies]")).toHaveCount(0); await expect(page.locator("details.fold", { hasText: "Zelf aanpassen" })).toHaveCount(0);
  await klapUit(page, "Skin"); await page.locator("[data-skinkeuze=vlak]").click(); await expect.poll(() => vanCloud(page)).toEqual({ thema: "zand", vast: "cloud", skin: "vlak" });
  await page.locator("[data-standaard]").click(); await expect.poll(() => skin(page)).toBe("strak"); // alleen wat je zelf mag kiezen
});

test("alles blijft leesbaar, in elke skin met elk thema, licht en donker", async ({ page }) => {
  await openOp(page, "instellingen/thema");
  const slecht = await page.evaluate(async () => {
    const { contrast, maakStijl, SKINS, THEMAS } = await import("/shared/stijl.js" as string), plek = document.body.appendChild(document.createElement("i")), kopje = document.querySelector(".bovenbalk")!.appendChild(document.createElement("i")), uit: string[] = [];
    type Kleur = [number, number, number, number];
    const lees = (tekst: string): Kleur[] => [...tekst.matchAll(/color\(srgb ([^)]+)\)|rgba?\(([^)]+)\)/g)].map((m) => { const [r, g, b, a = 1] = (m[1] ?? m[2]).split(/[\s,/]+/).filter(Boolean).map(Number), x = m[1] ? 255 : 1; return [r * x, g * x, b * x, a]; });
    /** De kleuren die een vlak kan hebben: bij een verloop zijn dat er meer. */
    const vlak = (el: HTMLElement, w: string) => { el.style.background = w; const s = getComputedStyle(el); return [...lees(s.backgroundColor), ...lees(s.backgroundImage)].filter((k) => k[3] > 0); };
    const over = (boven: Kleur[], onder: Kleur[]) => (boven.length ? boven.flatMap((b) => onder.map((o): Kleur => [0, 1, 2].map((i) => b[i] * b[3] + o[i] * (1 - b[3])).concat(1) as Kleur)) : onder);
    const hex = (k: Kleur) => `#${k.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
    for (const skin of Object.keys(SKINS).filter((s) => s !== "strak")) for (const thema of Object.keys(THEMAS)) for (const licht of ["licht", "donker"]) {
      (window as any).eigenBegin({ thema: licht }, maakStijl({ skin, thema }));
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

/** De melding onderin ligt over het scherm heen: een dicht vlak met tekst die je ziet, bij elke skin en elk thema. */
const meldingLeesbaar = (page: Page, sel: string) => page.evaluate(async (sel) => {
  const { contrast, maakStijl, SKINS, THEMAS } = await import("/shared/stijl.js" as string), el = document.querySelector<HTMLElement>(sel)!, uit: string[] = [];
  const lees = (tekst: string) => { const [r, g, b, a = 1] = tekst.match(/[\d.]+/g)!.map(Number); return { hex: `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`, dicht: a }; };
  for (const skin of Object.keys(SKINS)) for (const thema of Object.keys(THEMAS)) for (const [licht, weergave] of Object.entries({ licht: { thema: "licht" }, donker: { thema: "donker" }, zwart: { thema: "donker", zwart: true } })) {
    (window as any).eigenBegin(weergave, maakStijl({ skin, thema }) ?? {}); const vlak = lees(getComputedStyle(el).backgroundColor);
    for (const t of [el, ...el.querySelectorAll("*")]) { const inkt = lees(getComputedStyle(t).color), c = contrast(inkt.hex, vlak.hex); if (vlak.dicht < 1 || inkt.dicht < 1 || c < 4.5) uit.push(`${skin} ${thema} ${licht}: ${t.tagName} ${c.toFixed(2)}, vlak ${vlak.dicht}, tekst ${inkt.dicht}`); }
  }
  (window as any).eigenBegin(); return uit;
}, sel);
test("de korte melding onderin is te lezen, in elke skin met elk thema, ook in de Kluis", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await openOp(page, "instellingen/profiel"); // zonder overgangen: de kleur van een knop is er meteen
  await page.evaluate(async () => { const { melding } = await import("/features/melding.js" as string); melding("Profiel gekozen. Je servers veranderen pas als je het advies doorvoert.", async () => {}, 60_000); });
  await expect(page.locator("#melding button")).toBeVisible(); expect(await meldingLeesbaar(page, "#melding")).toEqual([]);
  await page.goto("/kluis/"); await page.evaluate(() => { const p = document.createElement("p"); p.className = "ww-zeg"; p.textContent = "Gekopieerd"; document.body.append(p); });
  expect(await meldingLeesbaar(page, ".ww-zeg")).toEqual([]);
});

for (const naam of Object.keys(SKINS).filter((s) => s !== "strak")) test(`niets valt buiten zijn kader: ${naam}`, async ({ page, request }) => {
  await page.addInitScript(volgLaden); const lang = "Burgemeester van der Heijden-Oosterhuis en kinderen", morgen = new Date().setHours(34, 0, 0, 0);
  for (const [pad, data] of [["events", { title: lang, start: morgen, end: morgen + 36e5 }], ["taken", { titel: lang }], ["bestanden/map", { naam: lang }], ["contacts", { name: lang, email: "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test" }]] as const) expect((await request.post(`/api/${pad}`, { headers: kop, data })).ok(), pad).toBe(true);
  await request.put("/api/settings/thema", { headers: kop, data: { skin: naam, thema: "contrast" } });
  await openOp(page, "vandaag"); expect(await skin(page)).toBe(naam);
  for (const scherm of ["vandaag", "mail", "agenda", "taken", "bestanden", "contacten", "meer", "instellingen", "instellingen/thema", "instellingen/ondertekening", "instellingen/meldingen"]) { await naar(page, `#${scherm}`); await page.waitForTimeout(250); await past(page, `${naam}: ${scherm}`); await foto(page, `kader-${naam}-${scherm.replace("/", "-")}`); }
  await naar(page, "#agenda"); await page.locator("#newEvent").click(); await expect(page.locator("#eventDlg")).toBeVisible(); await past(page, `${naam}: afspraak`); await foto(page, `kader-${naam}-afspraak`);
});
