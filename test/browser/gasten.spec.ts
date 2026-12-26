import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";

const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
const doe = (page: Page, pad: string, body: unknown) => page.evaluate(async ([p, b]) => { const r = await fetch(p as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [pad, body] as const);

test("een gast uitnodigen vanuit een map, en die werkt mee op een eigen scherm", async ({ page, browser, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await doe(page, "/api/login", { password: "browser-test-password" }); const map = (await doe(page, "/api/bestanden/map", { naam: "Verbouwing" })).id, lijst = (await doe(page, "/api/taken/lijsten", { naam: "Klussen" })).id; await doe(page, "/api/taken", { titel: "Tegels <b>kiezen</b>", lijst });
  // Uitnodigen vanaf het beheerscherm, en dan delen in het gewone deelvenster.
  await page.goto("/#instellingen/gasten"); await page.reload(); await page.locator("#gastNieuw").click(); const dlg = page.locator("#gastDlg"); await dlg.locator("[name=naam]").fill("Kim <i>Klant</i>"); await dlg.locator("[name=email]").fill("kim@klant.test"); expect(await past(page)).toBe(true); await dlg.locator("button.primary").click();
  const url = await dlg.locator("input[readonly]").inputValue(); expect(await past(page)).toBe(true); await dlg.locator("[data-klaar]").click(); await expect(page.locator('.settings-sec[data-sec="gasten"]')).toContainText("nog niet binnen geweest");
  await doe(page, "/api/sharing", { kind: "file", resourceId: map, member: "kim@klant.test", role: "write" }); await doe(page, "/api/sharing", { kind: "tasklist", resourceId: lijst, member: "kim@klant.test", role: "write" });

  const ctx = await browser.newContext({ locale: "nl-NL", viewport: { width: 390, height: 780 }, baseURL: ADRES }), g = await ctx.newPage(); g.on("pageerror", (e) => errors.push(e.message)); const mis: string[] = []; g.on("response", (r) => { if (r.url().includes("/api/") && r.status() >= 400) mis.push(`${r.status()} ${r.url()}`); });
  await g.goto(url.replace(/^https?:\/\/[^/]+/, "")); await expect(g.locator("#invite")).toContainText("kim@klant.test"); for (const v of await g.locator("#invite input[type=password]").all()) await v.fill("gast-wachtwoord-1"); await g.locator("#invite button.primary, #invite button[type=submit]").first().click();
  const s = g.locator("#gast"); await expect(s).toContainText("Met jou gedeeld"); await expect(g.locator("#app")).toBeHidden(); await expect(s).toContainText("Verbouwing"); expect(await past(g)).toBe(true);
  await s.getByRole("button", { name: /Verbouwing/ }).click(); await s.locator("input[type=file]").setInputFiles({ name: "schets.txt", mimeType: "text/plain", buffer: Buffer.from("Hallo") }); await expect(s).toContainText("schets.txt"); expect(await past(g)).toBe(true);
  await s.locator("[data-terug]").click(); await s.getByRole("button", { name: /Klussen/ }).click(); await expect(s).toContainText("Tegels <b>kiezen</b>"); await s.locator("[data-taak]").click(); await g.locator("#gastDlg textarea").fill("De blauwe"); await g.locator("#gastDlg button.primary").click(); await expect(g.locator("#gastDlg")).toContainText("Kim <i>Klant</i>"); await g.locator("#gastDlg [data-dicht]").click();
  await s.locator("[data-nieuw] input").fill("Offerte sturen"); await s.locator("[data-nieuw] button").click(); await expect(s).toContainText("Offerte sturen"); await s.locator("[data-klaar]").first().check(); await expect(s.locator("details")).toContainText("Klaar"); expect(await past(g)).toBe(true);
  await g.reload(); await expect(s).toContainText("Met jou gedeeld"); expect(mis.filter((m) => !m.startsWith("401"))).toEqual([]);

  // Weghalen: de gast staat meteen buiten.
  await page.reload(); page.on("dialog", (d) => d.accept()); await page.locator("[data-gast]").click(); await dlg.locator("[data-weg]").click(); await expect(page.locator('.settings-sec[data-sec="gasten"]')).toContainText("Weggehaald"); await g.reload(); await expect(g.locator("#login")).toBeVisible();
  await ctx.close(); expect(errors).toEqual([]);
});

test("vanuit het deelvenster van een album: de gast erbij en meteen gedeeld", async ({ page, request }) => {
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.goto("/"); await doe(page, "/api/login", { password: "browser-test-password" }); await doe(page, "/api/albums", { name: "Oplevering" });
  await page.goto("/#fotos"); await page.reload(); await page.locator("#albumButton").click(); const g = page.locator("#gezinDlg"), dlg = page.locator("#gastDlg"); await g.getByText("Oplevering").click(); await page.locator('[data-album="delen"]').click(); await g.locator('[data-wie="mensen"]').click();
  await g.locator("[data-gast]").click(); await expect(dlg).toContainText("Je gast ziet alleen Oplevering"); await dlg.locator("[name=naam]").fill("Kim"); await dlg.locator("[name=email]").fill("kim@klant.test"); await dlg.locator("[name=role]").selectOption("write"); await dlg.locator("button.primary").click();
  await expect(dlg.locator("input[readonly]")).toHaveValue(/uitnodiging=/); await dlg.locator("[data-klaar]").click();
  expect(await page.evaluate(async () => (await (await fetch("/api/sharing")).json()).map((s: { kind: string; member: string; status: string; role: string }) => [s.kind, s.member, s.status, s.role]))).toEqual([["album", "Kim", "accepted", "write"]]);
});
