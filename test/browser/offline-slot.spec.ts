/** Wat de app op dit toestel bewaart staat op slot (web/sw-slot.js, web/shared/slotvak.js): niets leesbaar op de schijf, en niets kwijt. */
import { test, expect, type Page } from "@playwright/test";
import { klaargezet, staatEr } from "./toestel.js";
let auth: Record<string, string>;
const vandaag = (uur: number) => new Date(new Date().setHours(uur, 0, 0, 0)).getTime(), GEHEIM = /Kluiscode|links 3|Tandarts|Header safety|attacker@|Offline taak|plan\.pdf|zeer geheim plan|\/api\/|offline@/;
const klaar = klaargezet;
const sleutel = (page: Page, n: number) => page.request.post("/__test/appsleutel", { data: { sleutel: n } });
const storing = (page: Page, soort: string) => page.request.post("/__test/storing", { data: { soort } });
const taken = (page: Page) => page.evaluate(async () => (await (await fetch("/api/taken?aantal=200")).json()).items?.map((t: { titel: string }) => t.titel));
/** Alles wat er letterlijk op de schijf staat, zoals iemand het vindt die de bestanden van de browser kopieert. */
const ruw = (page: Page): Promise<string> => page.evaluate(async () => {
  const delen: string[] = [], lees = async (x: any): Promise<string> => (x instanceof Blob ? x.text() : x instanceof Uint8Array ? new TextDecoder().decode(x) : x && typeof x === "object" ? (await Promise.all(Object.entries(x).map(async ([k, v]) => `${k}=${await lees(v)}`))).join(";") : String(x));
  for (const n of await caches.keys()) if (n.startsWith("eigen-private-")) { const c = await caches.open(n); for (const k of await c.keys()) { const r = await c.match(k, { ignoreVary: true }); if (r) delen.push(new URL(k.url).pathname + new URL(k.url).search, JSON.stringify([...r.headers]), await r.text()); } }
  const db: IDBDatabase = await new Promise((g) => { const r = indexedDB.open("eigen-offline-v1"); r.onsuccess = () => g(r.result); });
  for (const t of ["queue", "meta"]) for (const x of await new Promise<any[]>((g) => { const r = db.transaction(t).objectStore(t).getAll(); r.onsuccess = () => g(r.result); })) delen.push(await lees(x));
  db.close(); return delen.join("\n");
});
const meta = (page: Page, sleutel: string) => page.evaluate(async (k) => { const db: IDBDatabase = await new Promise((g) => { const r = indexedDB.open("eigen-offline-v1"); r.onsuccess = () => g(r.result); }), r = db.transaction("meta").objectStore("meta").get(k); return new Promise((g) => { r.onsuccess = () => { db.close(); g(r.result); }; }); }, sleutel);
/** De service worker opnieuw laten beginnen, zoals de telefoon dat ook doet: alles wat hij in zijn geheugen had is dan weg. */
async function herstart(page: Page) { const cdp = await page.context().newCDPSession(page); await cdp.send("ServiceWorker.enable"); await cdp.send("ServiceWorker.stopAllWorkers"); await cdp.detach(); await page.reload(); }
async function begin(page: Page) {
  auth = { authorization: `Bearer ${(await (await page.request.post("/__test/reset")).json()).token}` };
  await page.request.post("/api/notities", { headers: auth, data: { titel: "Kluiscode", tekst: "links 3" } }); await page.request.post("/api/events", { headers: auth, data: { title: "Tandarts", start: vandaag(12), end: vandaag(23) } });
}
async function inloggen(page: Page) { await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); await klaar(page); }
const alsApp = (page: Page) => page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; });
/** Een bestand offline bewaren, zoals de knop in Bestanden dat doet. */
async function bewaarBestand(page: Page, inhoud: Buffer) {
  const [f] = await (await page.request.post("/api/bestanden/upload", { headers: auth, multipart: { file: { name: "plan.pdf", mimeType: "video/mp4", buffer: inhoud } } })).json();
  await page.evaluate(() => { location.hash = "bestanden"; }); const rij = page.locator("#tab-bestanden li", { hasText: "plan.pdf" }); await expect(rij).toBeVisible(); await rij.getByRole("button", { name: /Meer/ }).click(); await page.getByRole("button", { name: "Offline bewaren" }).click(); await expect(rij).toContainText("offline bewaard"); return f.id as number;
}
const stuk = (page: Page, id: number, bereik: string) => page.evaluate(async ([i, b]) => { const r = await fetch(`/api/bestanden/${i}/inhoud/plan.pdf`, { headers: b ? { range: b as string } : {} }), d = new Uint8Array(await r.arrayBuffer()); return { status: r.status, bereik: r.headers.get("content-range"), lengte: d.length, eerste: d[0], laatste: d[d.length - 1] }; }, [id, bereik] as const);
const MB = 1024 ** 2, groot = Buffer.alloc(2 * MB + 5000, 1); groot.write("zeer geheim plan"); groot[MB] = 77; groot[2 * MB + 4999] = 99;

