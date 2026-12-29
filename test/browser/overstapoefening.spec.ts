import { test, expect, type Page } from "@playwright/test";
import { schermen } from "../helpers/hoogte.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
// De nagebootste stand komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

const NU = Date.now(), DAG = 864e5, TOEN = { versie: "1.337", servers: 2, opslag: 3 }, PLEKKEN = ["UpCloud Frankfurt", "Hetzner Falkenstein", "Scaleway Amsterdam"];
const doel = (id: string) => ({ id, stand: "goed", gelukt: NU - 3600e3, dagen: 30, standaard: 30, eigen: false, keuzes: [30, 90], volgende: NU + DAG, plek: null, bezig: null, plekken: [{ naam: "Frankfurt · UpCloud", land: "DE", stand: "goed", gelukt: NU, at: NU, totaal: 10, mist: 0, stuk: 0, deel: 1 }] });
const KAN = { bezig: null, waarom: null, plekken: PLEKKEN, opslag: "UpCloud", prijs: 0.11, grens: 1, volgende: 0, laatst: null, gelukt: null };
const GOED = { at: NU - DAG, ok: true, detail: "", durationMs: 80 * 60_000, kosten: 0.09, toen: TOEN, opslag: { plek: "Frankfurt (UpCloud)", aanbieder: "upcloud", ms: 14 * 60_000 },
  plekken: [{ plek: PLEKKEN[0], aanbieder: "upcloud", klaar: 6 * 60_000, hoort: 0, er: 0, uit: true, slot: { na: 42_000, leidde: false } }, { plek: PLEKKEN[1], aanbieder: "hetzner", klaar: 7 * 60_000, hoort: 4, er: 4, uit: true, slot: { na: 38_000, leidde: false } }, { plek: PLEKKEN[2], aanbieder: "scaleway", klaar: 8 * 60_000, hoort: 8, er: 8 }] };
