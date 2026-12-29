import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { ADRES } from "./adres.js";
import { appInstellingen, inTaal } from "./toestel.js";

const fouten: string[] = [];
async function login(page: Page, user?: string) {
  page.on("pageerror", (e) => fouten.push(e.message)); await page.goto("/");
  await page.evaluate(async (u) => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u ? { user: u, password: `${u}-password` } : { password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); }, user);
}
const stuur = (page: Page, method: string, url: string, body?: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, ...(b ? { headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}) }); if (!r.ok) throw new Error(`${u}: ${await r.text()}`); return r.json(); }, [method, url, body] as const);
const beeld = async (page: Page, naam: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${naam} past in de breedte`).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/rooster-${naam}.png`, animations: "disabled" });
};
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** De week na deze: dan is er niets al geweest. */
const nu = new Date().toLocaleDateString("sv-SE"), WEEK = plus(nu, 8 - (new Date(`${nu}T12:00:00Z`).getUTCDay() || 7));

async function begin(baas: Page, namen: [string, string][]) {
  await stuur(baas, "PUT", "/api/gebruik", { soort: "bedrijf" }); const ids: number[] = [];
  for (const [name, localpart] of namen) ids.push((await stuur(baas, "POST", "/api/users", { name, localpart, password: `${localpart}-password`, invite: false })).user.id); return ids;
}