test.afterEach(({ page }) => storing(page, ""));
test("niets leesbaar op de schijf, wel alles te gebruiken zonder verbinding, ook na een herstart; uitloggen gooit de sleutel weg", async ({ page }) => {
  test.setTimeout(90_000); await alsApp(page); await begin(page); await inloggen(page); const id = await bewaarBestand(page, groot);
  await storing(page, "fout"); await herstart(page); await expect(page.locator("#app")).toBeVisible(); // je cloud is weg, de app niet
  expect(await page.evaluate(async () => (await fetch("/api/taken", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ titel: "Offline taak" }) })).status)).toBe(202);
  const schijf = await ruw(page); expect(schijf.length).toBeGreaterThan(5000); expect(GEHEIM.exec(schijf)?.[0]).toBeUndefined();
  expect(await meta(page, "files")).toEqual([]); // een vorige versie van de cloud leest dit ook, en verwacht een gewone lijst
  await herstart(page); await expect(page.locator("#app")).toBeVisible(); expect(await taken(page)).toContain("Offline taak");
  expect(await stuk(page, id, "")).toMatchObject({ status: 200, lengte: groot.length, eerste: 122, laatste: 99 });
  expect(await stuk(page, id, `bytes=${MB - 1}-${MB}`)).toEqual({ status: 206, bereik: `bytes ${MB - 1}-${MB}/${groot.length}`, lengte: 2, eerste: 1, laatste: 77 });
  await storing(page, ""); await page.evaluate(() => { location.hash = "instellingen/offline"; }); await expect(page.locator("[data-slot]")).toContainText("beveiligde deel van je telefoon"); await page.locator("#syncOffline").click();
  await expect.poll(async () => (await (await page.request.get("/api/taken", { headers: auth })).json()).items.map((t: any) => t.titel)).toEqual(["Offline taak"]);
  await page.evaluate(() => { location.hash = "instellingen/versleuteling"; }); await expect(page.locator('[data-sec="versleuteling"] [data-over="offline"] .sv-merk')).toHaveText("Op slot");
  await page.evaluate(() => document.querySelector<HTMLButtonElement>("#logout")!.click()); await expect(page.locator("#loginForm")).toBeVisible(); const leeg = await ruw(page); expect(leeg).not.toContain("zout"); expect(leeg).not.toContain("geheim=");
});

test("een oudere app bewaart zonder slot; na het bijwerken gaat alles er alsnog op, ook wat nog wacht, en er gaat niets verloren", async ({ page, context }) => {
  test.setTimeout(90_000); await alsApp(page); await begin(page); await sleutel(page, 0); await inloggen(page); const id = await bewaarBestand(page, groot);
  await context.setOffline(true); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => fetch("/api/taken", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ titel: "Offline taak" }) })); expect(await ruw(page)).toMatch(/Offline taak/);
  // De app is er weer, je cloud nog niet. Eerst de storing, dan pas verbinding: anders is de taak soms al doorgegeven.
  await sleutel(page, 7); await storing(page, "fout"); await context.setOffline(false);
  try {
    await herstart(page); await expect(page.locator("#app")).toBeVisible(); await expect.poll(async () => GEHEIM.exec(await ruw(page))?.[0], { timeout: 20_000 }).toBeUndefined();
    expect(await taken(page)).toContain("Offline taak"); expect(await stuk(page, id, `bytes=${MB}-${MB}`)).toMatchObject({ status: 206, eerste: 77 }); await klaar(page);
  } finally { await storing(page, ""); }
});

