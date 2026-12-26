/** Bestanden en foto's zonder verbinding: mappen, toevoegen, hernoemen en weggooien. De rest staat in wachtrij.spec.ts. */
import { test, expect, type Page } from "@playwright/test";
import zlib from "node:zlib";
import { ADRES } from "./adres.js";
const storing = (page: Page, soort: "" | "fout") => page.request.post("/__test/storing", { data: { soort } }), naar = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
/** Een kleine png in één kleur; steeds een andere, anders is het dezelfde foto. */
function png(kleur: number) {
  const stuk = (naam: string, data: Buffer) => { const kop = Buffer.alloc(4), eind = Buffer.alloc(4), midden = Buffer.concat([Buffer.from(naam), data]); kop.writeUInt32BE(data.length); eind.writeUInt32BE(zlib.crc32(midden)); return Buffer.concat([kop, midden, eind]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), stuk("IHDR", ihdr), stuk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: 8 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(24, kleur)]))))), stuk("IEND", Buffer.alloc(0))]);
}
let auth: Record<string, string>, errors: string[];
test.beforeEach(async ({ request, page }) => {
  errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const map = async (naam: string) => (await (await request.post("/api/bestanden/map", { headers: auth, data: { naam } })).json()).id, zet = (url: string, name: string, mimeType: string, buffer: Buffer) => request.post(url, { headers: auth, multipart: { file: { name, mimeType, buffer } } });
  const huis = await map("Huis"); await map("Oud"); await zet(`/api/bestanden/upload?map=${huis}`, "lijst.txt", "text/plain", Buffer.from("een")); await zet(`/api/bestanden/upload?map=${huis}`, "weg.txt", "text/plain", Buffer.from("twee"));
  for (const k of [40, 90]) await zet("/api/photos/upload", `foto${k}.png`, "image/png", png(k));
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await page.context().addCookies([{ name: "taal", value: "nl", url: ADRES }]);
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await expect.poll(() => page.evaluate(async () => { for (const n of await caches.keys()) if ((await (await caches.open(n)).keys()).some((k) => k.url.includes("/thumb"))) return true; return false; }), { timeout: 15_000 }).toBe(true);
});
test.afterEach(async ({ page }) => { await storing(page, ""); expect(errors).toEqual([]); });
const klaar = async (page: Page) => { await storing(page, ""); await naar(page, "instellingen/offline"); await page.locator("#syncOffline").click(); await expect(page.locator("#offlineWacht")).toContainText("Alles is bijgewerkt", { timeout: 20_000 }); };

test("bestanden: bladeren, een nieuwe map met een bestand erin, hernoemen en weggooien", async ({ page, request }) => {
  const haal = async (pad: string) => (await (await request.get(pad, { headers: auth })).json()).items.map((f: any) => f.naam), rij = (t: string) => page.locator("#fileList li", { hasText: t });
  await storing(page, "fout"); await naar(page, "bestanden"); await expect(rij("Huis")).toBeVisible();
  // Zelf gemaakt en gewijzigd via dezelfde verzoeken als het scherm doet.
  const doe = (pad: string, method: string, body?: object) => page.evaluate(async ([pad, method, body]) => { const r = await fetch(pad as string, { method: method as string, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; }, [pad, method, body] as const);
  const nieuw = await doe("/api/bestanden/map", "POST", { naam: "Reis" }); expect(nieuw.status).toBe(202);
  await naar(page, `bestanden/${nieuw.id}`); await expect(page.locator("#filesTitle")).toHaveText("Reis"); await page.locator("#filesInput").setInputFiles({ name: "kaart.txt", mimeType: "text/plain", buffer: Buffer.from("noord") }); await expect(rij("kaart.txt")).toBeVisible();
  await naar(page, "bestanden"); await expect(rij("Reis")).toBeVisible(); await rij("Huis").locator("button, a").first().click(); await expect(rij("lijst.txt")).toBeVisible();
  await page.locator("#filesInput").setInputFiles({ name: "bon.txt", mimeType: "text/plain", buffer: Buffer.from("vijf euro") }); await expect(page.locator("#tab-bestanden")).toContainText("Het bestand gaat naar je cloud zodra er verbinding is."); await expect(rij("bon.txt")).toBeVisible();
  const lijst = await page.evaluate(async (naam) => (await (await fetch(`/api/bestanden?sorteer=naam&aantal=50&vanaf=0&map=${location.hash.split("/")[1]}`)).json()).items.map((f: any) => [f.naam, f.id]), "");
  const id = (n: string) => lijst.find((x: any) => x[0] === n)[1];
  expect(await page.evaluate(async (id) => { const r = await fetch(`/api/bestanden/${id}/inhoud/bon.txt`); return [await r.text(), r.headers.get("content-security-policy")?.includes("sandbox")]; }, id("bon.txt"))).toEqual(["vijf euro", true]);
  await doe(`/api/bestanden/${id("lijst.txt")}`, "PATCH", { naam: "boodschappen.txt" }); await doe(`/api/bestanden/${id("weg.txt")}`, "DELETE"); await doe(`/api/bestanden/${id("bon.txt")}`, "PATCH", { map: nieuw.id });
  await page.reload(); await expect(rij("boodschappen.txt")).toBeVisible({ timeout: 15_000 }); await expect(rij("weg.txt")).toHaveCount(0); await expect(rij("bon.txt")).toHaveCount(0);
  await klaar(page);
  const top = (await (await request.get("/api/bestanden", { headers: auth })).json()).items; expect(top.map((f: any) => f.naam)).toEqual(["Huis", "Oud", "Reis"]);
  expect(await haal(`/api/bestanden?map=${top[0].id}`)).toEqual(["boodschappen.txt"]); expect(await haal(`/api/bestanden?map=${top[2].id}`)).toEqual(["bon.txt", "kaart.txt"]);
});

test("foto's: het raster staat er, een favoriet, een foto weg en een nieuwe erbij", async ({ page, request }) => {
  await storing(page, "fout"); await naar(page, "fotos"); await expect(page.locator("#photoGrid .ph img")).toHaveCount(2);
  await page.locator("#photoGrid .ph").first().click(); await page.locator("#pvFav").click(); await page.keyboard.press("Escape"); await expect(page.locator("#photoDlg")).toBeHidden();
  const eerste = await page.evaluate(async () => (await (await fetch("/api/photos?limit=150")).json()).map((p: any) => [p.id, p.is_favorite])); expect(eerste[0][1]).toBe(1);
  await page.evaluate((id) => fetch(`/api/photos/${id}`, { method: "DELETE" }), eerste[1][0]); await page.reload(); await expect(page.locator("#photoGrid .ph")).toHaveCount(1, { timeout: 15_000 });
  await page.locator("#uploadInput").setInputFiles({ name: "strand.png", mimeType: "image/png", buffer: png(200) }); await expect(page.locator("#uploadStatus")).toContainText("Eén foto gaat naar je cloud zodra er verbinding is.");
  await expect(page.locator("#offlineBanner")).toContainText("wachten op verbinding"); await klaar(page);
  const fotos = await (await request.get("/api/photos", { headers: auth })).json(); expect(fotos.map((p: any) => [p.filename, p.is_favorite]).sort()).toEqual([[fotos.find((p: any) => p.id === eerste[0][0]).filename, 1], ["strand.png", 0]]);
});
