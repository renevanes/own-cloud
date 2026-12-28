import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

const errors: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const stuur = (page: Page, method: string, url: string, body: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
const beeld = async (page: Page, naam: string) => { expect(await past(page), naam).toBe(true); if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/team-${naam}.png` }); };

test("team: akkoord vragen vanuit Bestanden, mededeling bevestigen, verlof en in dienst", async ({ page, browser, request }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page);
  await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" }); await stuur(page, "POST", "/api/users", { name: "Sanne <b>", localpart: "sanne", password: "sanne-password", invite: false });
  await page.evaluate(async () => { const f = new FormData(); f.append("file", new Blob(["prijs 100"], { type: "text/plain" }), "offerte.txt"); const r = await fetch("/api/bestanden/upload", { method: "POST", body: f }); if (!r.ok) throw new Error(await r.text()); });

  await page.goto("/#bestanden"); await page.reload(); await page.locator("#fileList [data-more]").first().click(); await page.locator('[data-act="akkoord"]').click();
  const dlg = page.locator("#teamVenster"); await expect(dlg).toContainText("offerte.txt"); await dlg.locator("[name=wie]").check(); await dlg.locator("[name=vraag]").fill("Zo versturen?"); await beeld(page, "vragen");
  await dlg.locator("button.primary").click(); const vak = page.locator('[data-deel="team"] .team-vak'); await expect(vak).toContainText("0 van de 1 akkoord");

  await page.goto("/#deel/team/mededelingen"); await page.locator("[data-schrijf]").click(); await dlg.locator("[name=titel]").fill("Nieuwe tijden"); await dlg.locator("[name=tekst]").fill("Vanaf maandag open om acht uur."); await dlg.locator("[name=bevestig]").check();
  await beeld(page, "mededeling-nieuw"); await dlg.locator("button.primary").click(); await expect(vak).toContainText("0 van de 1 gelezen");

  const sanne = await (await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "nl-NL" })).newPage(); await login(sanne, "sanne");
  await sanne.goto("/#deel/team"); await sanne.reload(); const haar = sanne.locator('[data-deel="team"] .team-vak'), sdlg = sanne.locator("#teamVenster");
  await expect(sanne.locator(".team-tabs a b")).toHaveText(["1", "1"]); await expect(haar).toContainText("Sanne <b>"); await expect(sanne.locator("[data-lijstjes]")).toHaveCount(0); await beeld(sanne, "vandaag-collega");
  await sanne.locator(".team-tabs a", { hasText: "Akkoord" }).click(); await haar.locator("[data-open]").click(); await expect(sdlg).toContainText("Zo versturen?");
  await sdlg.locator('[data-goed=""]').click(); await expect(sdlg.locator(".error")).toContainText("wat er anders moet"); await sdlg.locator("[name=reden]").fill("Te duur"); expect((await sdlg.locator('[data-goed=""]').boundingBox())!.width).toBeGreaterThan(80); await beeld(sanne, "akkoord"); await sdlg.locator('[data-goed=""]').click();
  await expect(sdlg).toBeHidden(); await expect(haar).toContainText("Is niet akkoord");
  await sanne.locator(".team-tabs a", { hasText: "Mededelingen" }).click(); await haar.locator("[data-open]").click(); await sdlg.locator("[data-gelezen]").click(); await expect(sdlg).toBeHidden(); await expect(sanne.locator(".team-tabs a b")).toHaveCount(0);
  await sanne.locator(".team-tabs a", { hasText: "Verlof" }).click(); await sanne.locator("[data-vraag]").click(); await sdlg.locator("[name=notitie]").fill("Verhuizen"); await beeld(sanne, "aanvragen"); await sdlg.locator("button.primary").click();
  await expect(haar).toContainText("Wacht op antwoord");
  await sanne.locator("[data-vraag]").click(); await sdlg.locator("[value=ziek]").check(); await expect(sdlg.locator("[data-notitie]")).toBeHidden(); await expect(sdlg.locator("[data-uitleg]")).toContainText("Schrijf niet op wat je hebt"); await sdlg.locator("[data-dicht]").click();

  await vensterDicht(page); await page.goto("/#deel/team/verlof"); await expect(vak).toContainText("Verhuizen"); await beeld(page, "verlof"); await vak.locator("[data-ja]").click(); await expect(vak.locator("[data-ja]")).toHaveCount(0);
  await vak.locator("a", { hasText: "Dagen per persoon" }).click(); await vak.locator("[data-recht]").last().click(); await dlg.locator("[name=dagen]").fill("25"); await dlg.locator("button.primary").click(); await expect(vak).toContainText("van de 25"); await beeld(page, "tegoed");
  await vak.locator("a", { hasText: "Wie is er weg" }).click(); await expect(vak).toContainText("Sanne <b>");
  await page.locator(".team-tabs a", { hasText: "Vandaag" }).click(); await expect(vak).toContainText("1 van de 2 zijn er vandaag."); await beeld(page, "vandaag");

  await page.locator("[data-lijstjes]").click(); await dlg.locator("[data-pas]").click(); await expect(dlg.locator("[name=regels]")).toHaveValue(/-7 Contract/); await beeld(page, "lijstje"); await dlg.locator("[data-dicht]").click();
  await page.locator("[data-lijstjes]").click(); await dlg.locator("[name=naam]").fill("Bo"); await dlg.locator("[name=wie]").check(); await beeld(page, "in-dienst"); await dlg.locator("button.primary").click();
  await expect(page.locator("#taskView option:checked")).toContainText("In dienst: Bo"); await expect(page.locator("#taskList")).toContainText("Contract getekend");
  await page.goto("/#deel/team/akkoord/door"); await vak.locator("[data-open]").click(); await expect(dlg).toContainText("Te duur"); await dlg.locator("[data-kijk]").click(); await expect(page.locator("#fileViewer, dialog[open]").first()).toBeVisible();
  expect(errors).toEqual([]); await sanne.context().close();
});
