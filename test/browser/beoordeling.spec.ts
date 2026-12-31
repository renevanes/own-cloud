import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

/** De proefserver heeft geen cluster: hij geeft wel de echte criteria, cijfers en feiten. Wat bij een cluster hoort komt erbij. */
async function begin(page: any, request: any, w: { beheerd?: boolean; voorkeur?: any } = {}) {
  const errors: string[] = [], st = { voorkeur: w.voorkeur ?? null, keuze: { slechter: 1, oud: 100 }, zelf: {} as Record<string, string>, gestuurd: [] as any[] }; page.on("pageerror", (e: Error) => errors.push(e.message));
  await request.post("/__test/reset");
  await page.route("**/api/cluster/status", (r: any) => r.fulfill({ json: { enabled: true, nodes: [{ id: "a", provider: "upcloud", country: "NL", status: "ready" }], stores: [{ name: "upcloud-europe-1", purpose: "replica" }, { name: "scaleway-nl-ams", purpose: "backup" }], dns: ["desec"] } }));
  await page.route(/\/api\/cluster\/(toets|profiel)(\/[\w-]+)*$/, async (r: any) => {
    const url = r.request().url(), body = r.request().method() === "GET" ? null : r.request().postDataJSON();
    if (url.endsWith("profiel/voorbeeld")) return r.fulfill({ json: { plan: { bedrag: 24.5, nu: 21 }, kort: [], gevolgen: [] } });
    if (url.endsWith("toets/voorbeeld")) return r.continue();
    if (url.endsWith("oordeel")) { const id = url.split("/").at(-2)!; if (body.cijfer) st.zelf[id] = body.cijfer; else delete st.zelf[id]; return r.fulfill({ json: { ok: true } }); }
    if (body) { st.gestuurd.push([r.request().method(), url.replace(/^.*\/cluster\//, ""), body]); if (url.endsWith("toets")) st.keuze = body; else st.voorkeur = body; return r.fulfill({ json: { ok: true } }); }
    // Een verzoek dat de pagina al losliet, mag de proef niet laten vallen.
    let j: any;
    try { j = await (await r.fetch()).json(); } catch (e) { if (/disposed|closed/i.test(String(e))) return; throw e; }
    if (!url.endsWith("toets")) { const id = url.split("/").at(-1)!; return r.fulfill({ json: { ...j, wijzigen: true, criteria: j.criteria.map((c: any) => (c.id === "security" && st.zelf[id] ? { ...c, cijfer: st.zelf[id], telt: st.zelf[id], zelf: true, eigen: { cijfer: st.zelf[id], sinds: Date.now() } } : c)) } }); }
    const p = j.profielen.find((x: any) => x.id === st.voorkeur?.profiel), eisen = p && { ...p.eisen, ...(st.voorkeur.eisen ?? {}) };
    return r.fulfill({ json: { ...j, enabled: true, beheerd: !!w.beheerd, ...st.keuze, voorkeur: st.voorkeur, eisen, aanbieders: j.aanbieders.map((a: any) => ({ ...a, mist: eisen?.security >= 3 && ["zwak", "onbekend"].includes(st.zelf[a.id] ?? a.cijfers.security.cijfer) || eisen?.security === 4 && (st.zelf[a.id] ?? a.cijfers.security.cijfer) !== "goed" ? ["security"] : [] })),
      wijzigingen: [{ at: Date.parse("2026-12-20"), aanbieder: "ionos", bedrijf: "IONOS", criterium: "security", criteriumNaam: "Beveiliging", oud: "goed", nieuw: "zwak", zwakker: true, punten: [{ id: "lek", naam: "Geen groot datalek in twee jaar", oud: "ja", nieuw: "nee" }] }] } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/beoordeling");
  const root = page.locator('.settings-sec[data-sec="beoordeling"]'), dlg = page.locator("dialog[open]"), hoog = () => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  return { root, dlg, st, errors, hoog, shot, /** Het vorige blok gaat pas dicht als de browser meldt dat dit open is. */
    open: async (kop: string) => { await root.locator("summary", { hasText: kop }).first().click(); await expect(root.locator(":scope > details[open]")).toHaveCount(1); } };
}
const GEWOON = { profiel: "gewoon", uitval: 2, kopie: 2, eigendom: 1, prijs: 1, rust: 1, backup: 1, opslag: 2, kracht: 0, ruimte: 0, kleiner: 0, max: 30, zelf: false, eisen: {} };

test("beoordeling op de telefoon: wat je gebruikt, vergelijken, en alles over één aanbieder met bronnen", async ({ page, request }) => {
  const { root, dlg, errors, hoog, shot, open } = await begin(page, request, { voorkeur: GEWOON });
  await expect(root.locator("[data-stand]")).toHaveText("Alles wat je gebruikt voldoet aan je eisen."); await expect(root).toContainText("Servers, Opslag"); await expect(root).toContainText("deSEC");
  expect(await hoog()).toBeLessThan(1.15); await shot("nu");
  await open("Vergelijk aanbieders"); const regels = root.locator("[data-vergelijk] li").filter({ visible: true }), zoek = root.locator("details[open] input[type=search]");
  await expect(regels).toHaveCount(5); expect(await hoog()).toBeLessThan(1.3); await shot("vergelijk");
  await zoek.fill("ionos"); await expect(regels).toHaveCount(1); await expect(regels).toContainText("1 zwak");
  await root.locator("[data-kijk]").selectOption("soevereiniteit"); await zoek.fill("amazon"); await expect(regels).toContainText("Zwak"); await zoek.fill("zweden europees"); await expect(regels.filter({ hasText: "Safespring" })).toHaveCount(1); await expect(regels.filter({ hasText: "Scaleway" })).toHaveCount(0);
  await zoek.fill("bestaat niet"); await expect(regels).toHaveCount(0); await expect(root).toContainText("Niets gevonden");
  await root.locator("[data-kijk]").selectOption("security"); await zoek.fill(""); await expect(regels.first()).toContainText("Goed"); await shot("vergelijk-beveiliging");

  await zoek.fill("ionos"); await regels.locator("button").click(); await expect(dlg.locator("summary")).toHaveCount(6); await shot("aanbieder");
  await dlg.locator("summary", { hasText: "Beveiliging" }).click(); await expect(dlg).toContainText("Iemand brak in bij de cloud"); await expect(dlg).toContainText("C5:"); await expect(dlg.locator("details[open] a").first()).toHaveAttribute("href", /^https:/); await shot("aanbieder-beveiliging");
  await dlg.locator("summary", { hasText: "Soevereiniteit" }).click(); await expect(dlg).toContainText("Eigenaar:"); await dlg.locator("summary", { hasText: "Prijs" }).click(); await expect(dlg).toContainText("als je cloud een sleutel");
  await dlg.locator("[data-zelf=security]").selectOption("goed"); await expect(dlg).toHaveCount(0); await regels.locator("button").click(); await dlg.locator("summary", { hasText: "Beveiliging" }).click(); await expect(dlg).toContainText("Dit is jouw oordeel");
  await dlg.locator("[data-zelf=security]").selectOption(""); await expect(dlg).toHaveCount(0);

  await open("Wat er veranderde"); await expect(root).toContainText("Slechter geworden. Geen groot datalek in twee jaar"); await shot("veranderd");
  await open("Ook van afhankelijk"); await root.getByRole("button", { name: /GitHub/ }).click(); await expect(dlg).toContainText("Als het wegvalt"); await page.keyboard.press("Escape");
  await open("Hoe we meten"); await shot("meten"); expect(await hoog()).toBeLessThan(1.3); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1100, height: 1000 }); await page.reload(); await expect(root.locator("[data-stand]")).toBeVisible(); await shot("computer"); }
  expect(errors).toEqual([]);
});

test("eisen aanpassen: eerst zien wat het betekent, terug naar het profiel, en wat er gebeurt als een aanbieder slechter wordt", async ({ page, request }) => {
  const { root, dlg, st, errors, shot, hoog, open } = await begin(page, request, { voorkeur: GEWOON });
  await open("Jouw eisen"); await expect(root).toContainText("Goede balans"); await expect(root.locator("details[open]")).toContainText("Telt zwaar mee"); expect(await hoog()).toBeLessThan(1.3); await shot("eisen");
  await root.locator("[data-eisen]").click(); await expect(dlg).toContainText("aanbieders voldoen"); await expect(dlg).toContainText("Advies: ongeveer € 24,50"); await expect(dlg.locator("[data-standaard]")).toBeHidden();
  const ruim = await dlg.locator("[data-uitkomst] b").textContent(); await dlg.locator("select[name=security]").selectOption("4"); await expect(dlg.locator("[data-uitkomst] b")).not.toHaveText(ruim!); await shot("eisen-aanpassen"); expect(st.gestuurd).toEqual([]);
  await dlg.locator("[data-standaard]").click(); await expect(dlg.locator("select[name=security]")).toHaveValue("2"); await expect(dlg.locator("[data-standaard]")).toBeHidden();
  await dlg.locator("select[name=security]").selectOption("4"); await dlg.locator("select[name=soevereiniteit]").selectOption("2"); await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0);
  expect(st.gestuurd[0].slice(0, 2)).toEqual(["PUT", "profiel"]); expect([st.voorkeur.eigendom, st.voorkeur.eisen.soevereiniteit, st.voorkeur.eisen.security, st.voorkeur.max]).toEqual([0, 2, 4, 30]);
  await expect(root).toContainText("2 aangepast"); await expect(root.locator("[data-stand]")).toContainText("Niet alles"); await open("Wat je nu gebruikt"); await expect(root).toContainText("Mist: Beveiliging"); await shot("voldoet-niet");
  await open("Als een aanbieder slechter wordt"); await root.locator("select[name=slechter]").selectOption("2"); await expect.poll(() => st.keuze.slechter).toBe(2); await expect(root.locator("select[name=slechter]")).toHaveValue("2"); await shot("slechter");
  expect(errors).toEqual([]);
});

test("een cloud van een aanbieder: de klant kiest een profiel alleen voor zijn eisen", async ({ page, request }) => {
  const { root, dlg, st, errors, shot, open } = await begin(page, request, { beheerd: true });
  await expect(root.locator("[data-stand]")).toContainText("Je koos nog geen profiel"); await open("Jouw eisen"); await root.locator("[data-eisen]").click();
  await dlg.locator("select[name=profiel]").selectOption("veilig"); await expect(dlg.locator("select[name=security]")).toHaveValue("3"); await expect(dlg).toContainText("aanbieders voldoen"); await expect(dlg).not.toContainText("Advies:"); await shot("klant");
  await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0); expect(st.gestuurd[0].slice(0, 2)).toEqual(["PUT", "toets/eisen"]); expect([st.voorkeur.profiel, st.voorkeur.eigendom]).toEqual(["veilig", 2]); await expect(root.locator("[data-stand]")).toContainText("voldoet");
  expect(errors).toEqual([]);
});
