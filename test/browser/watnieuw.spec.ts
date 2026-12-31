/** Wat is er nieuw (web/features/watnieuw.js): elke versie en wat er veranderde, alles tussen twee versies, en wat je ziet als de cloud niet antwoordt. */
import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const DAG = 24 * 3600_000, NU = Date.now(), datum = (n: number) => new Date(NU - Math.max(0, n) * DAG).toISOString().slice(0, 10);
const TEKST = ["In de agenda zie je nu meteen wie er meedoet aan een afspraak.", "Foto's openen sneller, ook als je er heel veel hebt.", "Een café of adres vind je nu ook zonder accenten."];
/** 1.264 (staat klaar) tot en met 1.200. */
const log = (tot = 264) => Array.from({ length: tot - 199 }, (_, i) => ({ versie: `1.${tot - i}`, datum: datum((264 - tot + i) / 3), regels: i % 2 ? TEKST.slice(0, 1 + (i % 3)) : [TEKST[i % 3], `Kleine verbetering nummer ${tot - i}.`] }));
const SERVERS = [["fra", "UpCloud Frankfurt", "hoofdserver", "1.261"], ["ams", "Scaleway Amsterdam", "reserve", "1.261"], ["hel", "Hetzner Helsinki", "scheidsrechter", "1.261"]].map(([id, naam, rol, versie]) => ({ id, naam, rol, versie }));
const CLOUD: Record<string, object> = {
  "1.262": { mis: { op: NU - 3600_000, teruggezet: true } }, "1.261": { sinds: NU - DAG }, "1.260": { sinds: NU - DAG, met: "1.261" }, "1.259": { sinds: NU - 3 * DAG, mis: { op: NU - 4 * DAG, teruggezet: null } }, "1.258": { al: NU - 5 * DAG }, "1.257": { al: NU - 5 * DAG },
};
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/versiegeschiedenis-${naam}.png` })); };
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));
const APP = (versie: string, klaar: string | null, met = true) => ({ versie, klaar, log: met ? log(Number(versie.slice(2))) : null, straks: klaar ? log(Number(klaar.slice(2))).slice(0, 10) : null });

async function open(page: Page, naar: string, s: { weg?: boolean; klaar?: object | null; servers?: typeof SERVERS; app?: ReturnType<typeof APP>; uitleg?: boolean; eigenaar?: boolean } = {}) {
  const stand = { weg: false, klaar: { versie: "1.264", van: "1.261", bezig: false, uitleg: true } as object | null, servers: SERVERS, uitleg: true, eigenaar: true, vragen: [] as string[], ...s };
  await page.request.post("/__test/reset"); await page.route("**/api/cluster/status", (r) => r.fulfill({ json: { enabled: true } }));
  if (stand.app) await page.addInitScript((a) => { (window as any).EigenPhone = { info: () => JSON.stringify({ version: a.versie, backgroundLogin: true, updates: { on: true, status: { available: a.klaar, canInstall: true } }, notify: { all: false }, backup: {}, calendar: {} }), checkUpdate() {}, installUpdate() {}, ...(a.log ? { versies: () => JSON.stringify({ app: a.log!.map((v) => ({ version: v.versie, date: v.datum, changes: v.regels })), straks: a.straks?.map((v) => ({ version: v.versie, date: v.datum, changes: v.regels })) ?? null }) } : {}) }; }, stand.app);
  for (const pad of ["login/info", "me"]) await page.route(`**/api/${pad}`, async (r) => { const a = await r.fetch(); return r.fulfill({ response: a, json: { ...await a.json(), version: "1.261" } }); });
  await page.route("**/api/watnieuw*", (r) => {
    if (r.request().method() !== "GET") return r.continue();
    if (stand.weg) return r.fulfill({ status: 502, body: "weg" });
    const u = new URL(r.request().url()).searchParams, voor = u.get("voor"), zoek = u.get("zoek")?.toLowerCase(); stand.vragen.push(u.toString());
    const alles = log(stand.klaar && stand.uitleg ? 264 : 261).filter((v) => !zoek || [v.versie, ...v.regels].join(" ").toLowerCase().includes(zoek)), over = alles.filter((v) => !voor || Number(v.versie.slice(2)) < Number(voor.slice(2))), lijst = over.slice(0, 20);
    return r.fulfill({ json: { cloud: "1.261", aantal: alles.length, meer: over.length > lijst.length, lijst: lijst.map((v) => ({ ...v, ...(stand.eigenaar ? { cloud: CLOUD[v.versie] ?? {} } : {}) })), ...(stand.eigenaar ? { servers: stand.servers, klaar: stand.klaar && { ...stand.klaar, uitleg: stand.uitleg }, bijgehouden: NU - 5 * DAG } : {}) } });
  });
  await page.route("**/api/cluster/voortgang*", (r) => r.fulfill({ json: {
    cluster: true, versie: "1.261", loopt: null, aantal: 2, nodes: stand.servers.map((n) => ({ id: n.id, kind: n.rol === "scheidsrechter" ? "witness" : "data", place: n.naam, isLeader: n.id === "fra", isSelf: n.id === "fra", lastContact: Date.now(), lag: 0 })), update: { nodes: Object.fromEntries(stand.servers.map((n) => [n.id, { version: n.versie }])), running: null },
    straks: { klaar: "1.264", komt: "1.264", om: NU + 5 * 3600_000, wijze: "auto", wacht: null, volgt: null, mislukt: null, kijken: null },
    eerder: [{ id: "mis", versie: "1.262", van: "1.261", terug: false, begon: NU - 3600_000, duur: 300_000, ok: false, teruggezet: true, fout: "nieuwe versie kwam niet gezond op", stappen: [] }, { id: "goed", versie: "1.261", van: "1.259", terug: false, begon: NU - DAG, duur: 400_000, ok: true, teruggezet: false, fout: null, stappen: [] }],
  } }));
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto(`/#instellingen/${naar}`); if (stand.app) await page.reload();
  return { root: page.locator('section[data-sec="watnieuw"]'), dlg: page.locator("#watnieuwDlg"), stand };
}
const versie = (page: Page, v: string) => page.locator(`section[data-sec="watnieuw"] details[data-versie="${v}"]`);

