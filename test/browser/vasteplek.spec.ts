import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import sharp from "sharp";
import { volgLaden } from "../helpers/kaders.js";
import { inTaal, naar, naarRust, openOp, past } from "./toestel.js";
/**
 * Links de app, rechts je cloud (keuze van Rene, 29-12-2026): zoeken, assistent, meldingen en instellingen staan in elke stijl en op elk scherm op precies dezelfde plek, en de instellingen van
 * de app waar je bent zitten achter zijn naam. Een nieuwe stijl doet hier vanzelf mee.
 */
const { SKINS } = await import("../../web/shared/stijl.js" as string) as { SKINS: Record<string, object> };
const LOS = fs.readdirSync("stijlen", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name), ALLE = [...Object.keys(SKINS), ...LOS];
const VIER = ["#zoekKnop", "#assistentKnop", "#belKnop", "#kopTandwiel"], MATEN = { telefoon: { width: 390, height: 780 }, smal: { width: 360, height: 740 }, computer: { width: 1360, height: 850 } };
const SCHERMEN = ["vandaag", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "contacten", "meer", "meer/mail", "zoeken", "assistent", "meldingen", "nodes", "instellingen", "instellingen/mailkeuzes", "instellingen/thema"];

let kop: { authorization: string }; const fouten: string[] = [];
test.beforeEach(async ({ request, page }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" }); await page.addInitScript(volgLaden);
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
});
test.afterEach(() => { expect(fouten).toEqual([]); });
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
/** Waar de vier staan, en of er echt niets overheen ligt. */
const plekken = (page: Page) => page.evaluate((vier) => vier.map((s) => { const k = document.querySelector(s)!, r = k.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return k.contains(document.elementFromPoint(x, y)) ? `${s} ${Math.round(x)},${Math.round(y)}` : `${s} is niet te raken`; }).join(" "), VIER);
/** De tekens in de kop zijn lijntjes: hoe goed je die ziet meten we aan de punten erachter. Minstens 3, zoals de norm voor een teken. */
async function flauw(page: Page) {
  const maten = await page.evaluate((vier) => { const t = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!; return [...vier, "#appMenuKnop"].map((s) => { const svg = document.querySelector(`${s} svg`)!, r = svg.getBoundingClientRect(), st = getComputedStyle(svg); t.clearRect(0, 0, 1, 1); t.fillStyle = st.color; t.fillRect(0, 0, 1, 1); const [a, b, c, d] = t.getImageData(0, 0, 1, 1).data; return { s, x: r.x, y: r.y, b: r.width, h: r.height, inkt: [a, b, c], dicht: d / 255 * Number(st.opacity) }; }); }, VIER);
  const kaal = await page.addStyleTag({ content: "svg, .health-dot, .bel-aantal { opacity: 0 !important; }" }), beeld = await page.screenshot({ scale: "css" }); await kaal.evaluate((s) => (s as HTMLElement).remove());
  const { data, info } = await sharp(beeld).blur(2).removeAlpha().raw().toBuffer({ resolveWithObject: true }), licht = (k: number[]) => { const [r, g, b] = k.map((n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  return maten.flatMap((m) => {
    let min = 21; for (let y = Math.round(m.y); y < m.y + m.h; y += 3) for (let x = Math.round(m.x); x < m.x + m.b; x += 3) { const i = (y * info.width + x) * 3, grond = [data[i], data[i + 1], data[i + 2]], [a, b] = [licht(m.inkt.map((k, n) => k * m.dicht + grond[n] * (1 - m.dicht))), licht(grond)].sort((p, q) => q - p); min = Math.min(min, (a + 0.05) / (b + 0.05)); }
    return min < 3 ? [`${m.s} ${min.toFixed(2)}`] : [];
  });
}

for (const [maat, viewport] of Object.entries(MATEN)) test(`op elk scherm staan de vier op dezelfde plek, het tandwiel is altijd de hele cloud: ${maat}`, async ({ page }) => {
  await page.setViewportSize(viewport); await openOp(page, "vandaag"); const vast = await plekken(page), mis: string[] = []; expect(vast).not.toContain("niet te raken");
  for (const scherm of SCHERMEN) {
    await naarRust(page, `#${scherm}`); const nu = await plekken(page); if (nu !== vast) mis.push(`${scherm}: ${nu}`);
    await expect(page.locator("#kopTandwiel")).toHaveAttribute("href", "#instellingen"); await expect(page.locator("#appMenuKnop")).toBeVisible(); await expect(page.locator("#aiZweef")).toBeHidden();
  }
  expect(mis, vast).toEqual([]);
});

for (const [maat, viewport] of Object.entries(MATEN).filter(([m]) => m !== "smal")) for (const helft of [0, 1]) test(`in elke stijl staan de vier op dezelfde plek en zijn ze goed te zien: ${maat} ${helft + 1}`, async ({ page, request }) => {
  test.setTimeout(150_000); await page.setViewportSize(viewport); await openOp(page, "vandaag"); const vast = await plekken(page), mis: string[] = [];
  for (const stijl of ALLE.filter((_, i) => i % 2 === helft)) for (const kleur of LOS.includes(stijl) ? ["light", "dark"] as const : ["light"] as const) {
    await request.put("/api/settings/thema", { headers: kop, data: { skin: stijl } }); await page.emulateMedia({ colorScheme: kleur }); await page.reload(); await expect(page.locator("#app")).toBeVisible();
    for (const scherm of kleur === "light" ? ["vandaag", "mail", "instellingen/mailkeuzes"] : ["vandaag"]) {
      await naarRust(page, `#${scherm}`); const nu = await plekken(page), waar = `${stijl} ${kleur} ${scherm}`; if (nu !== vast) mis.push(`${waar}: ${nu}`);
      mis.push(...(await flauw(page)).map((t) => `${waar}: ${t}`)); await foto(page, `plek-${maat}-${waar.replace(/[ /]/g, "-")}`);
    }
  }
  expect(mis, vast).toEqual([]);
});

for (const maat of ["smal", "computer"] as const) test(`achter de naam van de app: instellingen, verversen en uitleg: ${maat}`, async ({ page }) => {
  await page.setViewportSize(MATEN[maat]); await openOp(page, "mail");
  const knop = page.locator("#appMenuKnop"), menu = page.locator("#appMenu"), open = async (scherm: string) => { await naarRust(page, `#${scherm}`); await knop.click(); await expect(menu).toBeVisible(); };
  await expect(knop).toHaveAccessibleName("Menu van Mail"); await open("mail"); await expect(knop).toHaveAttribute("aria-expanded", "true"); await past(page, "menu van Mail"); await foto(page, `plek-menu-${maat}`);
  await expect(menu.locator(":is(a, button):visible")).toHaveText(["Instellingen van Mail", "Verversen", "Uitleg over Mail"]); await expect(menu.getByRole("link")).toHaveAttribute("href", /hulp-mail\.html$/);
  // Het hangt onder de naam, niet onder de knoppen rechts.
  const bij = await page.evaluate(() => { const n = document.querySelector(".kop-app")!.getBoundingClientRect(), m = document.querySelector("#appMenu")!.getBoundingClientRect(); return [m.y - n.bottom, m.x - n.x].map(Math.round); }); expect(bij[0]).toBeGreaterThanOrEqual(0); expect(bij[0]).toBeLessThan(8); expect(Math.abs(bij[1])).toBeLessThan(12);
  // Ernaast tikken sluit het, Escape ook, en dan is de naam weer aan de beurt.
  await page.mouse.click(MATEN[maat].width - 30, 600); await expect(menu).toBeHidden(); await expect(knop).toHaveAttribute("aria-expanded", "false"); expect(await page.evaluate(() => location.hash)).toBe("#mail");
  await knop.focus(); await page.keyboard.press("Enter"); await expect(menu).toBeVisible(); await page.keyboard.press("Escape"); await expect(menu).toBeHidden(); await expect(knop).toBeFocused();
  await open("mail"); await menu.getByText("Instellingen van Mail").click(); await expect(page.locator("#schermTitel")).toHaveText("Instellingen van Mail"); await page.locator("#kopTerug").click(); await expect(page.locator("#tab-mail")).toBeVisible();
  await open("mail"); await menu.getByText("Verversen").click(); await expect(menu).toBeHidden(); await expect(page.locator("#melding")).toContainText("Alles is bijgewerkt.");
  // Elke app met eigen keuzes heeft ze hier.
  for (const [scherm, rijen] of Object.entries({ vandaag: ["Vandaag inrichten", "Verversen", "Uitleg over Vandaag"], agenda: ["Instellingen van Agenda", "Verversen", "Uitleg over Agenda"], fotos: ["Instellingen van Foto's", "Verversen", "Uitleg over Foto's"], bestanden: ["Instellingen van Bestanden", "Verversen", "Uitleg over Bestanden"],
    taken: ["Instellingen van Taken", "Verversen", "Uitleg over Taken"], notities: ["Instellingen van Notities", "Verversen", "Uitleg over Notities"], contacten: ["Instellingen van Contacten", "Verversen", "Uitleg over Contacten"], meldingen: ["Meldingen instellen", "Verversen", "Uitleg over Meldingen"], assistent: ["Instellingen van de assistent", "Uitleg over Assistent"],
    meer: ["Uitleg over Meer"], "meer/mail": ["Uitleg over dit scherm"], instellingen: ["Uitleg over dit scherm"], "instellingen/thema": ["Uitleg over dit scherm"] })) { await open(scherm); await expect(menu.locator(":is(a, button):visible"), scherm).toHaveText(rijen); await page.keyboard.press("Escape"); await expect(menu).toBeHidden(); }
  await naar(page, "#instellingen"); await page.getByRole("button", { name: "Uitloggen" }).click(); await expect(page.locator("#login")).toBeVisible();
});

test("wie het menu opent voor het scherm klaar is, krijgt de instellingen er alsnog bij", async ({ page, request }) => {
  await request.put("/api/gebruik", { headers: kop, data: { soort: "zelfstandige" } }); await page.setViewportSize(MATEN.telefoon); await openOp(page, "#mail"); const menu = page.locator("#appMenu"), eerste = menu.locator(":is(a, button):visible").first();
  // Het menu staat al open als het scherm nog wisselt.
  await page.evaluate(() => { document.querySelector<HTMLElement>("#appMenuKnop")!.click(); location.hash = "#agenda"; }); await expect(eerste).toHaveText("Instellingen van Agenda"); await page.keyboard.press("Escape"); await expect(menu).toBeHidden();
  // De knop van Werk komt er soms later bij, of verdwijnt even: het menu volgt hem.
  const zet = (weg: boolean) => page.evaluate((h) => { document.querySelector<HTMLElement>("#werkKeuzes")!.hidden = h; }, weg); await naarRust(page, "#werk"); await zet(true); await page.locator("#appMenuKnop").click(); await expect(eerste).toHaveText("Verversen"); await zet(false); await expect(eerste).toHaveText("Instellingen van Werk");
});

test("de assistent opent over het scherm waar je bent, en het zwevende icoon staat uit tot je het aanzet", async ({ page }) => {
  await page.setViewportSize(MATEN.telefoon); await openOp(page, "agenda"); const paneel = page.getByRole("dialog", { name: "Assistent" }), knop = page.locator("#assistentKnop");
  await knop.click(); await expect(paneel).toBeVisible(); expect(await page.evaluate(() => location.hash)).toBe("#agenda"); await page.goBack(); await expect(paneel).toBeHidden(); await expect(page.locator("#tab-agenda")).toBeVisible();
  await naar(page, "#instellingen/assistent"); await page.locator("details.fold summary", { hasText: "Zwevend icoon" }).click(); await page.locator("#aiZwevend").check({ force: true }); await expect(page.locator("#aiZweef")).toBeVisible(); await expect(knop).toBeVisible();
  // Op de computer hangt het gesprek aan de kant van de knop, en een tweede tik sluit het.
  await page.setViewportSize(MATEN.computer); await naar(page, "#mail"); await knop.click(); await expect(paneel).toBeVisible(); expect((await paneel.boundingBox())!.y).toBeLessThan(70); await knop.click(); await expect(paneel).toBeHidden(); await expect(knop).toBeFocused();
});

test("in de zijbalk op de computer staan alleen je apps", async ({ page }) => {
  await page.setViewportSize(MATEN.computer); await openOp(page, "vandaag");
  await expect(page.locator(".tabs button:visible")).toHaveText(["Vandaag", "Mail", "Agenda", "Foto's", "Bestanden", "Taken", "Notities", "Contacten", "Meer"]); await expect(page.locator(".topbar button:visible:not(.tabs *)")).toHaveCount(1); // de versie
  const engels = await inTaal(page, "en"); await naar(engels, "#mail"); await engels.locator("#appMenuKnop").click(); await expect(engels.locator("#appMenu :is(a, button):visible")).toHaveText(["Mail settings", "Refresh", "Help with Mail"]);
});
