import { test, expect, type Page } from "@playwright/test";
import { tweedeCloud, type Cloud } from "../helpers/tweede-cloud.js";

const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
const doe = (page: Page, method: string, pad: string, body?: unknown) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p as string, { method: m as string, headers: b ? { "content-type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); if (!r.ok) throw new Error(`${p}: ${await r.text()}`); return r.json(); }, [method, pad, body] as const);
const foto = (page: Page, naam: string) => (process.env.FOTO_MAP ? page.waitForTimeout(350).then(() => page.screenshot({ path: `${process.env.FOTO_MAP}/map-${naam}.png` })) : null);
let anna: Cloud;
test.beforeAll(async () => { anna = await tweedeCloud("Anna"); }); test.afterAll(async () => { await anna?.stop(); });
test.afterEach(async ({ request }) => { await request.post("/__test/lokaal", { data: { aan: false } }); });
const zetBijAnna = async (naam: string, inhoud: string, map: number) => { const f = new FormData(); f.append("lastModified", "1700000000000"); f.append("file", new Blob([inhoud]), naam); const r = await fetch(`${anna.adres}/api/bestanden/upload?map=${map}`, { method: "POST", headers: { authorization: `Bearer ${anna.token}` }, body: f }); if (!r.ok) throw new Error(await r.text()); };
const bijAnna = async (map: number) => ((await anna.doe("GET", `/api/bestanden?map=${map}`)).items as { naam: string }[]).map((f) => f.naam);

test("een map uit een andere cloud: aannemen, openen, er samen in werken, en een eigen map delen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await request.post("/__test/lokaal", { data: { aan: true } }); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await doe(page, "POST", "/api/login", { password: "browser-test-password" }); await doe(page, "POST", "/api/verbonden", { link: (await anna.doe("POST", "/api/verbonden/link")).url });
  const map = (await anna.doe("POST", "/api/bestanden/map", { naam: "Verbouwing <b>keuken", map: null })).id, sub = (await anna.doe("POST", "/api/bestanden/map", { naam: "Offertes", map })).id;
  await zetBijAnna("Planning.txt", "Maandag beginnen", map); await zetBijAnna("Tegels.txt", "Twaalf dozen", sub);
  const ik = (await anna.doe("GET", "/api/sharing/people"))[0].address; await anna.doe("POST", "/api/sharing", { kind: "file", resourceId: map, member: ik, role: "write" }); await anna.bij();

  // Pas na ja te zien, bij Gedeeld met mij.
  await page.goto("/#bestanden"); await page.reload(); const s = page.locator("#tab-bestanden"), dlg = page.locator("dialog.files-dlg[open]"), rijen = page.locator("#fileList"); await s.getByText("Gedeeld met mij").click();
  await expect(s).toContainText("Verbouwing <b>keuken"); await expect(s).toContainText("Anna"); await foto(page, "uitnodiging"); expect(await past(page)).toBe(true); await s.getByRole("button", { name: "Aannemen" }).click();
  await expect(async () => { await page.reload(); await expect(rijen).toContainText("van Anna · in een andere cloud", { timeout: 2500 }); }).toPass({ timeout: 20_000 }); await foto(page, "gedeeld"); expect(await past(page)).toBe(true);
  await rijen.getByText("Verbouwing <b>keuken").click(); await expect(rijen).toContainText("Planning.txt"); await expect(s).toContainText("Van Anna, in een andere cloud."); await expect(page.locator("#filesScan")).toBeHidden(); await foto(page, "map"); expect(await past(page)).toBe(true);

  // Een map maken en er iets in zetten: het staat meteen bij Anna.
  await page.locator("#filesNew").click(); await dlg.locator("input").fill("Foto's"); await dlg.locator("button.primary").click(); await expect(rijen).toContainText("Foto's"); expect(await bijAnna(map)).toContain("Foto's");
  await page.locator("#filesInput").setInputFiles([{ name: "Kleur.txt", mimeType: "text/plain", buffer: Buffer.from("Groen") }, { name: "Maten.txt", mimeType: "text/plain", buffer: Buffer.from("3 bij 4") }]);
  await expect(rijen).toContainText("Kleur.txt"); await expect(rijen).toContainText("Maten.txt"); await expect(page.locator("#filesBusy")).toContainText("2 bestanden staan nu bij Anna."); expect(await bijAnna(map)).toEqual(expect.arrayContaining(["Kleur.txt", "Maten.txt"]));
  // Een andere naam, naar een andere map, en weg.
  await page.getByLabel("Meer voor Kleur.txt").click(); await foto(page, "meer"); expect(await past(page)).toBe(true); await dlg.locator("[data-act=noem]").click(); await dlg.locator("input").fill("Kleuren.txt"); await dlg.locator("button.primary").click(); await expect(rijen).toContainText("Kleuren.txt");
  await page.getByLabel("Meer voor Kleuren.txt").click(); await dlg.locator("[data-act=zet]").click(); await expect(dlg.locator("[data-here]")).toBeDisabled(); await dlg.getByText("Offertes").click(); await expect(dlg.locator(".files-where")).toContainText("Offertes"); await foto(page, "verplaatsen"); expect(await past(page)).toBe(true); await dlg.locator("[data-here]").click();
  await expect(rijen).not.toContainText("Kleuren.txt"); expect(await bijAnna(sub)).toEqual(expect.arrayContaining(["Kleuren.txt", "Tegels.txt"]));
  await page.getByLabel("Meer voor Maten.txt").click(); await dlg.locator("[data-act=weg]").click(); await expect(rijen).not.toContainText("Maten.txt"); expect(await bijAnna(map)).not.toContain("Maten.txt");
  // Een map dieper, en terug naar Gedeeld met mij.
  await rijen.getByText("Offertes").click(); await expect(rijen).toContainText("Tegels.txt"); await foto(page, "dieper"); await rijen.getByText("Tegels.txt").click(); await expect(page.locator("dialog[open]")).toContainText("Tegels.txt"); await expect(page.locator("dialog[open]")).toContainText("Twaalf dozen"); await foto(page, "bestand"); await page.keyboard.press("Escape");

  // Een eigen map delen met Anna, vanuit het gewone deelvenster.
  const eigen = (await doe(page, "POST", "/api/bestanden/map", { naam: "Recepten", map: null })).id; await page.goto("/#bestanden"); await page.reload(); await expect(rijen).toContainText("Recepten"); await expect(rijen).not.toContainText("Verbouwing");
  await page.getByLabel("Meer voor Recepten").click(); await dlg.getByText("Delen", { exact: true }).click(); await dlg.getByText("Met iemand in je cloud of een andere cloud").click(); await expect(dlg).toContainText("Anna"); await foto(page, "delen"); expect(await past(page)).toBe(true);
  await doe(page, "POST", "/api/sharing", { kind: "file", resourceId: eigen, member: (await doe(page, "GET", "/api/sharing/people"))[0].address, role: "read" }); await expect.poll(async () => { await anna.bij(); return (await anna.doe("GET", "/api/sharing")).filter((u: { status: string }) => u.status === "invited").map((u: { name: string }) => u.name); }).toEqual(["Recepten"]);

  // Bij de persoon staat het ook, met een knop om het te openen; stoppen haalt het hier meteen weg.
  await page.goto("/#instellingen/verbonden"); await page.reload(); const mens = page.locator("#verbondenDlg"); await page.locator('.settings-sec[data-sec="verbonden"] [data-mens]').click(); await expect(mens).toContainText("Verbouwing <b>keuken"); await expect(mens).toContainText("Recepten"); await foto(page, "persoon"); expect(await past(page)).toBe(true);
  await mens.getByRole("link", { name: "Openen" }).click(); await expect(rijen).toContainText("Planning.txt");
  const [deling] = await anna.sql("SELECT id FROM resource_shares WHERE resource_id = ?", map); await anna.doe("DELETE", `/api/sharing/${deling.id}`); await anna.bij();
  await expect(async () => { await page.goto("/#bestanden/gedeeld"); await page.reload(); await expect(page.locator("#fileList")).not.toContainText("Verbouwing", { timeout: 2500 }); }).toPass({ timeout: 20_000 });
  expect(errors).toEqual([]);
});