test("vóór het bijwerken: elke versie ertussen, één tik vanaf het scherm om bij te werken", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const { dlg } = await open(page, "voortgang"), updates = page.locator('[data-blok="voortgang"]');
  await expect(updates).toContainText("Versie 1.264 staat klaar"); await shot(page, "1-bijwerken"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await updates.getByRole("button", { name: "Wat verandert er" }).click();
  await expect(dlg).toContainText("Je cloud. Van versie 1.261 naar 1.264."); await expect(dlg.locator("h4")).toHaveText(["Versie 1.264", "Versie 1.263", "Versie 1.262"]); await expect(dlg).toContainText("Kleine verbetering nummer 262.");
  expect(await past(page, "#watnieuwDlg")).toEqual([]); await shot(page, "2-wat-verandert-er");
  await dlg.getByRole("link", { name: "Alle versies" }).click(); await expect(dlg).toBeHidden(); await expect(page).toHaveURL(/#instellingen\/watnieuw$/); await expect(versie(page, "1.264")).toBeVisible();
  expect(errors).toEqual([]);
});

test("de geschiedenis: nieuwste eerst, per versie wanneer je cloud hem kreeg en of het lukte", async ({ page }) => {
  const { root, stand } = await open(page, "watnieuw"), rijen = root.locator("details[data-versie]");
  await expect(rijen).toHaveCount(8); await expect(rijen.first()).toContainText("Versie 1.264"); await expect(rijen.first()).toContainText("Staat klaar"); await expect(versie(page, "1.261")).toContainText("Je cloud"); await expect(versie(page, "1.262")).toContainText("Lukte niet");
  await expect(root).toContainText("Je cloud, alle 3 servers"); expect(await schermen(page)).toBeLessThanOrEqual(1.3); expect(await past(page, 'section[data-sec="watnieuw"]')).toEqual([]); await shot(page, "3-geschiedenis");
  const leest = async (v: string, tekst: RegExp) => { await versie(page, v).locator("summary").click(); await expect(versie(page, v).locator(".wn-tekst")).toContainText(tekst); };
  await leest("1.262", /Bijwerken naar deze versie lukte .+ niet\. De vorige versie is teruggezet\./); await shot(page, "4-teruggezet");
  await leest("1.261", /Kwam .+ op je cloud\./); await expect(root.locator("details[data-versie][open]")).toHaveCount(1);
  await leest("1.260", /Kwam .+ op je cloud, samen met versie 1\.261\./); await leest("1.259", /Of de vorige versie is teruggezet, is niet bijgehouden\./); await leest("1.258", /had deze versie al toen het bijhouden begon/);
  await root.getByRole("button", { name: "Volgende" }).click(); await expect(rijen.first()).toContainText("Versie 1.256"); await leest("1.256", /Wanneer je cloud deze versie kreeg, is niet bijgehouden\./);
  // Tot de laatste: de rest komt pas als je erheen bladert.
  expect(stand.vragen.filter((v) => v === "aantal=60" || v.startsWith("aantal=60&")).length).toBeGreaterThanOrEqual(1); expect(stand.vragen.every((v) => !v.includes("voor="))).toBe(true); for (let i = 0; i < 7; i++) { await expect(root.locator(".files-pager")).toContainText(`${i + 2} van 9`); await root.getByRole("button", { name: "Volgende" }).click(); }
  await expect(root.locator(".files-pager")).toContainText("9 van 9"); await expect(rijen.last()).toContainText("Versie 1.200"); await expect(root.getByRole("button", { name: "Volgende" })).toBeDisabled(); await expect(rijen).toHaveCount(1);
  await root.getByRole("searchbox").fill("nummer 230"); await expect(rijen).toHaveCount(1); await expect(rijen.first()).toContainText("Versie 1.230"); await expect(root).toContainText("1 versie gevonden"); await root.getByRole("searchbox").fill("bestaat niet"); await expect(root).toContainText("Niets gevonden."); await root.getByRole("searchbox").fill(""); await expect(rijen).toHaveCount(8);
  await root.locator("summary", { hasText: "Wat je hier ziet" }).click(); await expect(root).toContainText("Van daarvoor is dat niet bekend.");
});

test("cloud, servers en app met verschillende versies: van elk staat er wat hij draait", async ({ page }) => {
  const { root, dlg } = await open(page, "watnieuw", { app: APP("1.262", "1.267"), klaar: { versie: "1.264", van: "1.260", bezig: true }, servers: SERVERS.map((s) => (s.id === "ams" ? { ...s, versie: "1.260" } : s)) }), regel = (naam: string) => root.locator(".wn-nu li", { hasText: naam });
  await expect(regel("UpCloud Frankfurt")).toContainText("Hoofdserver"); await expect(regel("Scaleway Amsterdam")).toContainText("1.260"); await expect(regel("App op deze telefoon")).toContainText("1.262"); await expect(regel("App op deze telefoon")).toContainText("Versie 1.267 staat klaar");
  await expect(root.locator(".meer-status")).toContainText("Je cloud gaat nu naar versie 1.264"); await expect(versie(page, "1.261")).toContainText("2 van de 3 servers"); await expect(versie(page, "1.260")).toContainText("1 van de 3 servers"); await expect(versie(page, "1.262")).toContainText("App");
  expect(await past(page, 'section[data-sec="watnieuw"]')).toEqual([]); await shot(page, "5-cloud-servers-app");
  // De app is verder dan je cloud: wat je cloud nog niet kent, weet de app zelf.
  await root.getByRole("button", { name: "Wat verandert er in de app" }).click(); await expect(dlg).toContainText("De app op deze telefoon. Van versie 1.262 naar 1.267."); await expect(dlg.locator("h4")).toHaveText(["1.267", "1.266", "1.265", "1.264", "1.263"].map((v) => `Versie ${v}`)); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await root.getByRole("button", { name: "Wat verandert er in je cloud" }).click(); await expect(dlg.locator("h4")).toHaveCount(4);
});

test("de strook onderin en het scherm van de app openen hetzelfde venster", async ({ page }) => {
  const { dlg } = await open(page, "telefoon", { app: APP("1.262", "1.267") }), strook = page.locator("#bijwerkBalk");
  await expect(strook).toContainText("Versie 1.267 staat klaar."); expect(await past(page, "#bijwerkBalk")).toEqual([]); await shot(page, "6-strook-app"); await strook.getByRole("button", { name: "Wat is er nieuw?" }).click(); await expect(dlg.locator("h4")).toHaveCount(5); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await page.locator("#phoneApp summary").last().click(); await page.locator("#phoneApp").getByRole("button", { name: "Wat verandert er" }).click(); await expect(dlg).toContainText("Van versie 1.262 naar 1.267."); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await page.locator("#phoneNews").click(); await expect(page).toHaveURL(/#instellingen\/watnieuw$/);
});

test("veel versies overgeslagen: ze staan er allemaal, in stukken", async ({ page }) => {
  const { root, dlg } = await open(page, "watnieuw", { klaar: { versie: "1.264", van: "1.220", bezig: false } });
  await root.getByRole("button", { name: "Wat verandert er in je cloud" }).click(); await expect(dlg).toContainText("44 versies"); await expect(dlg.locator("h4")).toHaveCount(15);
  for (const n of [30, 44]) { await dlg.getByRole("button", { name: "Meer laten zien" }).click(); await expect(dlg.locator("h4")).toHaveCount(n); }
  await expect(dlg.locator("h4").last()).toHaveText("Versie 1.221"); await expect(dlg.getByRole("button", { name: "Meer laten zien" })).toHaveCount(0); expect(await page.evaluate(() => { const r = document.querySelector("#watnieuwDlg")!.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; })).toBe(true);
});

test("geen verbinding: de app laat zien wat hij zelf weet, en zonder app staat er waarom er niets is", async ({ page }) => {
  const { root, stand } = await open(page, "watnieuw", { weg: true, app: APP("1.262", null) }), rijen = root.locator("details[data-versie]");
  await expect(root.locator(".meer-status")).toContainText("Je cloud antwoordt nu niet"); await expect(rijen).toHaveCount(8); await expect(rijen.first()).toContainText("Versie 1.262"); await shot(page, "7-geen-verbinding");
  await root.getByRole("searchbox").fill("cafe"); await expect(rijen.first().locator("ul")).toContainText("café"); await root.getByRole("searchbox").fill(""); await rijen.first().locator("summary").click(); await expect(rijen.first()).not.toContainText("bijgehouden");
  // Valt hij onderweg weg, dan bladert de lijst door met wat de app weet.
  stand.weg = false; await page.reload(); await expect(rijen.first()).toContainText("Versie 1.264"); stand.weg = true; for (let i = 2; i <= 9; i++) { await root.getByRole("button", { name: "Volgende" }).click(); await expect(root.locator(".files-pager")).toContainText(`${i} van 9`); } await expect(rijen.last()).toContainText("Versie 1.200");
});

test("nog niet opgehaald wat er verandert, een oudere app, en iemand die niet de eigenaar is", async ({ page }) => {
  const { root, dlg, stand } = await open(page, "watnieuw", { uitleg: false, app: APP("1.260", null, false) });
  await expect(root.locator(".meer-status")).toContainText("Wat er verandert is nog niet opgehaald"); await expect(root.locator("details[data-versie]").first()).toContainText("Versie 1.261");
  await page.goto("/#instellingen/voortgang"); await page.locator('[data-blok="voortgang"]').getByRole("button", { name: "Wat verandert er" }).click(); await expect(dlg).toContainText("Wat er in versie 1.264 verandert, is hier nog niet bekend. Bijwerken kan gewoon."); await dlg.getByRole("button", { name: "Sluiten" }).click();
  stand.eigenaar = false; await page.goto("/#instellingen/watnieuw"); await page.reload(); await expect(root.locator(".wn-nu li").first()).toContainText("Je cloud"); await versie(page, "1.261").locator("summary").click(); await expect(versie(page, "1.261").locator(".wn-cloud")).toHaveCount(0); await expect(root.locator(".meer-status")).toHaveCount(0);
});

test("een teruggezette update staat bij Eerdere updates, met wat er zou veranderen", async ({ page }) => {
  const { dlg } = await open(page, "voortgang"), blok = page.locator('[data-blok="voortgang"]'), venster = page.locator("#voortgangDlg");
  await blok.locator("summary", { hasText: "Eerdere updates" }).click(); await expect(blok.locator("[data-update]").first()).toContainText("Teruggezet"); await expect(blok.locator("[data-update]").nth(1)).toContainText("Gelukt"); await shot(page, "8-eerdere-updates");
  await blok.locator("[data-update]").first().click(); await expect(venster).toContainText("De vorige versie is teruggezet. Je cloud bleef daarop werken."); await venster.getByRole("button", { name: "Wat er zou veranderen" }).click(); await expect(venster).toBeHidden(); await expect(dlg.locator("h4")).toHaveText(["Versie 1.262"]); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await blok.locator("[data-update]").nth(1).click(); await venster.getByRole("button", { name: "Wat was er nieuw" }).click(); await expect(dlg.locator("h4")).toHaveText(["Versie 1.261", "Versie 1.260"]);
});

test("een zin met een scherm blijft leesbaar, en een oude versie zonder plek ook", async ({ page }) => {
  await page.request.post("/__test/reset");
  await page.route("**/api/watnieuw*", (r) => r.request().method() === "GET" ? r.fulfill({ json: { cloud: "1.261", aantal: 2, meer: false, lijst: [
    { versie: "1.261", datum: "2026-12-30", regels: ["Bij Profiel zie je wat je zelf anders koos."], plek: ["#instellingen/profiel"] },
    { versie: "1.260", datum: "2026-12-29", regels: ["Zoeken is sneller."] },
  ] } }) : r.continue());
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/watnieuw");
  const root = page.locator('section[data-sec="watnieuw"]');
  await versie(page, "1.261").locator("summary").click();
  await expect(versie(page, "1.261").locator(".wn-tekst")).toContainText("Bij Profiel zie je wat je zelf anders koos.");
  await expect(versie(page, "1.261").locator(".wn-tekst")).not.toContainText("#instellingen/profiel");
  await versie(page, "1.260").locator("summary").click();
  await expect(versie(page, "1.260").locator(".wn-tekst")).toContainText("Zoeken is sneller.");
  await expect(root.locator("details[data-versie]")).toHaveCount(2);
});

test("met de echte cloud: het log zit erin, ook op één losse server", async ({ page }) => {
  await page.request.post("/__test/reset"); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/hulp"); await page.locator('main a[href="#instellingen/watnieuw"]:visible').first().click(); const root = page.locator('section[data-sec="watnieuw"]'), rijen = root.locator("details[data-versie]");
  await expect(rijen).toHaveCount(8); await expect(rijen.first()).toContainText("Je cloud"); await rijen.first().locator("summary").click(); await expect(rijen.first().locator("ul li").first()).toBeVisible(); await root.getByRole("button", { name: "Volgende" }).click(); await expect(root.locator(".files-pager")).toContainText("2 van");
});