test("hapert de telefoon, dan blijft alles staan voor de volgende keer; is de sleutel echt weg, dan begint de app opnieuw", async ({ page }) => {
  test.setTimeout(90_000); await alsApp(page); await begin(page); await inloggen(page);
  await sleutel(page, -1); await herstart(page); await expect(page.locator("#app")).toBeVisible(); expect(await page.evaluate(async () => (await fetch("/api/notities?aantal=200")).status)).toBe(200);
  await sleutel(page, 7); await herstart(page); await klaar(page);
  await sleutel(page, 9); await herstart(page); await expect(page.locator("#app")).toBeVisible(); await klaar(page);
});

test("in een gewone browser zegt het scherm eerlijk waar de sleutel ligt", async ({ page }) => {
  await begin(page); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "instellingen/offline"; }); await page.locator("#offlineForm button.primary").click(); await expect(page.locator("#offlineMessage")).toContainText("Ingeschakeld"); await klaar(page);
  expect(GEHEIM.exec(await ruw(page))?.[0]).toBeUndefined(); await expect(page.locator("[data-slot]")).toContainText("de sleutel ligt in dezelfde browser");
});

test("kleine dingen, zoals een route die nog loopt: een oude komt mee en gaat op slot, blijft staan als je alleen opnieuw moet inloggen, en is weg na uitloggen", async ({ page, request }) => {
  const lade = (doe: string, waarde: unknown = null) => page.evaluate(async ([d, w]) => { const l = await import("/shared/lade.js" as string); return d === "haal" ? l.haal("eigen-route-opname") : l.zet("eigen-route-opname", w); }, [doe, waarde] as const);
  await alsApp(page); await begin(page); await inloggen(page); await page.evaluate(() => localStorage.setItem("eigen-route-opname", JSON.stringify({ punten: ["Kluiscode"] })));
  expect(await lade("haal")).toEqual({ punten: ["Kluiscode"] }); expect(await page.evaluate(() => localStorage.getItem("eigen-route-opname"))).toBeNull();
  await lade("zet", { punten: ["Kluiscode", "links 3"] }); expect(GEHEIM.exec(await ruw(page))?.[0]).toBeUndefined();
  expect((await request.post("/api/security/sessions/revoke-others", { headers: auth, data: {} })).ok()).toBeTruthy(); await page.reload(); await expect(page.locator("#loginForm")).toBeVisible(); expect(await staatEr(page, /\/api\//)).toBe(false);
  await inloggen(page); expect(await lade("haal")).toEqual({ punten: ["Kluiscode", "links 3"] });
  await page.evaluate(() => document.querySelector<HTMLButtonElement>("#logout")!.click()); await expect(page.locator("#loginForm")).toBeVisible(); expect(await page.evaluate(() => caches.has("eigen-private-lade"))).toBe(false);
});

test("vragen op een nieuw toestel meer onderdelen tegelijk om de sleutel, dan krijgen ze dezelfde: anders gaat het eerste wat je bewaart nooit meer open", async ({ browser }) => {
  const context = await browser.newContext(), page = await context.newPage(); await page.goto("/");
  const sleutels = await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js"); const sw = (await navigator.serviceWorker.ready).active!;
    const vraag = () => new Promise<string>((klaar) => { const k = new MessageChannel(); k.port1.onmessage = (e) => klaar(e.data.error ?? [...new Uint8Array(e.data.value)].join()); sw.postMessage({ type: "slot-vak", naam: "eigen-private-proef", app: false }, [k.port2]); });
    return [...(await Promise.all([vraag(), vraag(), vraag()])), await vraag()];
  });
  expect(sleutels[0]!.split(",")).toHaveLength(32); expect(new Set(sleutels).size).toBe(1); await context.close();
});