const shot = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` })); };
const past = (page: Page, waar: string) => page.locator(waar).evaluate((el) => [...el.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80)));

test("oefenen met overstappen: wat het kost, hoe ver hij is, stoppen, en wat eruit kwam", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const stand = { rij: { stand: "nooit", at: null as number | null, bezig: false }, nu: KAN as object }, gestuurd: string[] = [], later = { timeout: 15_000 };
  const loopt = (fase: string, nr: number) => { stand.rij = { ...stand.rij, bezig: true }; stand.nu = { ...KAN, waarom: "bezig", prijs: null, bezig: { fase, nr, plekken: PLEKKEN, begin: NU - 60_000, tot: NU + 7 * 3600e3, opslag: "UpCloud" } }; };
  await page.request.post("/__test/reset");
  await page.route("**/api/backuptests*", (r) => r.fulfill({ json: { cluster: true, doelen: ["compleet", "heel", "terug", "ramp"].map(doel), overstap: stand.rij, aantal: 0, mislukt: 0, leeg: 0, bezig: null, gevuld: true, tests: [] } }));
  await page.route("**/api/backuptests/overstap**", (r) => { const u = r.request().url(); if (r.request().method() === "POST") { gestuurd.push(u.split("/").at(-1)!); if (u.endsWith("/nu")) loopt("opslag", 0); else loopt("opruimen", 1); return r.fulfill({ json: { ok: true } }); } return r.fulfill({ json: stand.nu }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible(); await page.goto("/#instellingen/backuptests");
  const root = page.locator('.settings-sec[data-sec="backuptests"]'), rij = root.locator("[data-overstap]"), dlg = page.locator("#overstapDlg"), stap = dlg.locator("[data-stappen] li");
  await expect(rij).toContainText("Ook bij een andere aanbieder?"); await expect(rij).toContainText("Nog niet geoefend"); await expect(root.locator(".meer-status.ok")).toBeVisible(); expect(await schermen(page)).toBeLessThanOrEqual(1.3); await shot(page, "overstap-rij");
  await rij.click(); await expect(dlg).toContainText(/ongeveer €\s0,11\. Hij gaat langs UpCloud Frankfurt, Hetzner Falkenstein, Scaleway Amsterdam\. De opslag laat hij zelf maken bij UpCloud\./); await expect(dlg).toContainText("Je cloud begint er zelf aan zodra het kan."); expect(await past(page, "#overstapDlg")).toEqual([]); await shot(page, "overstap-venster");
  await dlg.getByRole("button", { name: "Nu oefenen" }).click(); await expect(dlg.locator('[role="status"]')).toContainText("De oefening begint zo."); await expect(stap).toHaveCount(7); await expect(stap.nth(0)).toContainText("Bezig");
  // Elke stap staat op zijn plek in de lijst, en het loopt vanzelf mee.
  loopt("wacht", 1); await expect(stap.nth(2)).toContainText("Bezig", later); await expect(stap.nth(2)).toContainText("Verdergaan bij Hetzner Falkenstein"); await expect(stap.nth(1)).toContainText("Klaar"); await shot(page, "overstap-bezig");
  loopt("slot", 1); await expect(stap.nth(3)).toContainText("Bezig", later); await expect(stap.nth(3)).toContainText("De oude bij UpCloud Frankfurt weer aan, en op slot"); loopt("uit", 1); await expect(stap.nth(4)).toContainText("Bezig", later); expect(await past(page, "#overstapDlg")).toEqual([]);
  await dlg.getByRole("button", { name: "Stoppen" }).click(); await expect(dlg.locator('[role="status"]')).toContainText("De oefening stopt."); await expect(stap.nth(6)).toContainText("Bezig"); await expect(dlg.getByRole("button", { name: "Stoppen" })).toHaveCount(0); expect(gestuurd).toEqual(["nu", "stop"]);
  // Klaar: per plek wat eruit kwam.
  stand.rij = { stand: "goed", at: GOED.at, bezig: false }; stand.nu = { ...KAN, laatst: GOED, volgende: NU + 90 * DAG }; await expect(dlg.locator('[role="status"]')).toHaveText("De oefening is klaar.", later); const l = dlg.locator("ul li");
  await expect(l.nth(0)).toContainText("Gemaakt bij Frankfurt (UpCloud), in 14 minuten."); await expect(l.nth(1)).toContainText("Toen deze weer aanging, was hij na 42 seconden op slot."); await expect(l.nth(3)).toContainText("Hier ging hij verder na 8 minuten. Alles was er."); await expect(dlg).toContainText(/Het kostte ongeveer €\s0,09\./); await expect(dlg).toContainText("De volgende oefening is rond"); expect(await past(page, "#overstapDlg")).toEqual([]); await shot(page, "overstap-goed");
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await vensterDicht(page); await expect(rij).toContainText("Goed");
  // Ging het mis, dan staat dat ook bovenaan; en kan het nu niet, dan staat erbij waarom.
  stand.rij = { stand: "mis", at: NU, bezig: false }; stand.nu = { ...KAN, waarom: "aanbieder", prijs: null, plekken: [], laatst: { ...GOED, at: NU, ok: false, detail: "in Hetzner Falkenstein waren 3 van de 4 dingen meegekomen", opslag: { ...GOED.opslag, ms: undefined, fout: "x" }, plekken: [GOED.plekken[0], { ...GOED.plekken[1], er: 3 }] } };
  await page.reload(); await expect(root.locator(".meer-status.warn")).toContainText("Bij het verdergaan bij een andere aanbieder ging er iets mis."); await rij.click(); await expect(dlg).toContainText("In Hetzner Falkenstein waren 3 van de 4 dingen meegekomen."); await expect(dlg).toContainText("Dit lukte niet bij Frankfurt (UpCloud)."); await expect(dlg).toContainText("maar er ontbrak iets: 3 van de 4"); await expect(dlg).toContainText("Koppel nog een aanbieder bij Mijn clouds"); await expect(dlg.getByRole("button", { name: "Nu oefenen" })).toBeDisabled();
  expect(errors).toEqual([]);
});