test("rooster: plannen op de computer, delen, en op de telefoon zien en laten overnemen", async ({ page, browser, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 1280, height: 860 }); await login(page); const [sanne, tim] = await begin(page, [["Sanne <b>", "sanne"], ["Tim", "tim"]]);
  const telefoon = async (wie: string) => { const p = await (await browser.newContext({ baseURL: ADRES, viewport: { width: 390, height: 780 }, locale: "nl-NL", timezoneId: "Europe/Amsterdam" })).newPage(); await login(p, wie); return p; };
  const s = await telefoon("sanne"), v = await stuur(s, "POST", "/api/team/verlof", { soort: "verlof", van: plus(WEEK, 2), tot: plus(WEEK, 2) }); await stuur(page, "POST", `/api/team/verlof/${v.id}/besluit`, { goed: true });

  await page.goto(`/#deel/rooster/plan/${WEEK}`); await page.reload(); const vak = page.locator("[data-deel=rooster]"), dlg = page.locator("#roosterDlg"), raster = vak.locator(".ro-raster");
  await expect(raster.locator("tbody tr")).toHaveCount(4); await expect(raster).toContainText("Sanne <b>"); await expect(raster.locator("td.weg em")).toHaveText("Verlof");
  await raster.locator(`[data-zet="${sanne}"][data-op="${WEEK}"]`).click(); await expect(dlg.locator("[name=van]")).toHaveValue("09:00"); await dlg.locator(".ro-kies label").nth(1).click(); await dlg.locator(".ro-kies label").nth(2).click(); await dlg.locator("[name=taak]").fill("Balie"); await expect(dlg.locator(".ro-lijstlet")).toContainText("heeft dan verlof"); await beeld(page, "dienst");
  await dlg.locator("button.primary").click(); await expect(raster.locator(".ro-dienst")).toHaveCount(3); await expect(raster.locator(".ro-dienst[data-let]")).toHaveCount(1); await expect(raster.locator("tbody th", { hasText: "Sanne" })).toContainText("22,5 uur");
  // De dienst op de verlofdag gaat open, en Tim krijgt een avond en vroeg de volgende dag.
  await raster.locator(".ro-dienst[data-let]").click(); await dlg.locator("[name=wie]").selectOption(""); await dlg.locator("button.primary").click(); await expect(raster.locator("tr.open .ro-dienst")).toHaveCount(1);
  await raster.locator(`[data-zet="${tim}"][data-op="${plus(WEEK, 3)}"]`).click(); await dlg.locator("[name=van]").fill("15:00"); await dlg.locator("[name=tot]").fill("23:00"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await raster.locator(`[data-zet="${tim}"][data-op="${plus(WEEK, 4)}"]`).click(); await dlg.locator("[name=van]").fill("07:00"); await dlg.locator("[name=tot]").fill("12:00"); await expect(dlg.locator(".ro-lijstlet")).toContainText("De wet vraagt 11 uur rust"); await dlg.locator("button.primary").click(); await expect(raster.locator(".ro-dienst")).toHaveCount(5); await beeld(page, "plannen");
  await raster.locator(".ro-dienst", { hasText: "12:00" }).click(); await dlg.locator("[data-haalweg]").click(); await expect(raster.locator(".ro-dienst")).toHaveCount(4); await page.locator("#melding button").click(); await expect(raster.locator(".ro-dienst")).toHaveCount(5);
  await raster.locator(`[data-mens="${tim}"]`).click(); await dlg.locator("[name=uren]").fill("32"); await dlg.locator("button.primary").click(); await expect(raster.locator(`[data-mens="${tim}"]`)).toContainText("van 32 uur");

  // Nog niet gedeeld: dan ziet Sanne niets.
  await s.bringToFront(); await s.goto("/#deel/rooster"); await s.reload(); const haar = s.locator("[data-deel=rooster]"), sdlg = s.locator("#roosterDlg"); await expect(haar).toContainText("Je hebt nog geen diensten"); await expect(haar.locator(".ds-delen a", { hasText: "Plannen" })).toBeHidden(); await beeld(s, "leeg");
  await page.bringToFront(); await expect(vak.locator(".ro-deel")).toContainText("5 wijzigingen"); await vak.locator(".ro-deel button").click(); await expect(dlg).toContainText("De wet vraagt 11 uur rust"); await beeld(page, "delen"); await dlg.locator("button.primary").click(); await expect(page.locator("#melding")).toContainText("2 collega's krijgen bericht"); await expect(vak.locator(".ro-deel")).toHaveCount(0);

  await s.bringToFront(); await expect(haar.locator("[data-mijn]")).toHaveCount(2); await expect(haar.locator("[data-neem]")).toHaveCount(1); await expect(haar).toContainText("volgende week 15 uur"); await beeld(s, "mijn");
  await haar.locator("[data-mijn]").first().click(); await expect(sdlg).toContainText("Balie"); await beeld(s, "eigen"); await sdlg.locator("button.primary").click(); await expect(haar.locator(".ro-merk")).toHaveText("Je zoekt iemand");
  await haar.locator("[data-doe=niet]").click(); await sdlg.locator("[name=welk]").selectOption("5"); await sdlg.locator("[name=heel]").uncheck(); await sdlg.locator("button.primary").click(); await expect(sdlg.locator("[data-lijst]")).toContainText("Elke vrijdag"); await beeld(s, "niet"); await sdlg.locator("[data-close]").click();
  await haar.locator(".ds-delen a", { hasText: "Team" }).click(); await haar.locator("[data-week='7']").click(); await haar.locator(`[data-dag="${plus(WEEK, 2)}"]`).click(); await expect(haar).toContainText("Afwezig: Sanne <b>"); await expect(haar.locator(".file-list")).toContainText("Open dienst"); await beeld(s, "team");

  // Tim neemt de dienst van Sanne; de eigenaar keurt het goed.
  const t = await telefoon("tim"); await t.goto("/#deel/rooster"); await t.reload(); const zijn = t.locator("[data-deel=rooster]"); await expect(zijn.locator("[data-neem]")).toHaveCount(2); await zijn.locator("[data-neem]").first().click(); await expect(zijn.locator("[data-tochniet]")).toHaveCount(1);
  await page.bringToFront(); await expect(vak.locator(".ro-nu")).toBeVisible({ timeout: 15_000 }); await vak.locator(".ro-nu").click(); await expect(dlg).toContainText("Tim wil de dienst van Sanne <b> overnemen"); await beeld(page, "aandacht"); await dlg.locator("[data-ja]").click(); await expect(dlg).toBeHidden(); await expect(vak.locator(".ro-nu")).toHaveCount(0); await expect(raster.locator("tbody tr", { hasText: "Tim" }).locator(".ro-dienst")).toHaveCount(3);
  await t.bringToFront(); await expect(zijn.locator("[data-mijn]")).toHaveCount(3);

  // De volgende week in één keer, de uren van de maand, en de regels.
  await page.bringToFront(); await vak.locator("[data-week='7']").click(); await vak.locator("[data-doe=kopie]").click(); await dlg.locator("button.primary").click(); await expect(raster.locator(".ro-dienst")).toHaveCount(5); await vak.locator("[data-doe=uren]").click(); await expect(vak.locator(".ro-uren li")).toHaveCount(3); await beeld(page, "uren");
  await page.goto("/#deel/rooster"); await appInstellingen(page); await dlg.locator("[name=zien]").selectOption("eigen"); await beeld(page, "tandwiel"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await s.bringToFront(); await s.goto("/#deel/rooster"); await s.reload(); await expect(haar.locator("[data-mijn]")).toHaveCount(1); await expect(haar.locator(".ds-delen a", { hasText: "Team" })).toBeHidden();
  await s.context().close(); await t.context().close(); expect(fouten).toEqual([]);
});

test("rooster: plannen op een smalle telefoon, met lange namen en in het Engels", async ({ page, request }) => {
  fouten.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); const LANG = "Burgemeester van der Heijden-Oosterhuis", fout: string[] = []; await page.addInitScript(volgLaden); await page.setViewportSize({ width: 320, height: 640 }); await login(page);
  const [een, twee] = await begin(page, [[LANG, "een"], ["Tim", "twee"]]), { id: groep } = await stuur(page, "POST", "/api/groepen", { naam: LANG, soort: "team", leden: [{ id: een, beheer: true }, { id: twee }, { id: 1 }] });
  for (const [wie, dagen] of [[een, [WEEK, plus(WEEK, 1)]], [null, [WEEK]], [1, [WEEK, plus(WEEK, 1), plus(WEEK, 2)]]] as [number | null, string[]][]) await stuur(page, "POST", "/api/rooster/plan", { rooster: groep, wie, dagen, begin: 480, eind: 1260, pauze: 0, taak: `Balie bij ${LANG}`, notitie: LANG });
  await stuur(page, "POST", "/api/rooster/delen", { rooster: groep, week: WEEK }); await stuur(page, "POST", "/api/rooster/plan", { rooster: groep, wie: twee, dagen: [WEEK], begin: 1320, eind: 1800, pauze: 30 });
  for (const taal of ["nl", "en"]) {
    const p = taal === "nl" ? page : await inTaal(page, taal); if (p !== page) p.on("pageerror", (e) => fouten.push(e.message));
    const vak = p.locator("[data-deel=rooster]"), dlg = p.locator("#roosterDlg"), meetNu = async (wat: string) => { await beeld(p, `smal-${wat}`); for (const f of await p.evaluate(meet) as string[]) fout.push(`${wat}: ${f}`); };
    for (const deel of ["", `team/${WEEK}`, `plan/${WEEK}`, "uren"]) { await p.goto(`/#deel/rooster/${deel}`); await p.reload(); await expect(vak.locator(".file-list").first()).toBeVisible(); await meetNu(`${taal}-${deel.split("/")[0] || "mijn"}`); if (deel.startsWith("plan") && taal === "nl") await expect(vak.locator(".file-list li")).toHaveCount(3); }
    await p.goto(`/#deel/rooster/plan/${WEEK}`); await vak.locator("select[name=rooster]").selectOption(String(groep)); for (const knop of [".ro-erbij", "[data-dienst]", ".ro-deel button", "[data-doe=kopie]"]) { await vak.locator(knop).first().click(); await expect(dlg).toBeVisible(); if (/dienst|erbij/.test(knop)) await expect(dlg.locator(".ro-lijstlet li").first()).toBeVisible(); await meetNu(`${taal}-venster${knop.replace(/\W/g, "")}`); await dlg.locator("[data-close]").click(); await expect(dlg).toBeHidden(); }
    if (p !== page) await p.context().close();
  }
  expect(fout).toEqual([]); expect(fouten).toEqual([]);
});
