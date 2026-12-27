import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { tweedeCloud, type Cloud } from "../helpers/tweede-cloud.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
const doe = (page: Page, method: string, pad: string, body?: unknown) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p as string, { method: m as string, headers: b ? { "content-type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); if (!r.ok) throw new Error(`${p}: ${await r.text()}`); return r.json(); }, [method, pad, body] as const);
const foto = (page: Page, naam: string) => (process.env.FOTO_MAP ? page.waitForTimeout(350).then(() => page.screenshot({ path: `${process.env.FOTO_MAP}/album-${naam}.png` })) : null);
const plaatje = (r: number, g: number, b: number) => sharp({ create: { width: 640, height: 480, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
let anna: Cloud;
test.beforeAll(async () => { anna = await tweedeCloud("Anna"); }); test.afterAll(async () => { await anna?.stop(); });
test.afterEach(async ({ request }) => { await request.post("/__test/lokaal", { data: { aan: false } }); });

test("een album uit een andere cloud: aannemen, bekijken, er een foto in zetten en er een zelf bewaren", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await request.post("/__test/lokaal", { data: { aan: true } }); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await doe(page, "POST", "/api/login", { password: "browser-test-password" }); await doe(page, "POST", "/api/verbonden", { link: (await anna.doe("POST", "/api/verbonden/link")).url });
  const album = (await anna.doe("POST", "/api/albums", { name: "Trouwen <b>Anna" })).id;
  for (const [i, kleur] of ([[180, 60, 50], [50, 120, 180], [70, 140, 70]] as const).entries()) { const f = new FormData(); f.append("lastModified", String(Date.UTC(2026, 5, i + 1))); f.append("file", new Blob([new Uint8Array(await plaatje(...kleur))]), `Trouw ${i + 1}.jpg`); await fetch(`${anna.adres}/api/photos/upload?album=${album}`, { method: "POST", headers: { authorization: `Bearer ${anna.token}` }, body: f }); }
  const ik = (await anna.doe("GET", "/api/sharing/people"))[0].address, aantalDaar = async () => (await anna.doe("GET", `/api/photos?album=${album}`)).length; await anna.doe("POST", "/api/sharing", { kind: "album", resourceId: album, member: ik, role: "write" }); await anna.bij();

  // De uitnodiging staat boven de foto's; daarna staat het album gewoon in de rij.
  await page.goto("/#fotos"); await page.reload(); const s = page.locator("#tab-fotos"), dlg = page.locator("#gezinDlg"), raster = page.locator("#photoGrid .ph"); await expect(s).toContainText("Trouwen <b>Anna"); await foto(page, "uitnodiging"); expect(await past(page)).toBe(true); await s.getByRole("button", { name: "Aannemen" }).click();
  await expect.poll(async () => (await doe(page, "GET", "/api/verbonden/albums"))[0]?.count).toBe(3); await page.locator("#albumButton").click(); await expect(dlg).toContainText("3 foto's · Van Anna, in een andere cloud"); await foto(page, "albums"); expect(await past(page)).toBe(true);
  await dlg.getByText("Trouwen <b>Anna").click(); await expect(raster).toHaveCount(3); await expect(page.locator("#albumBar")).toContainText("Van Anna, in een andere cloud"); await expect.poll(() => raster.first().locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0); await foto(page, "album"); expect(await past(page)).toBe(true);

  // Eén foto: geen knoppen die daar niet werken, wel zelf bewaren.
  await raster.first().click(); const kijk = page.locator("#photoDlg"); await expect(page.locator("#pvBewaar")).toBeVisible(); for (const id of ["#pvFav", "#pvBewerk", "#pvDelete", "#pvAlbum"]) await expect(page.locator(id)).toBeHidden();
  await expect.poll(() => page.locator("#pvMedia img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(640); await kijk.getByRole("button", { name: "Bij mijn foto's zetten" }).click(); await expect(page.locator("#pvInfo")).toHaveText("1 foto bij je eigen foto's gezet."); await foto(page, "foto"); expect(await past(page)).toBe(true); await page.locator("#pvClose").click();
  expect((await doe(page, "GET", "/api/photos")).map((p: { filename: string }) => p.filename)).toEqual(["Trouw 3.jpg"]);

  // Meer tegelijk bewaren, en een eigen foto erin zetten.
  await page.locator("#fotoKies").click(); await page.locator("#fotoBalk [data-doe=alles]").click(); await expect(page.locator("#fotoBalk")).toContainText("3"); await foto(page, "kiezen"); await page.locator("#fotoBalk [data-doe=bewaar]").click(); await expect(page.locator("body")).toContainText("2 foto's bij je eigen foto's gezet. 1 foto had je al.");
  await page.locator("#uploadInput").setInputFiles({ name: "Van mij.jpg", mimeType: "image/jpeg", buffer: await plaatje(200, 180, 40) }); await expect(raster).toHaveCount(4); expect(await aantalDaar()).toBe(4);
  // En er weer uit: bij de eigen foto's blijft hij.
  const mijn = page.locator("#photoGrid .ph").first(); await mijn.click(); await page.locator("#pvGegevens").click(); await expect(kijk).toContainText("Van Anna, in een andere cloud."); await foto(page, "gegevens"); await kijk.getByRole("button", { name: "Uit het album halen" }).click(); await expect(raster).toHaveCount(3); expect(await aantalDaar()).toBe(3); expect(await doe(page, "GET", "/api/photos")).toHaveLength(4);
  await page.locator("#albumBar [data-album=meer]").click(); await foto(page, "meer"); await dlg.locator("[data-close]").click();

  // Vanaf Andere clouds open je het ook; niet meer delen haalt het hier weg.
  await vensterDicht(page); await page.goto("/#instellingen/verbonden"); await page.reload(); await page.locator('.settings-sec[data-sec="verbonden"] [data-mens]').click(); await page.locator("#verbondenDlg").getByRole("link", { name: "Openen" }).click(); await expect(raster).toHaveCount(3); await expect(page.locator("#albumBar")).toContainText("Trouwen <b>Anna");
  await page.locator("#albumBar [data-album=meer]").click(); await dlg.getByText("Niet meer met mij delen").click(); await expect(page.locator("#albumBar")).toBeHidden(); expect(await doe(page, "GET", "/api/verbonden/albums")).toEqual([]);
  expect(errors).toEqual([]);
});
