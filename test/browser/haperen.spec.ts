/** Als je sneller tikt dan je cloud antwoordt, of als hij even hapert: je ziet nooit iets verkeerds, en een tik gaat niet stil verloren. */
import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";
import { volgLaden } from "../helpers/kaders.js";
import { klaargezet } from "./toestel.js";

const naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash), melding = (page: Page) => page.locator("#melding");
const mis = { status: 503, contentType: "application/json", body: '{"error":"Je cloud is even druk."}' };
async function begin(page: Page, request: any, maat = { width: 390, height: 844 }) {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await page.setViewportSize(maat);
  await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]);
  return { headers, open: async () => { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); } };
}

test.describe("zonder opslag op het toestel", () => {
  test.use({ serviceWorkers: "block" });

  test("mail: de laatste tik telt, en een map die niet komt laat niet de vorige staan", async ({ page, request }) => {
    const { open } = await begin(page, request, { width: 1300, height: 850 }), ids: number[] = [];
    for (const n of ["Een", "Twee"]) ids.push((await (await request.post("/__test/mail", { data: { subject: `Bericht ${n}` } })).json()).id);
    await open(); await naar(page, "mail"); const rij = (id: number) => page.locator(`#messages li[data-id="${id}"]`);
    let los = () => {}; const vast = new Promise<void>((r) => { los = r; });
    await page.route(`**/api/mail/messages/${ids[0]}`, async (r) => { await vast; await r.continue(); });
    await rij(ids[0]).locator(".subj").click(); await rij(ids[1]).locator(".subj").click(); await expect(page.locator("#reader h2")).toHaveText("Bericht Twee");
    const laat = page.waitForResponse((r) => r.url().endsWith(`/api/mail/messages/${ids[0]}`)); los(); await laat;
    await expect(page.locator("#reader h2")).toHaveText("Bericht Twee"); await expect(page.locator("#messages li.active")).toHaveAttribute("data-id", String(ids[1]));

    await page.route("**/api/mail/messages?*", (r) => r.fulfill(mis)); await page.locator('#folders [data-folder="archive"]').click();
    await expect(page.locator("#messages")).toHaveText("Je cloud is even druk.Probleem kopiëren"); await expect(melding(page)).toContainText("Je cloud is even druk."); await expect(page.locator('#folders [data-folder="archive"]')).toHaveClass(/active/);
    await page.unroute("**/api/mail/messages?*"); await page.locator('#folders [data-folder="inbox"]').click(); await expect(rij(ids[1])).toBeVisible();
  });

  test("agenda: lukt de volgende maand niet, dan blijf je staan en slaat de volgende tik er geen over", async ({ page, request }) => {
    const { open } = await begin(page, request); await open(); await naar(page, "agenda"); const titel = page.locator("#calTitle"); await expect(titel).not.toBeEmpty(); const nu = (await titel.textContent())!;
    const maand = (n: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + n, 1).toLocaleDateString("nl-NL", { month: "long" }); }; expect(nu.toLowerCase()).toContain(maand(0));
    await page.route("**/api/events?*", (r) => r.fulfill(mis)); await page.locator("#calNext").click(); await expect(melding(page)).toContainText("Je cloud is even druk."); await expect(titel).toHaveText(nu);
    await page.unroute("**/api/events?*"); await page.locator("#calNext").click(); await expect(titel).toContainText(new RegExp(maand(1), "i"));
  });

  test("een blad blijft even lang als het toetsenbord opent, zodat de volgende bladzijde niets overslaat", async ({ page, request }) => {
    const { headers, open } = await begin(page, request); for (let i = 1; i <= 20; i++) await request.post("/api/bestanden/map", { headers, data: { naam: `Map ${String(i).padStart(2, "0")}` } });
    await open(); await naar(page, "bestanden"); const rijen = page.locator("#fileList .file-row"); await expect(rijen.first()).toBeVisible(); const vol = await rijen.count(); expect(vol).toBeGreaterThan(5);
    await page.locator("#filesSearch").click(); await page.setViewportSize({ width: 390, height: 480 }); await page.locator("#filesSearch").fill("map"); await expect(page.locator("#filesPager")).toContainText(`van ${Math.ceil(20 / vol)}`); await expect(rijen).toHaveCount(vol);
    await page.locator("#filesSearch").evaluate((e: HTMLElement) => e.blur()); await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#filesPager [data-blad="1"]').click(); await expect(rijen.first()).toContainText(`Map ${String(vol + 1).padStart(2, "0")}`);
  });

  test("foto's: een groot scherm loopt vol, en na een wegvallende verbinding gaat het vanzelf verder", async ({ page, request }) => {
    const { open } = await begin(page, request, { width: 2560, height: 1440 }), DAG = 864e5, vanaf = Date.UTC(2026, 5, 1); let weg = false;
    const foto = (i: number) => ({ id: 1000 - i, filename: `${i}.jpg`, mime: "image/jpeg", taken_at: vanaf - i * DAG / 40, is_video: 0, is_favorite: 0, has_thumb: 0, width: 4, height: 3 });
    await page.route("**/api/photos?*", (r) => {
      if (weg) return r.abort(); const p = new URL(r.request().url()).searchParams, van = p.has("beforeId") ? 1001 - Number(p.get("beforeId")) : 0;
      return r.fulfill({ json: Array.from({ length: Math.max(0, Math.min(Number(p.get("limit") ?? 150), 900 - van)) }, (_, i) => foto(van + i)) });
    });
    const tegels = page.locator("#photoGrid .ph"), beneden = () => page.evaluate(() => { const m = document.querySelector("main")!, t = document.querySelector<HTMLElement>("#tab-fotos")!; for (const e of [m, t, document.scrollingElement!]) e.scrollTop = e.scrollHeight; });
    await open(); await naar(page, "fotos"); await expect.poll(() => tegels.count()).toBeGreaterThan(150); await page.waitForTimeout(300); const eerst = await tegels.count();
    weg = true; await beneden(); await page.waitForTimeout(500); expect(await tegels.count()).toBe(eerst); weg = false; await expect.poll(() => tegels.count(), { timeout: 12_000 }).toBeGreaterThan(eerst);
  });
});

