import { test, expect } from "@playwright/test";
import { eisen, opslagEis } from "../../src/cluster/eigeneisen.js";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

test("eigen servers op de telefoon: wat je nodig hebt, een opdracht maken en zien hoe ver het is", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  let lopend: any = null, servers: any[] = [], opslag: any[] = [], opslagLopend: any = null, kopie: any = null, losgemaakt = "", gestuurd: any = null, gestopt = false;
  await page.route("**/api/cluster/eigen", (r) => r.fulfill({ json: { enabled: true, eisen: eisen(42e9, 7946), gebruikt: 42e9, adresVanzelf: false, regels: { tekst: "Wachten tot hij terug is", backupUren: 24, proefDagen: 7 }, servers, lopend, opslagEis: opslagEis(42e9), opslagMap: "/opt/eigen-opslag", opslag, opslagLopend, opslagVult: null } }));
  await page.route("**/api/security/eigen-server", (r) => {
    if (r.request().method() === "DELETE") { gestopt = true; lopend = null; return r.fulfill({ json: { ok: true } }); }
    gestuurd = r.request().postDataJSON();
    if (gestuurd.password !== "goed") return r.fulfill({ status: 400, json: { error: "Controleer je wachtwoord en tweede inlogcode" } });
    lopend = { rol: gestuurd.rol, eigennaam: gestuurd.naam, verloopt: Date.now() + 7e6, fase: "wacht", tekst: "Wachten tot je de opdracht geeft" }; return r.fulfill({ json: { ok: true, code: "ab".repeat(32) } });
  });
  await page.route("**/api/security/eigen-opslag*", (r) => {
    if (r.request().method() === "DELETE") { losgemaakt = new URL(r.request().url()).searchParams.get("id") ?? ""; opslag = []; return r.fulfill({ json: { ok: true } }); }
    kopie = r.request().postDataJSON(); opslagLopend = { eigennaam: kopie.naam, verloopt: Date.now() + 7e6, fase: "wacht", tekst: "Wachten tot je de opdracht geeft" }; return r.fulfill({ json: { ok: true, code: "cd".repeat(32) } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/eigenserver");
  const root = page.locator('.settings-sec[data-sec="eigenserver"]'), dlg = page.locator("dialog[open]");
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  await expect(root.locator("[data-rol]")).toHaveCount(4);
  await expect(root.locator("[data-rol=hoofd]")).toContainText("Minstens 2 GB geheugen en 65 GB vrije schijf"); await expect(root.locator("[data-rol=getuige]")).toContainText("Minstens 1 GB geheugen en 10 GB vrije schijf");
  expect(await page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThan(1.3); await shot("lijst");
  await root.locator("summary", { hasText: "Hoe het werkt en wat je kunt kiezen" }).click(); await expect(root).toContainText("Nu gekozen: Wachten tot hij terug is"); await shot("keuzes");
  await root.locator("summary", { hasText: "Wat elke machine nodig heeft" }).click(); await expect(root).toContainText("Intel, AMD of ARM"); await shot("nodig");
  await root.locator("summary", { hasText: "Op een Raspberry Pi" }).click(); await expect(root).toContainText("een Raspberry Pi 4 of 5 met minstens 2 GB geheugen"); await shot("raspberry");

  await root.locator("[data-rol=reserve]").click();
  const tabel = dlg.locator("table"); await expect(tabel).toContainText("65 GB"); await expect(tabel).toContainText("140 GB, SSD"); await expect(tabel).toContainText("2 kernen"); await expect(tabel).toContainText("10 Mbit/s"); await shot("reserve");
  await dlg.locator("summary", { hasText: "poorten" }).click(); await expect(dlg).toContainText("7946: contact met je andere servers"); await expect(dlg).toContainText("443: de app en de website");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dlg.locator("[name=wachtwoord]").fill("fout"); await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("Controleer je wachtwoord");
  await dlg.locator("[name=wachtwoord]").fill("goed"); await dlg.locator("button.primary").click();
  await expect(dlg.locator("[data-kopie]")).toBeVisible(); await expect(dlg.locator("input")).toHaveValue(new RegExp(`^curl -fsS4 -H 'x-code: (ab){32}' http://[^ ]+/api/aansluiten \\| sudo bash$`)); expect(gestuurd).toEqual({ rol: "reserve", naam: "Thuis", land: "NL", password: "goed", code: "" });
  await expect(dlg).toContainText("bij de beheerder van je domein"); await shot("opdracht"); await dlg.locator("[data-dicht]").click();

  // De stand loopt vanzelf mee.
  await expect(root).toContainText("Wachten tot je de opdracht geeft");
  lopend = { ...lopend, fase: "dicht", tekst: "Je cloud kan deze server niet bereiken op 203.0.113.7. Zet in je router poort 7946 open naar deze machine. Het gaat daarna vanzelf verder." };
  await expect(root).toContainText("poort 7946 open", { timeout: 15_000 }); await shot("dicht");
  lopend = null; servers = [{ id: "n-1", eigennaam: "Thuis", land: "NL", adres: "203.0.113.7", rol: "reserve", status: "ready", apparaat: "Raspberry Pi 5" }];
  await expect(root).toContainText("Doet mee", { timeout: 15_000 }); await expect(root).toContainText("Reserve · Raspberry Pi 5 · 203.0.113.7"); await expect(root.locator("[data-stop]")).toHaveCount(0); await shot("klaar");

  // Een back-up op een eigen machine of NAS.
  await root.locator("[data-rol=opslag]").click(); await expect(tabel).toContainText("75 GB"); await expect(tabel).toContainText("140 GB"); await expect(dlg).toContainText("Kopie thuis"); await shot("opslag");
  await dlg.locator("[name=naam]").fill("NAS"); await dlg.locator("[name=map]").fill("/volume1/eigen-cloud"); await dlg.locator("[name=dagen]").selectOption("90"); await dlg.locator("[name=wachtwoord]").fill("goed"); await dlg.locator("button.primary").click();
  await expect(dlg.locator("[data-kopie]")).toBeVisible(); await expect(dlg.locator("input")).toHaveValue(/\/api\/aansluiten\/opslag \| sudo bash$/); expect(kopie).toEqual({ map: "/volume1/eigen-cloud", dagen: 90, naam: "NAS", land: "NL", password: "goed", code: "" }); await dlg.locator("[data-dicht]").click();
  await expect(root.locator("[data-stopopslag]")).toBeVisible();
  opslagLopend = null; opslag = [{ id: "eigen-nas", eigennaam: "NAS", land: "NL", werkt: true, vrij: 2.4e12, versie: "1.206", dagen: 90 }];
  await expect(root.locator("[data-kopieplek]")).toContainText("2,4 TB vrij", { timeout: 15_000 }); await shot("opslag-klaar");
  await root.locator("[data-kopieplek]").click(); await expect(dlg).toContainText("Versie 1.206. Oude back-ups blijven hier 90 dagen staan."); await shot("opslag-plek");
  page.once("dialog", (x) => x.accept()); await dlg.locator("[data-haalweg]").click(); await expect(root.locator("[data-kopieplek]")).toHaveCount(0); expect(losgemaakt).toBe("eigen-nas");
  expect(gestopt).toBe(false); expect(errors).toEqual([]);
});
