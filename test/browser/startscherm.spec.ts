import { existsSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/** Het startscherm van de Android-app (android/app/src/main/www), met een nagebootste brug naar de app. */
const ORIGIN = "https://appassets.androidplatform.net";
const PRESET = "https://cloud.voorbeeld.test";

async function start(page: Page, info: object, hash = "") {
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    // Zelfde volgorde als copyWebAssets in android/app/build.gradle.
    const file = [`android/app/src/main/www${path}`, `web-console${path}`, `web${path}`].find((f) => existsSync(f));
    return file ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  await page.addInitScript((i) => {
    const calls: unknown[][] = ((window as any).calls = []);
    const names = ["connect", "connectPreset", "ownChoice", "openConsole", "openConsoleAt", "openOnPhone", "openGmail", "retry", "forget", "bereikbaar", "checkUpdate", "installUpdate", "kastjes", "kastje"];
    (window as any).EigenPhone = Object.fromEntries(names.map((n) => [n, (...a: unknown[]) => { calls.push([n, ...a]); }]));
    (window as any).EigenPhone.info = () => JSON.stringify(i);
  }, info);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`${ORIGIN}/start.html${hash}`);
}
const calls = (page: Page) => page.evaluate(() => (window as any).calls);
const presetEvent = (page: Page, error: string) =>
  page.evaluate((e) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "preset", error: e } })), error);

test("eerste start gaat vanzelf naar de voorgekozen cloud; een fout toont de keuzes met opnieuw proberen", async ({ page }) => {
  await start(page, { preset: PRESET, presetAuto: true });
  await expect(page.locator("#connecting")).toContainText("cloud.voorbeeld.test");
  await expect(page.locator("#welcome")).toBeHidden();
  expect(await calls(page)).toEqual([["connectPreset"]]);
  await presetEvent(page, "Geen verbinding.");
  await expect(page.locator("#connecting")).toBeHidden();
  await expect(page.locator("#presetGo")).toContainText("Inloggen op cloud.voorbeeld.test");
  await expect(page.locator("#presetText")).toHaveText("Geen verbinding. Tik om het opnieuw te proberen.");
  await expect(page.locator("#setup")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)).toBeLessThan(1.3);
  await page.locator("#presetGo").click();
  await expect(page.locator("#connecting")).toBeVisible();
  expect(await calls(page)).toEqual([["connectPreset"], ["connectPreset"]]);
});

test("iets anders kiezen kan altijd en wordt onthouden", async ({ page }) => {
  await start(page, { preset: PRESET, presetAuto: true });
  await page.locator("#presetOther").click();
  await expect(page.locator("#welcome")).toBeVisible();
  await page.locator("#setup").click();
  expect(await calls(page)).toEqual([["connectPreset"], ["ownChoice"], ["ownChoice"], ["openConsoleAt", "#jij"]]);
});

test("vanuit je cloud naar de keuzes: niets gaat vanzelf, terug kan, en een andere cloud komt erbij zonder dat je iets kwijtraakt", async ({ page }) => {
  await start(page, { preset: PRESET, presetAuto: false, cloud: PRESET }, "#keuzes");
  await expect(page.locator("#setup")).toContainText("Nieuwe cloud opzetten");
  await expect(page.locator("#provider")).toBeVisible();
  await expect(page.locator("#presetGo")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)).toBeLessThan(1.3);
  await page.locator("#haveCloud").click();
  await expect(page.locator("#connect")).toBeVisible();
  expect(await calls(page)).toEqual([]);
  await page.locator("#setup").click();
  await page.locator("#provider").click();
  await page.locator("#backToCloud button").click();
  expect(await calls(page)).toEqual([["openConsoleAt", "#jij"], ["openConsoleAt", "#aanbieder"], ["retry"]]);

  // Nog niet ingelogd bij de standaardcloud: ook vanaf het inlogscherm gaat er niets vanzelf.
  await page.goto("about:blank");
  await start(page, { preset: PRESET, presetAuto: true }, "#keuzes");
  await expect(page.locator("#setup")).toBeVisible();
  await expect(page.locator("#backToCloud")).toBeHidden();
  expect(await calls(page)).toEqual([]);
});

test("terug vanaf het inlogscherm, een eigen cloud of een app zonder voorkeuze: niets gaat vanzelf", async ({ page }) => {
  await start(page, { preset: PRESET, presetAuto: false });
  await expect(page.locator("#presetGo")).toBeVisible();
  expect(await calls(page)).toEqual([]);

  await start(page, { preset: PRESET, presetAuto: false }, "#offline");
  await expect(page.locator("#presetText")).toContainText("niet bereikbaar");

  await page.goto("about:blank");
  await start(page, { preset: PRESET, presetAuto: false, cloud: "https://cloud.ander.test" }, "#offline");
  await expect(page.locator("#offline")).toBeVisible();

  await page.goto("about:blank");
  await start(page, { preset: null, presetAuto: true });
  await expect(page.locator("#haveCloud")).toContainText("Ja, verbinden");
  await expect(page.locator("#presetGo")).toBeHidden();
  expect(await calls(page)).toEqual([]);
});