test("klaarzetten voor onderweg: na één nieuwe taak alleen de taken opnieuw, en de app opent van dit toestel", async ({ page, request, context }) => {
  const { headers, open } = await begin(page, request); await page.addInitScript(volgLaden); await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await open(); await klaargezet(page);
  const vragen: string[] = []; context.on("request", (r) => { if (r.serviceWorker()) vragen.push(new URL(r.url()).pathname + new URL(r.url()).search); });
  // Een scherm dat zelf niets ververst: Vandaag haalt na het inloggen nog een keer op, en op een drukke machine viel dat midden in het tellen.
  await naar(page, "instellingen/hulp"); await page.evaluate("window.stil()");
  const vul = async () => { vragen.length = 0; await page.evaluate(() => navigator.serviceWorker.controller!.postMessage({ type: "voorraad", mail: {} })); await expect.poll(() => vragen.includes("/api/stand")).toBe(true); await page.waitForTimeout(300); await klaargezet(page); return vragen.filter((v) => v !== "/api/stand"); };
  expect(await vul()).toEqual([]);
  await request.post("/api/taken", { headers, data: { titel: "Band plakken" } }); const na = await vul();
  expect(na).toContain("/api/taken?aantal=200"); expect(na.filter((v) => /events|photos|contacts|bestanden|mail\/messages|notities|wijzer/.test(v))).toEqual([]);
  // Dezelfde versie: alleen de pagina zelf komt van de cloud, de rest van de app staat hier al.
  const schil: string[] = []; page.on("response", (r) => { const pad = new URL(r.url()).pathname; if (/\.(js|css)$/.test(pad) && !r.fromServiceWorker()) schil.push(pad); }); vragen.length = 0;
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); expect(schil).toEqual([]); expect(vragen.filter((v) => /^\/(schermen|features|shared)\//.test(v))).toEqual([]);
  // Op het scherm staat of alles klaar is.
  await naar(page, "instellingen/offline"); await expect(page.locator("[data-klaar]")).toContainText("Staat klaar");
});

test("de app opnieuw openen: Vandaag haalt alles één keer op, en pas weer als er iets veranderde", async ({ page, request }) => {
  const { headers, open } = await begin(page, request); await page.addInitScript(volgLaden); await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await open(); await klaargezet(page);
  let keer = 0; page.on("request", (r) => { if (r.url().includes("/api/photos/herinneringen")) keer++; });
  await page.reload(); await expect(page.locator("#app")).toBeVisible(); await expect.poll(() => keer).toBe(1); await page.evaluate("window.stil()");
  // Weer verbinding: de app vraagt of er iets nieuws is, en dat is er niet.
  const terug = async () => { const stand = page.waitForResponse((r) => r.url().endsWith("/api/stand")); await page.evaluate(() => dispatchEvent(new Event("online"))); await stand; await page.evaluate("window.stil()"); };
  await terug(); expect(keer).toBe(1);
  await request.post("/api/taken", { headers, data: { titel: "Band plakken", datum: new Date().toLocaleDateString("sv-SE") } }); await expect.poll(() => keer).toBe(2);
});

test("een scherm uit wat op het toestel staat, omdat je cloud even haperde, wordt daarna vanzelf bijgewerkt", async ({ page, request, context }) => {
  const { headers, open } = await begin(page, request); await page.addInitScript(volgLaden); await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
  await request.post("/api/taken", { headers, data: { titel: "Al bewaard" } }); await open(); await klaargezet(page); await page.evaluate("window.stil()");
  let hapert = true, gemist = 0; await context.route("**/api/taken?*", (r) => { if (!hapert) return r.continue(); gemist++; return r.abort(); });
  // Ging op 30-12-2026 één keer mis zonder dat te zien was waarom: gebeurt het weer, dan staat hier wat de app vroeg en kreeg.
  const begonnen = Date.now(), loop: string[] = [], zeg = (wat: string) => loop.push(`${Date.now() - begonnen} ms ${wat}`), pad = (u: string) => u.replace(ADRES, "");
  context.on("request", (r) => zeg(`vraagt ${pad(r.url())}`)); context.on("requestfailed", (r) => zeg(`mislukt ${pad(r.url())}`)); context.on("response", (r) => zeg(`krijgt ${r.status()} ${pad(r.url())}`));
  await request.post("/api/taken", { headers, data: { titel: "Net erbij" } }); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  await naar(page, "taken"); const tab = page.locator("#tab-taken"); await expect(tab).toContainText("Al bewaard"); expect(gemist).toBeGreaterThan(0); await page.evaluate("window.stil()"); await expect(tab).not.toContainText("Net erbij");
  hapert = false; zeg("weer verbinding"); await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect(tab).toContainText("Net erbij").catch((e) => { throw new Error(`${e.message}\n${loop.filter((x) => x.includes("/api/") || x.includes("weer")).slice(-60).join("\n")}`); });
});

test("ook als de app net zelf aan het kijken was of er iets nieuws is", async ({ page, request, context }) => {
  const { headers, open } = await begin(page, request); await page.addInitScript(volgLaden); await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
  await request.post("/api/taken", { headers, data: { titel: "Al bewaard" } }); await open(); await klaargezet(page); await page.evaluate("window.stil()");
  let hapert = true, laat: (() => void) | null = null, wacht: Promise<void> | null = null, kijkt = false;
  await context.route("**/api/taken?*", (r) => (hapert ? r.abort() : r.continue())); await context.route("**/api/stand", async (r) => { if (wacht) { kijkt = true; await wacht; } return r.continue(); });
  await request.post("/api/taken", { headers, data: { titel: "Net erbij" } }); await page.reload(); await expect(page.locator("#app")).toBeVisible(); await page.evaluate("window.stil()");
  // De vraag of er iets nieuws is blijft hangen, en juist dan open je een scherm waarvoor je cloud niet antwoordt.
  wacht = new Promise((r) => { laat = r; }); await page.evaluate(() => dispatchEvent(new Event("online"))); await expect.poll(() => kijkt).toBe(true);
  await naar(page, "taken"); const tab = page.locator("#tab-taken"); await expect(tab).toContainText("Al bewaard"); await expect(tab).not.toContainText("Net erbij");
  wacht = null; laat!(); await page.evaluate("window.stil()"); hapert = false; await page.evaluate(() => dispatchEvent(new Event("online"))); await expect(tab).toContainText("Net erbij");
});
