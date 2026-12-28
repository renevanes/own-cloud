import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

/** Je bedrijf inrichten, en wat daarbij hoort: veel mensen met een groep, klaarzetten voor een groep, iets van een groep delen, wanneer dicht en een groep plannen. */
const login = async (page: Page, user = "", password = "browser-test-password") => { await page.goto("/"); await page.evaluate(([u, p]) => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...(u ? { user: u } : {}), password: p }) }), [user, password]); };
const stuur = (page: Page, method: string, url: string, body: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
const beeld = async (page: Page, naam: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), naam).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/bedrijf-${naam}.png` });
};

test("een bedrijf inrichten, van de stappen tot delen namens een groep", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.stack ?? e.message)); expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 }); await login(page); await stuur(page, "PUT", "/api/gebruik", { soort: "bedrijf" });
  const tim = (await stuur(page, "POST", "/api/users", { name: "Tim", localpart: "tim", password: "tim-password" })).user.id;
  const groep = (await stuur(page, "POST", "/api/groepen", { naam: "Verkoop", soort: "team", leden: [{ id: 1, beheer: true }], delen: ["file", "tasklist"] })).id;
  await page.goto("/#instellingen/inrichtcloud"); await page.reload(); await page.locator('a[href="#instellingen/bedrijfinrichten"]:visible').click();
  const sec = page.locator('.settings-sec[data-sec="bedrijfinrichten"]'); await expect(sec).toContainText("Nog 7 stappen"); await beeld(page, "stappen");
  await sec.locator('[data-over="inloggen"]').click(); await expect(sec).toContainText("Nog 6 stappen"); await expect(sec).toContainText("Overgeslagen");

  // Veel mensen, met groep en ruimte.
  await page.goto("/#instellingen/gebruikers"); await page.locator("#userVeel").click(); const veel = page.locator("#veelDlg");
  await veel.locator("textarea").fill("Sanne; sanne; ; Verkoop; lid; 50\nBo; bo; ; Inkoop"); await veel.locator("summary").click(); await beeld(page, "veel"); await veel.locator("button.primary").click(); await expect(veel).toContainText("Er is geen groep met de naam Inkoop");
  await veel.locator("[data-terug]").click(); await veel.locator("textarea").fill("Sanne; sanne; ; Verkoop; lid; 50"); await veel.locator("button.primary").click(); await expect(veel).toContainText("Verkoop · lid · 50 GB"); await veel.locator("[data-doe]").click(); await expect(veel).toContainText("1 persoon is toegevoegd"); await veel.locator("button.primary").click();

  // Klaarzetten voor de groep: de mappen komen in de map van de groep.
  await page.goto("/#instellingen/klaarzetten"); const klaar = page.locator('.settings-sec[data-sec="klaarzetten"]'); await klaar.locator("[name=groep]").selectOption(String(groep)); await beeld(page, "voor-wie"); await klaar.locator('[data-set="kantoor"]').click();
  await expect(klaar.locator('[value="boeken"]')).toHaveCount(0); await klaar.locator("button.primary").click(); await expect(klaar).toContainText("Iedereen in de groep kan erbij");

  // Delen namens de groep, en een los bestand van jezelf.
  await page.goto("/#bestanden/gedeeld"); const lijst = page.locator("#fileList"); await expect(lijst).toContainText("Verkoop"); await lijst.locator("[data-more]").first().click(); const dlg = page.locator("dialog[open]"); await dlg.locator('[data-act="share"]').click();
  await dlg.locator("[name=member]").selectOption({ label: "Tim (tim@browser.test)" }).catch(() => dlg.locator("[name=member]").selectOption({ index: 0 })); await beeld(page, "delen"); await dlg.locator("button.primary").click(); await expect(dlg.locator(".deel-rij")).toContainText("Tim"); await dlg.locator("[data-close]").first().click();
  await vensterDicht(page); await page.goto("/#instellingen/delen"); await expect(page.locator('.settings-sec[data-sec="delen"]')).toContainText("gedeeld met Tim door Verkoop");
  await page.evaluate(async () => { const f = new FormData(); f.append("file", new Blob(["prijs"], { type: "text/plain" }), "prijs.txt"); await fetch("/api/bestanden/upload", { method: "POST", body: f }); });
  await page.goto("/#bestanden"); await page.reload(); await lijst.locator("li", { hasText: "prijs.txt" }).locator("[data-more]").click(); await dlg.locator('[data-act="share"]').click(); await dlg.locator('[data-wie="mensen"]').click(); await expect(dlg.locator("[name=member]")).toBeVisible(); await dlg.locator("[data-close]").first().click();
  await vensterDicht(page); await page.goto("/#taken"); await page.reload(); await page.locator("#taskView").selectOption({ label: await page.locator("#taskView option", { hasText: "Verkoop" }).first().innerText() }); await page.locator("#taskListEdit").click(); await dlg.locator("[data-deel]").click(); await expect(dlg.locator("[name=member]")).toBeVisible(); await dlg.locator("[data-close]").first().click();

  // Wanneer dicht: feestdagen en een eigen dag.
  await vensterDicht(page); await page.goto("/#deel/team/verlof/dicht"); const vak = page.locator('[data-deel="team"] .team-vak'), venster = page.locator("#teamVenster"); await expect(vak).toContainText("Koningsdag"); await expect(vak).not.toContainText("Bevrijdingsdag");
  await vak.locator("[data-feest]").click(); await venster.locator('[value="Bevrijdingsdag"]').check(); await beeld(page, "feestdagen"); await venster.locator("button.primary").click(); await expect(venster).toBeHidden();
  const jaar = new Date().getFullYear(); await vak.locator("[data-dag]").click(); await venster.locator("[name=dag]").fill(`${jaar}-05-11`); await venster.locator("[name=naam]").fill("Brugdag"); await venster.locator("button.primary").click(); await expect(vak).toContainText("Brugdag"); await beeld(page, "dicht");

  await stuur(page, "POST", "/api/groepen", { naam: "Bouw", soort: "team", leden: [{ id: 1 }, { id: tim }] });
  // Een moment zoeken met de hele groep in één tik.
  await page.goto("/#agenda"); await page.locator("#newEvent").click(); await page.locator("[data-moment]").click(); const samen = page.locator("dialog[open]").last(); await samen.locator("[data-team]", { hasText: "Bouw" }).click(); await expect(samen.locator(`[data-wie="${tim}"]`)).toHaveAttribute("aria-pressed", "true"); await samen.locator("[data-team]").click(); await expect(samen.locator(`[data-wie="${tim}"]`)).toHaveAttribute("aria-pressed", "false");
  await beeld(page, "moment"); expect(errors).toEqual([]);
});
