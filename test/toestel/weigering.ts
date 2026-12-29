/**
 * Een telefoon die de nieuwe versie van de app weigert omdat Google de maker niet kent (android/signing/GOOGLE.md). Android 17 kan dat antwoord naspelen
 * (`pm set-developer-verification-result`), dus dit is de echte app, met een echte uitgave van GitHub, tegen het echte Android.
 *
 *   npx tsx test/toestel/weigering.ts <app met een laag versienummer, ondertekend met de testsleutel>   (gestarte emulator met `adb root`)
 *
 * Eerst weigert het toestel: de app moet dat merken, blijven werken en zeggen wat je kunt doen. Daarna is de maker bekend: dan moet dezelfde knop
 * gewoon bijwerken. Draait in GitHub Actions (.github/workflows/app-overstap.yml).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { _android, type Page } from "@playwright/test";
import "./verbinding.js";

const [apk] = process.argv.slice(2), PKG = "nl.eigencloud.app";
const out = path.resolve("toestel-uitvoer"); fs.mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const adb = (...a: string[]) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20, timeout: 90_000 });
const sh = (cmd: string) => adb("shell", cmd).trim();
const shot = (naam: string) => fs.writeFileSync(path.join(out, `${naam}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 20_000 }));
import sharp from "sharp"; // TIJDELIJK
const kijk = async (naam: string) => console.log(`BEELD ${naam} ${(await sharp(path.join(out, `${naam}.png`)).resize(400).webp({ quality: 45 }).toBuffer()).toString("base64")}`); // TIJDELIJK
const versie = () => Number(/versionCode=(\d+)/.exec(sh(`dumpsys package ${PKG}`))?.[1]);
const voor = () => /ResumedActivity.*/.exec(sh("dumpsys activity activities"))?.[0] ?? "";
async function until<T>(wat: string, fn: () => T | Promise<T>, ms = 60_000): Promise<NonNullable<T>> {
  const eind = Date.now() + ms; let laatst: unknown;
  for (;;) {
    try { const v = await fn(); if (v) return v as NonNullable<T>; laatst = v; } catch (e) { laatst = e; }
    if (Date.now() > eind) throw new Error(`Niet gebeurd binnen ${ms / 1000} s: ${wat} (${laatst instanceof Error ? laatst.message.slice(0, 300) : JSON.stringify(laatst)})`);
    await sleep(1000);
  }
}
const klopt = (ok: unknown, wat: string) => { if (!ok) throw new Error(wat); console.log(`✓ ${wat}`); };
/** Vraagt Android toch eerst om een tik, dan geven we die. Meestal gaat het stil: een app mag zichzelf bijwerken. */
function tikBevestiging() {
  if (!/packageinstaller/i.test(voor())) return;
  const n = /<node [^>]*text="(?:Update|Bijwerken|Install)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i.exec(sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml"));
  if (n) { console.log("  Android vroeg om een tik"); sh(`input tap ${(+n[1] + +n[3]) / 2} ${(+n[2] + +n[4]) / 2}`); }
}
const open = () => sh(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${PKG}/.MainActivity`);
/** Met de terugknop, zoals iemand dat doet. (Het pictogram opent zonder cloud het startscherm opnieuw.) */
async function terug() { sh("input keyevent KEYCODE_BACK"); await until("terug in de app", () => voor().includes(PKG), 15_000); }
let page: Page;
const stand = () => page.evaluate(() => JSON.parse((window as any).EigenPhone.info()).updates.status);

try {
  adb("install", "-r", apk);
  const oud = versie();
  sh(`cmd locale set-app-locales ${PKG} --user 0 --locales nl-NL; appops set ${PKG} REQUEST_INSTALL_PACKAGES allow`);
  sh("settings put system screen_off_timeout 1800000; svc power stayon true");
  console.log(`Android ${sh("getprop ro.build.version.release")}, versie ${oud} van de app`);
  const [device] = await _android.devices();
  // Regel 3: niets doorlaten als de controle niet goed is. Antwoord 2: Google kent deze maker niet.
  console.log(sh(`pm set-developer-verification-result ${PKG} 3 2`));
  open(); page = await (await device.webView({ pkg: PKG })).page(); page.setDefaultTimeout(20_000);
  // Op wifi haalt de app hem bij het openen vanzelf op. Doet het toestel alsof het mobiele data is, dan met de knop, zoals iemand dat zelf zou doen.
  await until("de app begint aan de nieuwe versie", async () => { const s = await stand(); return s.voortgang || s.installing || s.geweigerd; }, 45_000)
    .catch(() => { console.log("  niet vanzelf begonnen; met de knop"); return page.evaluate(() => (window as any).EigenPhone.installUpdate()); });
  const s = await until("de app merkt dat het toestel weigert", async () => { const nu = await stand(); return (nu.geweigerd || nu.error) && nu; }, 240_000);
  console.log("  stand:", JSON.stringify({ ...s, currentNotes: undefined }));
  klopt(s.geweigerd === "maker", "de app weet dat Google de maker niet kent");
  klopt(/^Google houdt de nieuwe versie tegen/.test(s.error), "en zegt dat in gewone taal");
  klopt(versie() === oud && sh(`pidof ${PKG}`), "de oude versie staat er nog en werkt");

  // Wat je dan ziet, en of de knoppen echt op het goede scherm van de telefoon uitkomen.
  await page.locator("#aboutLink").click();
  await page.getByRole("button", { name: "Waarom lukt dat niet?" }).click();
  const venster = page.locator("#weigeringDlg"); await venster.waitFor(); await sleep(700); shot("1-uitleg"); await kijk("1-uitleg");
  await venster.locator("summary").click(); await venster.locator("[data-scherm=toestel]").click();
  await until("Over de telefoon", () => /settings/i.test(voor())); await sleep(1500); shot("2-over-de-telefoon"); await kijk("2-over-de-telefoon"); console.log("  ", voor()); await terug();
  sh("settings put global development_settings_enabled 1");
  await venster.locator("[data-scherm=ontwikkelaar]").click();
  await until("Opties voor ontwikkelaars", () => /settings/i.test(voor())); await sleep(1500); shot("3-ontwikkelaar"); await kijk("3-ontwikkelaar"); console.log("  ", voor()); await terug();
  klopt(await venster.isVisible(), "terug in de app staat de uitleg er nog");

  // De maker is bekend (antwoord 1): dezelfde knop werkt de app nu gewoon bij.
  console.log(sh(`pm set-developer-verification-result ${PKG} 3 1`));
  await venster.locator("[data-nu]").click();
  await until("de nieuwe versie staat erop", () => versie() > oud || (tikBevestiging(), false), 240_000);
  klopt(versie() > oud, `is de maker bekend, dan gaat bijwerken goed (nu ${versie()})`);
  open(); await sleep(4000); shot("4-bijgewerkt"); await kijk("4-bijgewerkt");
  klopt(sh(`pidof ${PKG}`) && voor().includes(PKG), "de nieuwe versie start");
  console.log("PASS weigering"); process.exit(0);
} catch (e) {
  console.log(`::error::FAIL weigering: ${(e as Error).message.replace(/\n/g, " ").slice(0, 900)}`);
  try { shot("fout"); await kijk("fout"); console.log(voor()); } catch { /* scherm bezet */ }
  try { console.log(adb("logcat", "-d", "-t", "3000").split("\n").filter((l) => /VerificationCheck|PackageInstallerSession|FATAL|AndroidRuntime/.test(l)).slice(-30).join("\n")); } catch { /* te druk */ }
  process.exit(1);
}