test("je cloud antwoordt niet: de app kijkt zelf opnieuw, gaat vanzelf verder en kan intussen bijgewerkt worden", async ({ page }) => {
  await page.clock.install();
  await start(page, { cloud: PRESET, updates: { on: true, status: { available: "9.9" } } }, "#offline");
  const meld = (detail: object) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: d })), detail);
  const keren = async (naam: string) => (await calls(page)).filter((c: string[]) => c[0] === naam).length;
  await expect(page.locator("#offline")).toContainText("gaat de app vanzelf verder");
  expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)).toBeLessThan(1.1);
  expect(await keren("bereikbaar")).toBe(0);
  await page.clock.runFor(5_000);
  expect(await keren("bereikbaar")).toBe(1);
  await meld({ type: "bereikbaar", ok: false, internet: true });
  await expect(page.locator("#offlineStand")).toContainText("Nog geen antwoord");
  await page.clock.runFor(9_000);
  expect(await keren("bereikbaar")).toBe(1);
  await page.clock.runFor(1_000);
  expect(await keren("bereikbaar")).toBe(2);
  await meld({ type: "bereikbaar", ok: false, internet: false });
  await expect(page.locator("#offlineStand")).toHaveText("Je telefoon heeft nu geen internet.");
  expect(await keren("retry")).toBe(0);
  await page.locator("#offlineUpdate").click();
  expect(await keren("installUpdate")).toBe(1);
  await page.clock.runFor(10_000);
  await meld({ type: "bereikbaar", ok: true, internet: true });
  expect(await keren("retry")).toBe(1);
});

test("houdt Google de nieuwe versie tegen, dan staat ook op het startscherm wat je kunt doen", async ({ page }) => {
  await start(page, { version: "1.0", cloud: PRESET, updates: { on: true, status: { available: "9.9", geweigerd: "maker", error: "Google houdt de nieuwe versie tegen. Je app en je cloud blijven gewoon werken." } } }, "#over");
  await expect(page.locator("#upd")).toHaveText("Google houdt de nieuwe versie tegen. Je app en je cloud blijven gewoon werken.");
  await page.getByRole("button", { name: "Waarom lukt dat niet?" }).click();
  await expect(page.locator("#weigeringDlg")).toContainText("Haal de app niet van je telefoon"); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/geweigerd-startscherm.png` });
  await page.locator("#weigeringDlg").getByRole("button", { name: "Nu proberen" }).click(); expect(await calls(page)).toEqual([["installUpdate"]]);
  await page.goto("about:blank"); await start(page, { version: "1.0", cloud: PRESET, updates: { on: true, status: { available: "9.9" } } }, "#over");
  await expect(page.locator("#install")).toBeVisible(); await expect(page.locator("[data-weigering]").first()).toBeHidden();
});

test("een kastje thuis: de app zoekt het, jij kiest het, en is er niets te vinden dan staat er waar je op let", async ({ page }) => {
  const stuur = (detail: object) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("eigenphone", { detail: d })), detail);
  const lengte = () => page.evaluate(() => document.documentElement.scrollHeight / innerHeight), vinger = "0".repeat(64);
  await start(page, {});
  expect(await lengte()).toBeLessThan(1.3);
  await expect(page.locator("#kastje")).toContainText("met een netwerkkabel aan je router, niet op wifi");
  await page.locator("#kastje").click();
  expect(await calls(page)).toEqual([["kastjes"]]);
  await expect(page.locator("#kastjeStand")).toHaveText("Bezig met zoeken…");
  await stuur({ type: "kastje", klaar: true });
  await expect(page.locator("#kastjeStand")).toContainText("Geen kastje gevonden"); await expect(page.locator("#kastjeStand")).toContainText("Wifi werkt niet op het kastje");
  expect(await lengte()).toBeLessThan(1.3);
  await page.locator("#kastjeZoek").click();
  await stuur({ type: "kastje", kastje: { adres: "192.168.1.20", vinger, code: "AAAA AAAA" } });
  await stuur({ type: "kastje", klaar: true });
  await expect(page.locator("#kastjeStand")).toHaveText("Tik op je kastje.");
  await page.getByRole("button", { name: "Kastje op 192.168.1.20" }).click();
  expect(await calls(page)).toEqual([["kastjes"], ["kastjes"], ["ownChoice"], ["kastje", "192.168.1.20", vinger]].filter((c) => c[0] !== "ownChoice"));
  await stuur({ type: "connect", error: "Het lukte niet." });
  await expect(page.locator("#kastjeStand")).toHaveText("Het lukte niet.");
  await page.locator("#kastjeAdres").click();
  await expect(page.locator("#connect input")).toBeVisible();
  await expect(page.locator("#kastjes")).toBeHidden();

  // Onderweg is een kastje niet te bereiken. Dat is geen storing, en slapen kan het ook niet.
  await page.goto("about:blank");
  await start(page, { cloud: "http://127.0.77.1:20001", cloudNaam: "Kastje thuis", kastje: { adres: "192.168.1.20", code: "AAAA AAAA" } }, "#offline");
  await expect(page.locator("#offlineKop")).toHaveText("Je kastje is niet bereikbaar");
  await expect(page.locator("#offlineUitleg")).toContainText("Buitenshuis kun je er nog niet bij"); await expect(page.locator("#offlineUitleg")).toContainText("Wifi werkt niet op het kastje");
  await expect(page.locator("#manage")).toBeHidden();
  await expect(page.locator("#cloud")).toHaveText("Kastje thuis, 192.168.1.20");
});
