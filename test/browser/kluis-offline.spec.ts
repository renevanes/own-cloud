/** De kluis in de app zonder internet. De brug van de app is nagebootst: die gaat gewoon naar de testserver, of doet of er geen verbinding is. */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { inKluis, KLUIS, kluisMaken, nepApp } from "../helpers/kluisscherm.js";
let auth: Record<string, string>;
test.beforeEach(async ({ request }) => { const { token } = await (await request.post("/__test/reset")).json(); auth = { authorization: `Bearer ${token}` }; });
const zonder = (c: BrowserContext, uit: boolean) => Promise.all(c.pages().map((p) => p.evaluate((u) => localStorage.setItem("test-geen-net", u ? "1" : ""), uit)));
const items = async (page: Page) => (await (await page.request.get("/api/kluis/items", { headers: auth })).json()).items as { id: string; versie: number; kop: string }[];
const notitie = async (page: Page, naam: string, tekst: string) => { await page.locator("#nieuw").click(); await page.locator("#n").fill(naam); await page.locator("#t").fill(tekst); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld"); await page.locator("#terug").click(); };

test("zonder internet openen, lezen, schrijven en weggooien; daarna gaat alles vanzelf naar de cloud", async ({ page, context }) => {
  await nepApp(context, auth); await kluisMaken(page, auth);
  await notitie(page, "Kluiscode", "links 3"); await notitie(page, "Weg ermee", "oud");
  await page.locator("#files").setInputFiles([{ name: "polis.txt", mimeType: "text/plain", buffer: Buffer.from("verzekerd") }]); await expect(page.locator("#bezig")).toContainText("1 bestand staat");
  await zonder(context, true); await page.reload(); await inKluis(page);
  await expect(page.locator("#net")).toContainText("Geen verbinding"); await expect(page.locator(".regel")).toHaveCount(3);
  await page.locator(".regel", { hasText: "polis.txt" }).click(); await expect(page.locator(".kijker pre")).toHaveText("verzekerd"); await page.locator("#ks").click();
  await page.locator(".regel", { hasText: "Kluiscode" }).click(); await page.locator("#t").fill("links 4"); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld"); await page.locator("#terug").click();
  await notitie(page, "Onderweg", "geschreven in de trein");
  await page.locator("#files").setInputFiles([{ name: "trein.txt", mimeType: "text/plain", buffer: Buffer.from("spoor 5") }]); await expect(page.locator("#bezig")).toContainText("1 bestand staat");
  await page.getByLabel("Meer voor Weg ermee").click(); await page.locator("[data-doe=weg]").click(); await expect(page.locator(".regel")).toHaveCount(4);
  await expect(page.locator("#net")).toContainText("wijzigingen gaan naar je cloud");
  // Ook na afsluiten staat alles er nog, en op de telefoon staat niets leesbaars.
  await page.reload(); await inKluis(page); await expect(page.locator(".regel")).toHaveCount(4); expect(await items(page)).toHaveLength(3);
  const ruw = await page.evaluate(async () => { const db: IDBDatabase = await new Promise((g) => { const r = indexedDB.open("kluis"); r.onsuccess = () => g(r.result); }); let uit = ""; for (const s of ["stand", "koppen", "delen", "wacht"]) for (const v of await new Promise<any[]>((g) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => g(r.result); })) uit += JSON.stringify(v, (_k, x) => (x instanceof Uint8Array ? new TextDecoder("latin1").decode(x) : x)); return uit; });
  expect(ruw.length).toBeGreaterThan(1000); for (const w of ["links 4", "trein", "Onderweg", "spoor", "verzekerd", KLUIS]) expect(ruw).not.toContain(w);
  await zonder(context, false); await page.evaluate(() => dispatchEvent(new Event("online"))); await expect(page.locator("#net")).toBeHidden();
  // Een ander apparaat ziet nu hetzelfde.
  const ander = await context.newPage(); await ander.addInitScript(() => { delete (window as any).EigenKluis; }); await ander.goto("/kluis/"); await inKluis(ander);
  await expect(ander.locator(".regel")).toHaveCount(4); await ander.locator(".regel", { hasText: "trein.txt" }).click(); await expect(ander.locator(".kijker pre")).toHaveText("spoor 5"); await ander.locator("#ks").click();
  await ander.locator(".regel", { hasText: "Kluiscode" }).click(); await expect(ander.locator("#t")).toHaveValue("links 4");
});

test("hier zonder internet en ook ergens anders gewijzigd: beide versies blijven", async ({ page, context }) => {
  await nepApp(context, auth); await kluisMaken(page, auth); await notitie(page, "Lijst", "een");
  const ander = await context.newPage(); await ander.addInitScript(() => { delete (window as any).EigenKluis; }); await ander.goto("/kluis/"); await inKluis(ander);
  await zonder(context, true); await page.locator(".regel").click(); await page.locator("#t").fill("van de telefoon"); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld"); await page.locator("#terug").click();
  await ander.locator(".regel").click(); await ander.locator("#t").fill("van de computer"); await expect(ander.locator("#stand")).toHaveText("Opgeslagen en versleuteld");
  await zonder(context, false); await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect(page.locator(".regel")).toHaveCount(2); await expect(page.locator(".regel", { hasText: "Lijst (kopie)" })).toBeVisible();
  await page.locator(".regel", { hasText: "Lijst (kopie)" }).click(); await expect(page.locator("#t")).toHaveValue("van de telefoon");
});

test("in een gewone browser blijft er niets achter", async ({ page, context }) => {
  await context.setExtraHTTPHeaders(auth); await kluisMaken(page, auth); await notitie(page, "Kluiscode", "links 3");
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).not.toContain("kluis");
});
