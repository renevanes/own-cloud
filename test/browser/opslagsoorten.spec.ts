import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

test("soorten opslag op de telefoon: per soort kiezen, prijzen, uitleg, schakelaars, en een map vastzetten", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  const keuze: any = { fotos: { wijze: "profiel", dagen: 90 }, mail: { wijze: "profiel", dagen: 90 }, bestanden: { wijze: "profiel", dagen: 90 } }, opties: any = { slim: true, oud: true, inpakken: true, koppelen: true, opslagInpakken: false }, log: any[] = [], nul = { gewoon: 0, zuinig: 0, archief: 0 };
  await page.route(/\/api\/cluster\/opslagsoorten(\/opties)?$/, (r) => {
    const q = r.request(), b = q.method() === "PUT" ? q.postDataJSON() : null;
    if (q.url().endsWith("opties")) { Object.assign(opties, b); log.unshift({ at: Date.now(), door: "Rene", wat: Object.keys(b)[0], naar: Object.values(b)[0] ? "aan" : "uit" }); return r.fulfill({ json: { ok: true } }); }
    if (b) { for (const k in b) if (b[k].wijze !== keuze[k].wijze) log.unshift({ at: Date.now(), door: "Rene", wat: k, naar: `${b[k].wijze}:${b[k].dagen}` }); Object.assign(keuze, b); return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { enabled: true, opties, log, dagen: [30, 90, 365], profiel: "Goede balans", eenKopie: false, werkopslag: false, gemeten: 214, klein: 0, vast: [], vanzelf: { stand: "aan", vanaf: 1, bezig: true, telt: false, kan: true, reden: null },
      soorten: Object.keys(keuze).map((id) => ({ id, ...keuze[id], geldt: { dagen: 90, backup: "zuinig" }, wacht: { gewoon: 90, groot: 45, soms: 180, vaak: 360 } })), wijzen: { profiel: { lagen: [], scheelt: 0.85 }, snel: { lagen: [], scheelt: 0 }, goedkoop: { lagen: [], scheelt: 1.7 }, archief: { lagen: [], scheelt: 2.2 } },
      opslagen: [{ naam: "scaleway-fr-par", doel: "backup", bedrijf: "Scaleway", plek: "Parijs", stap: null, prijs: { gewoon: 0.01606, zuinig: 0.00752, archief: 0.00254 }, heeft: { zuinig: true, archief: true } }, { naam: "upcloud-kopie", doel: "backup", bedrijf: "UpCloud", plek: "Helsinki", stap: { gb: 250, price: 5 }, prijs: { gewoon: null, zuinig: null, archief: null }, heeft: { zuinig: false, archief: false } }],
      stand: { at: 1, server: { bytes: 4.2e9, aantal: 312 }, opslag: [{ naam: "scaleway-fr-par", doel: "backup", bytes: { gewoon: 2e9, zuinig: 9e9, archief: 0 }, kosten: 0.1, zonder: 0.18, soorten: { fotos: { ...nul, zuinig: 9e9 }, mail: { ...nul, gewoon: 1e9 }, bestanden: { ...nul, gewoon: 1e9 } } }] } } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/bewaren"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/opslagsoorten"]').click();
  const root = page.locator('.settings-sec[data-sec="opslagsoorten"]'), dlg = page.locator("dialog[open]"), blok = (naam: string) => root.locator("summary", { hasText: naam }).click();
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  const hoog = () => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);
  await expect(root.locator("[data-soort]")).toHaveCount(3); await expect(root.locator('[data-soort="fotos"]')).toContainText("9 GB"); expect(await hoog()).toBeLessThan(1.3); await shot("soorten");

  await root.locator('[data-soort="fotos"]').click(); await expect(dlg).toContainText("€ 2,20"); await expect(dlg.locator("[data-na]")).toBeHidden();
  await dlg.locator('input[value="archief"]').check(); await dlg.locator("select").selectOption("365"); await shot("kiezen"); await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0);
  expect(keuze.fotos).toEqual({ wijze: "archief", dagen: 365 }); expect(keuze.mail.wijze).toBe("profiel"); await expect(root.locator('[data-soort="fotos"]')).toContainText("Archief, na 1 jaar");
  await blok("Prijzen"); await expect(root).toContainText("€ 0,25"); await expect(root).toContainText("€ 5,00 per 250 GB"); await expect.poll(hoog).toBeLessThan(1.4); await shot("prijzen");
  await blok("Waar het nu staat"); await expect(root).toContainText("alleen back-ups"); await shot("stand");
  await blok("Hoe het werkt"); await expect(root).toContainText("vanaf 10 dagen na 360 dagen"); await expect.poll(hoog).toBeLessThan(1.4); await shot("uitleg");
  await blok("Slim bewaren"); page.once("dialog", (d) => void d.dismiss()); await root.locator("input[name=opslagInpakken]").click(); await expect(root.locator("input[name=opslagInpakken]")).not.toBeChecked(); expect(opties.opslagInpakken).toBe(false);
  await root.locator("input[name=koppelen]").uncheck(); await expect.poll(() => opties.koppelen).toBe(false); await shot("slim");
  await blok("Wat er veranderd is"); await expect(root).toContainText("Dubbele inhoud één keer bewaren: uit"); await expect(root).toContainText("Foto's en video's: Archief, na 1 jaar"); await shot("veranderd");

  // Bij een map zelf kiezen, op de echte server.
  await page.evaluate(() => fetch("/api/bestanden/map", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ naam: "Vakantie" }) })); await page.goto("/#bestanden");
  const meer = async () => { await page.locator("#tab-bestanden li", { hasText: "Vakantie" }).locator("button").last().click(); await dlg.locator('[data-act="plek"]').click(); await expect(dlg).toContainText("Waar het bewaard wordt"); };
  await meer(); await dlg.locator('input[value="goedkoop"]').check(); await shot("map"); await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0);
  await meer(); await expect(dlg.locator('input[value="goedkoop"]')).toBeChecked();
  expect(errors).toEqual([]);
});
