import { test, expect } from "@playwright/test";
import { appInstellingen } from "./toestel.js";

test("twee bedrijven naast elkaar in Werk", async ({ page, request }) => {
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/zaken-${n}.png` }); } };
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const doe = async (hoe: "post" | "put" | "patch", pad: string, data: object, omgeving?: number) => { const r = await request[hoe](pad, { headers: { ...headers, ...(omgeving ? { cookie: `omgeving=${omgeving}` } : {}) }, data }); expect(r.ok(), `${pad}: ${await r.text()}`).toBe(true); return r.json(); };
  const eigen = (naam: string) => ({ naam, straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  await doe("put", "/api/gebruik", { soort: "zelfstandige" }); const eerste = (await doe("post", "/api/omgevingen/begin", {})).lijst.find((o: { soort: string }) => o.soort === "bedrijf").id;
  await doe("put", "/api/facturen/bedrijf", eigen("Werk BV")); const bakker = await doe("post", "/api/klanten", { naam: "Bakker", plaats: "Kade 2, 3511 AA Utrecht" });
  const tweede = (await doe("post", "/api/omgevingen", { naam: "Bouwadvies", soort: "bedrijf", kleur: "#c0392b" })).id; await doe("post", "/api/omgevingen", { naam: "Maatschap", soort: "samenwerking", kleur: "#2e7d32" });
  const f = await doe("post", "/api/facturen", { klant: bakker.id }, eerste); await doe("patch", `/api/facturen/${f.id}`, { regels: [{ tekst: "Advies", aantal: 10_000, eenheid: "stuk", prijs: 100_00, btw: "hoog" }] }); await doe("post", `/api/facturen/${f.id}/definitief`, { vandaag: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }) });

  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/#werk/klanten"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const vak = page.locator("#werkVak"), balk = page.locator("#werkDelen"), d = page.locator("dialog[open]"), knop = page.locator(".bovenbalk .omg-knop"), naar = (h: string) => page.evaluate((x) => { location.hash = `werk/${x}`; }, h);
  const wissel = async (naam: string) => { await knop.click(); await foto("wissel"); await d.getByRole("button", { name: naam, exact: true }).click(); await expect(knop).toHaveText(naam); };

  // In Alles kies je bij een nieuwe klant het bedrijf, en zie je bij elke klant waar hij hoort.
  await expect(vak).toContainText("Bakker"); await page.locator("#werkNieuw").click(); await d.locator("[name=naam]").fill("Kapper"); await d.locator("[name=bedrijf]").selectOption({ label: "Bouwadvies" }); await foto("klant"); await d.locator("button.primary").click();
  await expect(page.locator("#werkTitel")).toHaveText("Kapper"); await naar("klanten"); await expect(vak.locator('.omg-stip[title="Bouwadvies"]')).toHaveCount(1); await expect(vak.locator('.omg-stip[title="Werk"]')).toHaveCount(1); await foto("klanten");
  await wissel("Bouwadvies"); await expect(vak).toContainText("Kapper"); await expect(vak).not.toContainText("Bakker"); await expect(vak.locator(".omg-stip")).toHaveCount(0);

  // Het tweede bedrijf heeft nog geen gegevens en geen facturen.
  await naar("facturen"); await expect(vak).toContainText("Vul eerst je bedrijf in"); await expect(vak).toContainText("Nog geen facturen"); await wissel("Alles"); await expect(vak.locator("#factuurLijst")).toContainText("Bakker"); await expect(vak).not.toContainText("Vul eerst je bedrijf in");

  // De btw gaat over één bedrijf: in Alles kies je er eerst een.
  await naar("geld"); await vak.getByRole("button", { name: /Btw, bank en je jaar/ }).click(); await expect(d).toContainText("Voor welk bedrijf?"); await foto("kies"); await d.getByRole("button", { name: "Werk" }).click();
  await expect(knop).toHaveText("Werk"); await expect(vak.locator("#geldLijst")).toContainText("€ 21"); await expect(vak).toContainText("Bankafschrift"); await foto("geld"); await wissel("Bouwadvies"); await expect(vak.locator("#geldLijst")).toContainText("€ 0"); await expect(vak).toContainText("Alles is betaald");
  await wissel("Alles"); await naar("btw"); await expect(vak).toContainText("Dit gaat altijd over één bedrijf"); await foto("btw"); await vak.getByRole("button", { name: "Bouwadvies" }).click(); await expect(knop).toHaveText("Bouwadvies"); await expect(vak).toContainText("Nog geen facturen in dit kwartaal.");

  // Facturen instellen: eerst het bedrijf, daarna zijn eigen gegevens.
  await wissel("Alles"); await naar("facturen"); await expect(vak.locator("#factuurLijst")).toBeVisible(); await appInstellingen(page); await d.getByRole("button", { name: "Bouwadvies" }).click(); await d.getByRole("button", { name: /Je bedrijf/ }).click();
  await expect(d.locator("[name=naam]")).toHaveValue("Bouwadvies"); await expect(d.locator("[name=iban]")).toHaveValue(""); await page.keyboard.press("Escape"); await expect(d).toHaveCount(0);

  // Een samenwerking heeft uren en ritten, geen facturen.
  await wissel("Maatschap"); await expect(balk.getByRole("button", { name: "Facturen" })).toBeHidden(); await expect(balk.getByRole("button", { name: "Uren" })).toBeVisible(); await page.locator("#werkNieuw").click(); await expect(d.locator("ul .file-row")).toHaveCount(2); await d.getByRole("button", { name: "Uren" }).click();
  await d.locator("[name=duur]").fill("2"); await d.locator("[name=klant]").selectOption({ label: "Kapper (Bouwadvies)" }); await foto("uren"); await d.locator("button.primary").click(); await naar("uren"); await expect(vak).toContainText("Kapper"); await foto("samenwerking");
  await wissel("Werk"); await naar("uren"); await expect(vak).not.toContainText("Kapper");

  // Met facturen gaat een bedrijf niet zomaar weg.
  await page.evaluate(() => { location.hash = "instellingen/omgevingen"; }); await page.locator('.settings-sec[data-sec="omgevingen"]').getByRole("button", { name: /Werk/ }).first().click(); await d.getByRole("button", { name: "Weghalen" }).click(); await d.locator("button.primary").click(); await expect(d.locator(".error")).toContainText("je eerste bedrijf"); await foto("weg");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(fouten).toEqual([]); expect(tweede).toBeGreaterThan(0);
});
