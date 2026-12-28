import { test, expect, type Page } from "@playwright/test";

const phone = { width: 390, height: 780 };
let hoofd: Record<string, string>;
test.beforeEach(async ({ request, page }) => {
  hoofd = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.setViewportSize(phone);
});
async function open(page: Page, hash = "assistent") {
  await page.goto(`/#${hash}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const stel = async (page: Page, vraag: string) => { await page.locator("#aiForm textarea").fill(vraag); await page.keyboard.press("Enter"); };

test("vragen aan de assistent in je cloud: antwoord met bron, geen opmaak uit een mail, stoppen en een opdracht", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/assistent");
  const morgen = new Date(); morgen.setDate(morgen.getDate() + 1); morgen.setHours(15, 0, 0, 0);
  await request.post("/api/events", { headers: hoofd, data: { title: "Tandarts <img src=x onerror=window.xss=1>", start: morgen.getTime(), end: morgen.getTime() + 36e5 } });
  await open(page, "vandaag");
  await page.evaluate(() => { location.hash = "#assistent"; });
  await expect(page.locator("#aiGesprek")).toContainText("Waar kan ik mee helpen?"); await expect(page.locator("#aiPlek")).toBeHidden(); await foto(page, "ai-begin");
  await stel(page, "Wat staat er morgen in mijn agenda?");
  const laatste = page.locator("#aiGesprek .ai-hij").last();
  await expect(laatste.locator(".tekst")).toContainText("Tandarts <img src=x"); await expect(laatste.locator("img, a")).toHaveCount(0);
  await expect(laatste.locator("[data-bron]").first()).toContainText("Tandarts"); await foto(page, "ai-antwoord");
  await laatste.locator("[data-bron]").first().click(); await expect(page.locator("#eventForm input[name=title]")).toHaveValue(/Tandarts/);
  await page.goBack(); await page.goBack(); await expect(page.locator("#tab-assistent")).toBeVisible(); await expect(page.locator("#aiGesprek .ai-ik")).toHaveCount(1);
  // Stoppen halverwege; de tekst tot dan toe blijft staan.
  await stel(page, "Een traag antwoord"); await expect(laatste).toContainText("woord woord"); await page.getByRole("button", { name: "Stoppen" }).click();
  await expect(laatste).toContainText("Gestopt."); await expect(page.getByRole("button", { name: "Vraag stellen" })).toBeVisible();
  // Hoe de app werkt: de weg erheen staat eronder en brengt je er.
  // Vlak na het stoppen kan de cloud nog bezig zijn; dan probeert het scherm het zelf opnieuw.
  await page.context().route("**/api/assistent/antwoord", (r) => r.fulfill({ status: 429, json: { error: "De assistent is nog bezig met je vorige vraag" } }), { times: 1 });
  await stel(page, "Waar zet ik meldingen uit?"); await laatste.locator("[data-bron]", { hasText: "Meldingen" }).first().click();
  await expect(page.locator("#tab-instellingen .settings-sec:not([hidden])")).toHaveAttribute("data-sec", "meldingen");
  await page.goBack(); await expect(page.locator("#tab-assistent")).toBeVisible();
  // Een opdracht: pas na een tik gebeurt er iets.
  await stel(page, "Zet morgen 11 uur kapper in mijn agenda");
  await expect(page.locator(".ai-kaart")).toContainText("Afspraak: morgen, 11:00 tot 12:00"); await foto(page, "ai-opdracht");
  const agenda = async () => (await (await request.get(`/api/events?from=${morgen.getTime() - 864e5}&to=${morgen.getTime() + 864e5}`, { headers: hoofd })).json()) as { title: string }[];
  expect((await agenda()).filter((e) => e.title === "Kapper")).toHaveLength(0);
  await page.locator("[data-doe]").click(); await expect(page.locator("#aiGesprek")).toContainText("Het staat in je agenda.");
  expect((await agenda()).filter((e) => e.title === "Kapper")).toHaveLength(1);
  await stel(page, "Noteer dat de sleutel bij de buren ligt"); await page.locator("[data-doe]").click(); await expect(page.locator("#aiGesprek")).toContainText("Het staat in je notities.");
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight <= innerHeight, (window as any).xss])).toEqual([390, true, undefined]);
  await page.locator("#aiNieuw").click(); await expect(page.locator("#aiGesprek")).toContainText("Waar kan ik mee helpen?");
  expect(errors).toEqual([]);
});

test("aanzetten en instellen: model kiezen, wat hij mag lezen en hoe hij antwoordt", async ({ page }) => {
  await open(page); await expect(page.locator("#aiGesprek")).toContainText("Je eigen assistent"); await expect(page.locator("#aiForm")).toBeHidden(); await foto(page, "ai-uit");
  await page.locator('#tab-assistent a[href="#instellingen/assistent"]').click();
  const blok = (naam: string) => page.locator("details.fold summary", { hasText: naam });
  await blok("In je cloud").click(); await expect(page.locator(".ai-model").first()).toContainText("580 MB"); await foto(page, "ai-instellingen");
  await blok("Wat hij mag lezen").click(); await page.locator("[data-soort=mail]").uncheck();
  await blok("Hoe hij antwoordt").click(); await page.locator("#aiMijn textarea").fill("Ik woon in Utrecht."); await page.locator("#aiMijn .seg label", { hasText: "Kort" }).click(); await page.locator("#aiMijn button.primary").click();
  await expect(page.locator("#melding")).toContainText("Opgeslagen");
  expect((await page.evaluate(() => fetch("/api/assistent").then((r) => r.json()))).mijn).toEqual({ soorten: ["agenda", "taken", "notities", "contacten", "bestanden", "fotos", "werk"], over: "Ik woon in Utrecht.", lengte: "kort", stijl: "", onthoud: [] });
});

test("op de telefoon: het model van de app antwoordt, ook zonder verbinding", async ({ page, context }) => {
  await page.addInitScript(() => {
    const w = window as any, zeg = (detail: unknown) => setTimeout(() => dispatchEvent(new CustomEvent("eigenphone", { detail })), 20);
    const model = { id: "midden", naam: "Gewoon", versie: "Proef 2B", uitleg: "", grootte: 14e8, past: true, stand: "uit", deel: 0 };
    w.vragen = [];
    w.EigenPhone = { info: () => "null", set() {}, remindersChanged() {}, aiInfo: () => JSON.stringify({ kan: true, gekozen: "midden", aanrader: "midden", wifi: true, modellen: [model] }),
      aiOphalen: () => { model.stand = "klaar"; zeg({ type: "aiModel" }); }, aiWeg() {}, aiWifi() {}, aiStop() {},
      aiVraag: (nr: number, json: string) => { w.vragen.push(JSON.parse(json)); zeg({ type: "ai", nr, t: "Hallo van " }); zeg({ type: "ai", nr, t: "**je telefoon**" }); zeg({ type: "ai", nr, klaar: true }); } };
  });
  await open(page); await page.locator("[data-haal=telefoon]").click(); await expect(page.locator("#aiGesprek")).toContainText("Waar kan ik mee helpen?");
  await stel(page, "Wie ben je?"); await expect(page.locator("#aiGesprek .tekst b")).toHaveText("je telefoon");
  const v = (await page.evaluate(() => (window as any).vragen))[0]; expect(v.messages[0].role).toBe("system"); expect(v.max).toBeGreaterThan(50);
  await context.setOffline(true);
  await stel(page, "Schrijf een groet"); await expect(page.locator("#aiGesprek .ai-hij").last()).toContainText("Zonder verbinding met je cloud"); await expect(page.locator("#aiGesprek .tekst b").last()).toHaveText("je telefoon");
  await context.setOffline(false);
});

test("een nieuwer model: je ziet het, en het oude blijft werken tot het nieuwe klaarstaat", async ({ page, request, context }) => {
  await request.post("/__test/assistent");
  const nieuw = { id: "mini2", naam: "Klein", versie: "Proef 4 1B", uitleg: "Slimmer.", grootte: 6e8, past: true, opvolger: null }, puts: unknown[] = [];
  let bezig = false;
  await context.route("**/api/assistent", async (r) => {
    const j = await (await r.fetch()).json(), oud = { ...j.modellen[0], past: true, opvolger: "mini2" };
    await r.fulfill({ json: { ...j, modellen: [oud, nieuw], aanrader: "mini2", cloud: bezig ? { model: nieuw, gebruikt: oud, stand: "ophalen", deel: 0.4, controle: false } : { model: oud, gebruikt: oud, stand: "klaar" } } });
  });
  await context.route("**/api/assistent/model", (r) => { puts.push(r.request().postDataJSON()); bezig = puts.length === 1; return r.fulfill({ json: {} }); });
  await open(page); await expect(page.locator("#aiGesprek")).toContainText("Nieuwer model voor je cloud"); await foto(page, "ai-nieuwer");
  await page.locator("[data-haal=cloud]").click(); await expect(page.locator("#aiGesprek")).not.toContainText("Nieuwer model"); await expect(page.locator("#aiForm")).toBeVisible();
  expect(puts).toEqual([{ model: "mini2" }]);
  await page.locator('#tab-assistent a[href="#instellingen/assistent"]').click(); await page.locator("details.fold summary", { hasText: "In je cloud" }).click();
  await expect(page.locator(".ai-model").first()).toContainText("in gebruik tot het nieuwe klaarstaat"); await expect(page.locator("details.fold", { hasText: "In je cloud" }).first().locator(".ai-model").last()).toContainText("40%"); await foto(page, "ai-nieuwer-instellingen");
  // Stoppen met ophalen zet de assistent niet uit, maar gaat terug naar het oude model.
  await page.locator("[data-weg='cloud:mini2']").click(); await expect(page.locator(".ai-model").first()).toContainText(", in gebruik"); expect(puts.at(-1)).toEqual({ model: "mini" });
  // Er kan nog een verzoek onderweg zijn; dat mag de test niet laten vallen als hij al klaar is.
  await context.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("een server met een te oude processor, zoals een Raspberry Pi 4", () => {
  test.use({ serviceWorkers: "block" }); // anders gaat het nagebootste antwoord eraan voorbij
  test("geen model om op te halen, wel uitleg", async ({ page }) => {
    await page.route("**/api/assistent", async (r) => { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, cloud: { ...j.cloud, stand: "uit", kan: false }, spraak: { kan: false, stand: "uit" }, modellen: j.modellen.map((m: object) => ({ ...m, past: false })), aanrader: null } }); });
    await open(page); await expect(page.locator("#aiGesprek")).toContainText("De processor van deze server kan geen taalmodel draaien"); await expect(page.locator("[data-haal]")).toHaveCount(0);
    await page.evaluate(() => { location.hash = "#instellingen/assistent"; });
    await page.locator("details.fold summary", { hasText: "In je cloud" }).click(); await expect(page.locator('.settings-sec[data-sec="assistent"]')).toContainText("heb je daar een model 5 voor nodig"); await expect(page.locator(".ai-model [data-kies]")).toHaveCount(0); await foto(page, "ai-kan-niet");
  });
});
