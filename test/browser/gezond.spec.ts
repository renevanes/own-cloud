import { expect, test, type Page } from "@playwright/test";
import { kluisMaken } from "../helpers/kluisscherm.js";

/** Check-in, CPAP en Slaappraat in de kluis. */
const fouten: string[] = [], gestuurd: string[] = [];
test.beforeEach(async ({ page, request }) => {
  fouten.length = gestuurd.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && /Content Security|Permissions policy/i.test(m.text())) fouten.push(m.text()); });
  page.on("request", (r) => { if (r.url().includes("/api/kluis")) gestuurd.push(r.postData() ?? ""); });
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor();
  await page.evaluate(async () => { for (const d of ["checkin", "cpap", "slaappraat"]) { const r = await fetch(`/api/uitbreidingen/${d}`, { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) }); if (!r.ok) throw new Error(String(r.status)); } });
});
test.afterEach(() => expect(fouten).toEqual([]));
const foto = (page: Page, naam: string) => (process.env.SCHERM ? page.screenshot({ path: `${process.env.SCHERM}/${naam}.png`, animations: "disabled" }) : null);
const past = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)).toBeLessThan(1.05);
const naar = async (page: Page, h: string, titel: string) => { await page.evaluate((x) => { location.hash = x; }, h); await expect(page.locator("#kluis h1")).toHaveText(titel); };

test("check-in: in één tik invullen, terugkijken, notitie erbij en een vraag met herinnering", async ({ page }) => {
  await kluisMaken(page, {}, "#checkin"); await expect(page.locator("#kluis h1")).toHaveText("Check-in"); await past(page);
  await page.getByRole("button", { name: "Goed", exact: true }).first().click(); await expect(page.locator('[data-vraag="voel"][data-waarde="4"]')).toHaveAttribute("aria-pressed", "true"); await foto(page, "checkin");
  await page.locator('[data-terug="voel"]').click(); await expect(page.locator(".gz-maand .in")).toHaveCount(1); await expect(page.locator(".gz-cijfers")).toContainText("Gemiddeld"); await past(page); await foto(page, "checkin-maand");
  await page.locator(".gz-maand .nu").click(); await page.locator("dialog textarea").fill("lekker gewandeld"); await page.getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.locator(".gz-maand .nu").click(); await expect(page.locator("dialog textarea")).toHaveValue("lekker gewandeld"); await foto(page, "checkin-dag"); await page.getByRole("button", { name: "Annuleren" }).click();
  await naar(page, "checkin/vragen", "Vragen"); await page.getByLabel("Vraag toevoegen").click(); await page.locator("dialog [name=tekst]").fill("Pijn vandaag?"); await page.locator("dialog [name=soort]").selectOption("tien"); await page.locator("dialog [name=melden]").check(); await foto(page, "checkin-vraag"); await page.getByRole("button", { name: "Opslaan" }).click();
  await expect(page.locator(".lijst")).toContainText("Pijn vandaag?"); const wekker = gestuurd.find((g) => g.includes("momenten"))!; expect(JSON.parse(wekker).momenten).toEqual([{ dagen: [1, 2, 3, 4, 5, 6, 7], maanddag: 0, tijd: "21:00" }]);
  await naar(page, "checkin", "Check-in"); await page.locator('[data-waarde="7"]').click(); await expect(page.locator('[data-waarde="7"]')).toHaveAttribute("aria-pressed", "true");
  await naar(page, "", "Kluis"); await expect(page.locator(".delen a")).toHaveCount(3); await expect(page.locator(".lijst .regel")).toHaveCount(0); await foto(page, "kluis");
  for (const g of gestuurd) for (const w of ["gewandeld", "Pijn", "voel"]) expect(g).not.toContain(w);
});

test("cpap: export van myAir erin, grafiek, en zelf een nacht invullen", async ({ page }) => {
  await kluisMaken(page, {}, "#cpap"); await expect(page.locator(".leeg")).toContainText("Nog geen nachten"); await foto(page, "cpap-leeg");
  const dag = (n: number) => new Date(Date.now() - n * 864e5).toLocaleDateString("sv-SE"), tekst = `SESSION_DATE,USAGE_HOURS,SLEEP_SCORE,LEAK_95_PERCENTILE,AHI\n${Array.from({ length: 25 }, (_, i) => `${dag(i + 2)},${6 + (i % 4) * 0.6},${80 + (i % 15)},${i % 9},${(1 + (i % 5) * 0.4).toFixed(1)}`).join("\n")}\n`;
  const kies = page.waitForEvent("filechooser"); await page.getByLabel("Export van myAir toevoegen").click(); await (await kies).setFiles({ name: "SLEEP_RECORD.csv", mimeType: "text/csv", buffer: Buffer.from(tekst) });
  await expect(page.locator(".bezig")).toHaveText("25 nachten toegevoegd."); await expect(page.locator(".gz-grafiek rect")).toHaveCount(25); await past(page); await foto(page, "cpap");
  await page.getByLabel("Nacht toevoegen").click(); await page.locator("dialog [name=u]").fill("7"); await page.locator("dialog [name=m]").fill("30"); await page.locator("dialog [name=ahi]").fill("1.5"); await page.locator("dialog [name=mask]").fill("Neusmasker"); await foto(page, "cpap-nacht"); await page.getByRole("button", { name: "Opslaan" }).click();
  await expect(page.locator(".lijst .regel").first()).toContainText("7:30 uur · AHI 1,5 · Neusmasker"); await page.getByRole("button", { name: "AHI" }).first().click(); await expect(page.locator(".gz-grafiek rect")).toHaveCount(26);
});

test("slaappraat: hoort een stem in de ruis, bewaart alleen dat stukje en speelt het af", async ({ page }) => {
  // Acht seconden ruis met een toon van twee seconden erin, steeds opnieuw.
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), n = c.sampleRate, b = c.createBuffer(1, 8 * n, n), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() - 0.5) * 0.002 + (i > 3 * n && i < 5 * n ? 0.2 * Math.sin((2 * Math.PI * 700 * i) / n) : 0); const s = c.createBufferSource(), uit = c.createMediaStreamDestination(); s.buffer = b; s.loop = true; s.connect(uit); s.start(); return uit.stream; }; });
  await kluisMaken(page, {}, "#slaappraat"); await foto(page, "slaap-leeg"); await page.getByRole("button", { name: "Luisteren" }).click();
  await expect(page.locator("#aantal")).toHaveText("Ik luister"); await expect(page.locator("#aantal")).toHaveText("Eén keer iets gehoord", { timeout: 15_000 }); await foto(page, "slaap-luistert"); await page.locator("#stop").click();
  await expect(page.locator("#kluis h1")).toContainText("Nacht van"); await expect(page.locator("[data-t]")).toHaveCount(1); await foto(page, "slaap-nacht");
  await page.locator("[data-t]").click(); await expect(page.locator(".fout")).toHaveText(""); await expect(page.locator("[data-t] .tegel")).toHaveCount(1);
  await page.getByLabel("Stukje verwijderen").click(); await expect(page.locator("[data-t]")).toHaveCount(0);
  await naar(page, "slaappraat", "Slaappraat"); await expect(page.locator(".lijst .regel")).toHaveCount(1); await naar(page, "", "Kluis"); await expect(page.locator(".lijst .regel")).toHaveCount(0);
});
