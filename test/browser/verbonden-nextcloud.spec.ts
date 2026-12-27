import { test, expect, type Page } from "@playwright/test";
import { nepNextcloud } from "../helpers/nep-nextcloud.js";

const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
const doe = (page: Page, method: string, pad: string, body?: unknown) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p as string, { method: m as string, headers: b ? { "content-type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); if (!r.ok) throw new Error(`${p}: ${await r.text()}`); return r.json(); }, [method, pad, body] as const);
const foto = (page: Page, naam: string) => (process.env.FOTO_MAP ? page.waitForTimeout(350).then(() => page.screenshot({ path: `${process.env.FOTO_MAP}/nc-${naam}.png` })) : null);
let anna: Awaited<ReturnType<typeof nepNextcloud>>;
test.beforeAll(async () => { anna = await nepNextcloud({ map: "/nextcloud" }); }); test.afterAll(() => anna?.dicht());
test.afterEach(async ({ request }) => { await request.post("/__test/lokaal", { data: { aan: false } }); });

test("iemand met Nextcloud toevoegen, een map geven en er een terugkrijgen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await request.post("/__test/lokaal", { data: { aan: true } }); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await doe(page, "POST", "/api/login", { password: "browser-test-password" }); await doe(page, "POST", "/api/bestanden/map", { naam: "Schoolreis <b>", map: null });
  await page.goto("/#instellingen/verbonden"); await page.reload(); const s = page.locator('.settings-sec[data-sec="verbonden"]'), dlg = page.locator("#verbondenDlg"); await expect(s.locator("[data-nextcloud]")).toBeVisible(); await foto(page, "begin"); expect(await past(page)).toBe(true);
  // Een fout adres wordt uitgelegd; daarna krijg je een adres om terug te geven.
  await s.locator("[data-nextcloud]").click(); await dlg.locator("[name=adres]").fill("anna"); await dlg.getByRole("button", { name: "Toevoegen" }).click(); await expect(dlg.locator(".error")).toContainText("ziet eruit als een mailadres"); await foto(page, "adres"); expect(await past(page)).toBe(true);
  await dlg.locator("[name=adres]").fill(anna.adres); await dlg.getByRole("button", { name: "Toevoegen" }).click(); await expect(dlg).toContainText("Dit is jouw adres voor anna"); const mijn = await dlg.locator(".copyline input").inputValue(); expect(mijn).toMatch(/-[a-z2-9]{16}@/); await foto(page, "persoon"); expect(await past(page)).toBe(true);
  // Een map geven: alleen mappen in de lijst.
  await dlg.getByRole("button", { name: "Iets delen" }).click(); await expect(dlg.locator("[name=wat] option")).toHaveText(["Map: Schoolreis <b>"]); await dlg.locator("[name=role]").selectOption("write"); await foto(page, "delen"); await dlg.getByRole("button", { name: "Uitnodigen" }).click();
  await expect.poll(() => anna.staat.in.map((i) => i.naam)).toEqual(["Schoolreis <b>"]); await anna.antwoord(anna.staat.in[0], true); expect((await anna.open(anna.staat.in[0], "PUT", "Van%20Anna.txt", {}, "hoi")).status).toBe(201);
  // En er een terugkrijgen.
  const top = anna.map("Recepten <i>"); anna.zet("Soep.txt", "tomaten", top); expect((await anna.deel(top, mijn)).status).toBe(201);
  await page.reload(); await expect(s.locator("[data-nieuw]")).toContainText("Recepten <i>"); await expect(s.locator("[data-nieuw]")).toContainText("Anna de Vries wil dit met je delen"); await foto(page, "vraag"); expect(await past(page)).toBe(true); await s.getByRole("button", { name: "Aannemen" }).click(); await expect(s.locator("[data-nieuw]")).toHaveCount(0);
  await s.locator("[data-mens]").click(); await expect(dlg).toContainText("Schoolreis <b>"); await expect(dlg).toContainText("Recepten <i>"); await foto(page, "over-en-weer"); expect(await past(page)).toBe(true); await dlg.getByRole("link", { name: "Openen" }).click(); await expect(page.locator("#fileList")).toContainText("Soep.txt"); await expect(page.locator("body")).toContainText("Anna de Vries"); await foto(page, "map"); expect(await past(page)).toBe(true);
  // Bij een agenda staat iemand met Nextcloud niet in de lijst, bij een map wel.
  const mensen = await doe(page, "GET", "/api/sharing/people") as { name: string; soorten?: string[] }[]; expect(mensen.find((m) => m.name === "Anna de Vries")!.soorten).toEqual(["file"]);
  await page.goto("/#instellingen/verbonden"); await page.reload(); await s.locator("[data-mens]").click(); await dlg.getByRole("button", { name: "Verbinding verbreken" }).click(); await expect(s).toContainText("Je kent nog niemand"); await expect.poll(async () => (await anna.open({ ...anna.staat.in[0], sleutel: "x".repeat(20), owner: mijn }, "GET")).status).toBe(401); expect((await doe(page, "GET", "/api/elders") as { bronnen: unknown[] }).bronnen).toEqual([]);
  expect(errors).toEqual([]);
});
