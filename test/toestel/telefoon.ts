/**
 * De echte app op een echt Android-systeem (emulator) tegen de echte cloud-code: wat geen enkele andere test ziet, zoals
 * toestemmingen, de agenda en contacten van de telefoon, achtergrondtaken en meldingen.
 *
 *   gradle :app:assembleDebug (in android/), een gestarte emulator met `adb root`, en dan: npx tsx test/toestel/telefoon.ts <apk> [ntfy.apk]
 *
 * In drie delen naast elkaar, elk op een eigen toestel: TOESTEL_DEEL=1, 2 of 3 (zonder: alles achter elkaar). `voor(…)` zegt bij
 * welk deel de onderdelen eronder horen; wat op elkaar voortbouwt staat in hetzelfde deel.
 * Zet een nieuw onderdeel in het deel dat het eerst klaar is: het langste deel bepaalt hoelang een voorstel wacht. De seconden staan in het logboek achter elk onderdeel.
 *
 * Draait in GitHub Actions (.github/workflows/toestel.yml). Elk onderdeel staat los: gaat er één mis, dan gaan de andere door.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { _android, type AndroidDevice, type Dialog, type Page } from "@playwright/test";
import "./verbinding.js";

const [apk, ntfy] = process.argv.slice(2);
const PKG = "nl.eigencloud.app", PORT = 4137, BASE = `http://localhost:${PORT}`, PASSWORD = "toestel-wachtwoord-123";
const out = path.resolve("toestel-uitvoer"); fs.mkdirSync(out, { recursive: true });
const data = fs.mkdtempSync(path.join(os.tmpdir(), "toestel-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ───────── adb ─────────
const adb = (...a: string[]) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20, timeout: 90_000 });
/** Eén opdracht in de shell van de telefoon (die splitst zelf op spaties; tekst tussen enkele aanhalingstekens). */
const sh = (cmd: string) => adb("shell", cmd).trim();
const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
async function until<T>(what: string, fn: () => T | Promise<T>, ms = 60_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms; let last: unknown;
  for (;;) {
    try { const v = await fn(); if (v) return v as NonNullable<T>; last = v; } catch (e) { last = e; }
    try { hangtAndroid(); } catch { /* het toestel antwoordt even niet */ }
    if (Date.now() > end) throw new Error(`Niet gebeurd binnen ${ms / 1000} s: ${what} (${last instanceof Error ? last.message.slice(0, 300) : JSON.stringify(last)?.slice(0, 300)})`);
    await sleep(700);
  }
}
/** Android zelf loopt op een vol toestel wel eens vast en vraagt dan of je wilt wachten. Ja; alleen als het om het systeem gaat, niet om onze app. */
function hangtAndroid() {
  if (!sh("dumpsys window windows | grep -c 'Application Not Responding: com.android.systemui' || true").startsWith("0")) {
    const wacht = screen().find((n) => /^wait$/i.test(n.text));
    if (wacht) { console.log("  Android zelf hing even; op wachten gedrukt"); sh(`input tap ${Math.round(wacht.x)} ${Math.round(wacht.y)}`); }
  }
}
type Node = { text: string; x: number; y: number };
function screen(): Node[] {
  // Loopt er een teller op het scherm of valt uiautomator zelf om, dan lukt dit niet altijd; de korte vorm lukt dan soms wel. Het vorige scherm mag dan niet voor het nieuwe doorgaan.
  const xml = sh("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; [ -s /sdcard/ui.xml ] || uiautomator dump --compressed /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml 2>/dev/null || true");
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => {
    const at = (k: string) => new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] ?? "";
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at("bounds"))!.slice(1).map(Number);
    return { text: at("text") || at("content-desc"), x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 };
  }).filter((n) => n.text);
}
const ziet = (re: RegExp) => screen().some((n) => re.test(n.text));
/** Tikken op iets van Android zelf (een toestemmingsvraag, de contacten-app). */
async function tap(re: RegExp, ms = 20_000) {
  const n = await until(`"${re.source}" op het scherm`, () => screen().find((x) => re.test(x.text)), ms);
  sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`); await sleep(800);
}
/** Ja op een toestemmingsvraag van Android. Een tik terwijl die vraag nog opkomt gaat op een druk toestel wel eens verloren; dan nog een keer, zoals iemand dat ook doet. */
async function toestaan(re = /^allow$/i) {
  await tap(re);
  await until("de toestemmingsvraag is weg", () => {
    if (!/permissioncontroller/.test(/ResumedActivity.*/.exec(sh("dumpsys activity activities"))?.[0] ?? "")) return true;
    const n = screen().find((x) => re.test(x.text)); if (n) { console.log("  De vraag om toestemming stond er nog; nog een keer getikt"); sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`); }
    return false;
  }, 15_000);
}
/**
 * De meldingen openschuiven. Een druk toestel mist die opdracht wel eens; dan nog een keer, tot de melding er echt staat. Android 16 bundelt
 * alles van één app, en een tik op de bundel opent alleen de app. Dus eerst de bundel uitvouwen en dan de melding zelf, zoals iemand dat ook doet.
 */
async function meldingenOpen(re: RegExp) {
  await until(`"${re.source}" tussen de meldingen`, async () => { sh("cmd statusbar expand-notifications"); await sleep(1500); return screen().some((n) => re.test(n.text)); });
  for (let keer = 0; keer < 3; keer++) {
    const er = screen(), bij = er.find((n) => re.test(n.text)), ver = (n: Node) => Math.abs(n.y - bij!.y);
    const knop = bij && er.filter((n) => /^(expand|collapse)$/i.test(n.text)).sort((a, b) => ver(a) - ver(b))[0];
    if (!knop || !/^expand$/i.test(knop.text)) break;
    sh(`input tap ${Math.round(knop.x)} ${Math.round(knop.y)}`); await sleep(1500);
  }
}
const rows = (uri: string, cols: string, where = "") => sh(`content query --uri ${uri} --projection ${cols}${where ? ` --where ${q(where)}` : ""}`).split("\n").filter((l) => l.startsWith("Row:"));
/** In welke bestanden van de app staat dit letterlijk? Zoals iemand het vindt die de opslag van de telefoon kopieert. */
const leesbaarIn = (woord: string) => sh(`grep -rlaF ${q(woord)} /data/data/${PKG} 2>/dev/null || true`).trim();
const shot = (name: string) => fs.writeFileSync(path.join(out, `${name}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 20_000 }));

// ───────── cloud ─────────
let server: ChildProcess | null = null, token = "";
async function startCloud() {
  server = spawn("node", ["--import", "tsx", "test/toestel/server.ts"], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, DATA_DIR: path.join(data, "data"), TOESTEL_POORT: String(PORT), TOESTEL_WACHTWOORD: PASSWORD, SESSION_SECRET: "toestel-geheim-toestel-geheim-1234" } });
  await until("cloud draait", async () => (await fetch(`${BASE}/healthz`)).ok);
}
async function stopCloud() { const s = server!; server = null; const gone = new Promise((r) => s.once("exit", r)); s.kill("SIGTERM"); await gone; }
async function api(method: string, url: string, body?: unknown): Promise<any> {
  const r = await fetch(BASE + url, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
  return r.json();
}
const events = () => api("GET", `/api/events?from=${Date.now() - 864e5}&to=${Date.now() + 40 * 864e5}`) as Promise<any[]>;

// ───────── app ─────────
let device: AndroidDevice, page: Page;
/** Zoals een tik op het pictogram. */
const open = () => sh(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${PKG}/.MainActivity`);
async function attach() {
  const eerste = await (await device.webView({ pkg: PKG })).page();
  // Sloot Android het scherm terwijl de app bleef draaien, dan geeft Playwright nog het oude; het nieuwe staat ernaast.
  page = eerste.isClosed() ? await until("het nieuwe scherm van de app", () => eerste.context().pages().find((p) => !p.isClosed() && p.url().startsWith(BASE)), 30_000) : eerste;
  page.setDefaultTimeout(20_000);
}
/** Instellingen → Telefoon met één onderdeel open, en daar een schakelaar omzetten (zoals een mens dat doet). */
async function phoneSection(part: string | RegExp) {
  await page.evaluate(() => { location.hash = "#mail"; }); await sleep(300);
  await page.evaluate(() => { location.hash = "#instellingen/telefoon"; });
  const fold = page.locator("#phoneApp details.fold", { has: page.locator("summary", { hasText: part }) }).first();
  await fold.waitFor();
  if (!(await fold.evaluate((d: any) => d.open))) await fold.locator("summary").first().click();
}
const flag = (name: string) => page.locator(`#phoneApp [data-flag=${name}]`);
/** Een schakelaar omzetten tot de app het weet. Het scherm tekent zich opnieuw als er op de telefoon iets veranderde; valt dat net onder de tik, dan telt die niet. */
const schakel = (name: string, aan: boolean) => until(`${name} ${aan ? "aan" : "uit"}`, async () => {
  if ((await info())[name].on === aan) return true;
  if (await flag(name).isChecked() !== aan) await flag(name).click({ force: true });
}, 30_000);
/** Een belofte die nooit klaar komt (een webweergave op de achtergrond antwoordt niet) houdt de proef niet op. */
const within = <T>(p: Promise<T>, ms: number, what: string) => { let t: NodeJS.Timeout; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(`${what}: geen antwoord binnen ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(t)); };
const info = () => within(page.evaluate(() => JSON.parse((window as any).EigenPhone.info())), 15_000, "app");
/** Naar het beginscherm en terug: de app werkt dan meteen alles bij. */
async function reopen() { sh("input keyevent KEYCODE_HOME"); await sleep(800); open(); }

const failed: string[] = [];
const DEEL = Number(process.env.TOESTEL_DEEL || 0);
let delen = [1, 2, 3];
const voor = (...n: number[]) => { delen = n; };
async function step(name: string, fn: () => Promise<void>) {
  if (DEEL && !delen.includes(DEEL)) return;
  const t0 = Date.now();
  try {
    if (page) { // elk onderdeel begint met een draaiende cloud en de app in beeld, ook als het vorige misging
      if (!server) await startCloud();
      sh("am force-stop com.android.contacts; am force-stop com.google.android.contacts"); open(); await sleep(500);
      if (page.isClosed()) await attach();
    }
    await within(fn(), 300_000, "onderdeel");
    console.log(`✓ ${name} (${Math.round((Date.now() - t0) / 1000)} s)`);
  } catch (e) {
    failed.push(name); console.log(`::error::✗ ${name}: ${(e as Error).message.replace(/\n/g, " ").slice(0, 900)}`);
    try { console.log("  scherm:", screen().map((x) => x.text).join(" | ").slice(0, 1500)); shot(`fout-${failed.length}`); } catch { /* scherm bezet */ }
    try { console.log("  logboek:", adb("logcat", "-d", "-t", "600", "chromium:I", "*:W").split("\n").filter((l) => /eigencloud|FATAL|Process:|Exception|:CONSOLE/i.test(l) && !/app_process|ziparchive|hidden method|InputManager|FrameTracker|CPU variant/.test(l)).slice(-12).join("\n    ")); } catch { /* te druk */ }
    // Wat de pagina zelf laat zien, en waar hij nog op wacht: `screen` is soms leeg als Android het druk heeft.
    try { console.log("  pagina:", await within(page.evaluate(() => { const [login, app] = ["#login", "#app"].map((s) => { const el = document.querySelector<HTMLElement>(s); return el && !el.hidden ? el.innerText.replace(/\s+/g, " ").slice(0, 400) : "verborgen"; }); // geen functie met een naam: die kent de pagina niet
      return JSON.stringify({ adres: location.href, stand: document.readyState, login, app, vragen: performance.getEntriesByType("resource").slice(-12).map((r) => `${new URL(r.name).pathname} ${Math.round(r.startTime)}+${Math.round(r.duration)}`), nu: Math.round(performance.now()) }); }), 5000, "pagina")); } catch (e2) { console.log("  pagina: geen antwoord,", (e2 as Error).message.slice(0, 200)); }
    // Waarom loopt een taak op de achtergrond niet? Android noemt per taak waar hij nog op wacht.
    try { console.log("  taken:", sh(`dumpsys jobscheduler ${PKG} | grep -E '^ +JOB #|Unsatisfied constraints|Ready:|Minimum latency|Backoff'`).split("\n").map((l) => l.trim()).join(" | ").slice(0, 3500)); } catch { /* te druk */ }
    try { open(); console.log("  app:", JSON.stringify(await info()).slice(0, 1500)); } catch { /* geen app open */ }
  }
  try { shot(name.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)); } catch { /* scherm bezet */ }
}
const need = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };

await startCloud();
token = (await (await fetch(`${BASE}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) })).json()).token;
adb("install", "-r", apk);
// De telefoon zelf staat op Engels en de app volgt dat; deze proef leest de Nederlandse schermen.
sh(`cmd locale set-app-locales ${PKG} --user 0 --locales nl-NL`);
adb("reverse", `tcp:${PORT}`, `tcp:${PORT}`);
sh("settings put system screen_off_timeout 1800000; svc power stayon true");
[device] = await _android.devices();

await step("Verbinden en inloggen", async () => {
  open(); await attach();
  await page.locator("#haveCloud").click();
  await page.locator("#connect input[name=address]").fill(BASE);
  await page.locator("#connect button").click();
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#loginForm button.primary").click();
  await page.locator("#app").waitFor();
  need((await info()).cloud === BASE, "cloud niet onthouden");
});

// Vanaf Android 15 tekent een app van rand tot rand, vanaf 16 bestaat de oude terugknop niet meer (Rand.java).
await step("Scherm: niets achter de balken of het toetsenbord, en terug blijft in de app", async () => {
  const vak = () => { sh("uiautomator dump /sdcard/rand.xml >/dev/null 2>&1"); const m = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(sh("cat /sdcard/rand.xml")); return m && m.slice(1).map(Number); };
  const hoogte = Number(/(\d+)x(\d+)/.exec(sh("wm size"))![2]);
  const [, boven, , onder] = await until("de app op het scherm", vak);
  need(boven > 40 && onder < hoogte, `de app staat achter een balk: ${boven} tot ${onder} van ${hoogte}`);
  const vol = await page.evaluate(() => innerHeight);
  await page.evaluate(() => { location.hash = "#mail"; }); await sleep(300);
  await page.evaluate(() => { location.hash = "#instellingen/telefoon"; }); await sleep(700);
  sh("input keyevent KEYCODE_BACK");
  await until("terug naar het vorige scherm", () => page.evaluate(() => !location.hash.includes("telefoon")), 15_000);
  need(sh("dumpsys activity activities").includes(`ResumedActivity: ActivityRecord`) && /ResumedActivity.*nl\.eigencloud\.app/.test(sh("dumpsys activity activities")), "terug sloot de app");
  // Het toetsenbord maakt het scherm korter in plaats van eroverheen te vallen.
  await page.evaluate(() => { const i = document.createElement("input"); i.id = "proefveld"; i.style.cssText = "position:fixed;top:40%;left:10%;width:80%;height:48px;z-index:99999"; document.body.append(i); });
  const f = (await page.locator("#proefveld").boundingBox())!, schaal = (await page.evaluate(() => devicePixelRatio));
  sh(`input tap ${Math.round((f.x + f.width / 2) * schaal)} ${Math.round(boven + (f.y + f.height / 2) * schaal)}`);
  await until("ruimte voor het toetsenbord", () => page.evaluate((v) => innerHeight < v - 100, vol), 20_000);
  sh("input keyevent KEYCODE_BACK"); await page.evaluate(() => document.getElementById("proefveld")!.remove());
});

voor(1);
await step("Agenda: van de cloud naar de telefoon, met herinnering", async () => {
  const start = Math.ceil(Date.now() / 36e5) * 36e5 + 864e5;
  await api("POST", "/api/events", { title: "Uit de cloud", start, end: start + 36e5, reminder_min: 25 });
  await phoneSection("Agenda"); await flag("calendar").click({ force: true });
  await toestaan();
  const row = await until("afspraak op de telefoon", () => rows("content://com.android.calendar/events", "_id:title:hasAlarm", "title='Uit de cloud'")[0]);
  need(/hasAlarm=1/.test(row), "herinnering ontbreekt: " + row);
});

const calendar = () => /_id=(\d+)/.exec(rows("content://com.android.calendar/calendars", "_id:account_name", "account_name='Eigen Cloud'")[0])![1];
const phoneEvent = (title: string, extra: string, start: number) =>
  sh(`content insert --uri content://com.android.calendar/events --bind calendar_id:l:${calendar()} --bind title:s:${q(title)} --bind dtstart:l:${start} --bind eventTimezone:s:Europe/Amsterdam ${extra}`);
const eventRow = (title: string) => rows("content://com.android.calendar/events", "_id:title:dirty", `title='${title}' AND deleted=0`)[0];

await step("Agenda: maken, wijzigen en verwijderen op de telefoon", async () => {
  const start = Math.ceil(Date.now() / 36e5) * 36e5 + 2 * 864e5;
  phoneEvent("Op de telefoon", `--bind dtend:l:${start + 54e5}`, start);
  const id = /_id=(\d+)/.exec(eventRow("Op de telefoon"))![1];
  sh(`content insert --uri content://com.android.calendar/reminders --bind event_id:l:${id} --bind minutes:i:40 --bind method:i:1`);
  await reopen();
  const e = await until("afspraak in de cloud", async () => (await events()).find((x) => x.title === "Op de telefoon"));
  need(e.start === start && e.end === start + 54e5, `tijden kloppen niet: ${JSON.stringify(e)}`);
  // De afspraak en de herinnering zijn hier twee opdrachten: ging de app er net tussendoor bijwerken, dan komt de herinnering een ronde later.
  await until("herinnering in de cloud", async () => (await events()).some((x) => x.title === "Op de telefoon" && x.reminder_min === 40));
  const back = await until("bevestigd terug op de telefoon", () => { const r = eventRow("Op de telefoon"); return r && !/dirty=1/.test(r) ? r : null; });
  sh(`content update --uri content://com.android.calendar/events/${/_id=(\d+)/.exec(back)![1]} --bind title:s:Aangepast`);
  await reopen();
  await until("wijziging in de cloud", async () => { const all = await events(); return all.some((x) => x.title === "Aangepast") && !all.some((x) => x.title === "Op de telefoon"); });
  const changed = await until("wijziging bevestigd", () => { const r = eventRow("Aangepast"); return r && !/dirty=1/.test(r) ? r : null; });
  sh(`content delete --uri content://com.android.calendar/events/${/_id=(\d+)/.exec(changed)![1]}`);
  await reopen();
  await until("verwijderd in de cloud", async () => !(await events()).some((x) => x.title === "Aangepast"));
});

await step("Agenda: een herhalende afspraak van de telefoon blijft herhalen", async () => {
  const start = Math.ceil(Date.now() / 36e5) * 36e5 + 864e5;
  phoneEvent("Elke week", "--bind duration:s:P5400S --bind rrule:s:'FREQ=WEEKLY'", start);
  await reopen();
  const all = await until("herhaling in de cloud", async () => { const l = (await events()).filter((x) => x.title === "Elke week"); return l.length > 3 ? l : null; });
  need(all[0].occurrence_end - all[0].occurrence_start === 54e5, "duur klopt niet");
});

await step("Agenda: een andere agenda op de telefoon vanzelf naar de cloud, en niet dubbel terug", async () => {
  // Op "LOCAL" na ruimt Android agenda's op van accounts die er niet zijn; voor de app loopt een Google-agenda verder gelijk.
  const AG = "content://com.android.calendar", dag = 864e5, start = Math.ceil(Date.now() / 36e5) * 36e5 + dag;
  sh(`content insert --uri ${q(`${AG}/calendars?caller_is_syncadapter=true&account_name=thuis&account_type=LOCAL`)} --bind account_name:s:thuis --bind account_type:s:LOCAL --bind ownerAccount:s:thuis --bind name:s:Thuisagenda --bind calendar_displayName:s:Thuisagenda --bind calendar_access_level:i:700 --bind sync_events:i:1 --bind visible:i:1 --bind calendar_color:i:255`);
  const cal = /_id=(\d+)/.exec(rows(`${AG}/calendars`, "_id:account_name", "account_name='thuis'")[0] ?? "")?.[1]; need(cal, "de agenda staat niet op de telefoon");
  const zet = (titel: string, extra: string) => { sh(`content insert --uri ${AG}/events --bind calendar_id:l:${cal} --bind title:s:${q(titel)} --bind dtstart:l:${start} --bind eventTimezone:s:Europe/Amsterdam ${extra}`); return /_id=(\d+)/.exec(eventRow(titel))![1]; };
  const tand = zet("Tandarts thuis", `--bind dtend:l:${start + 36e5}`), koor = zet("Koor", "--bind duration:s:P3600S --bind rrule:s:'FREQ=DAILY;COUNT=5'");
  sh(`content insert --uri ${AG}/exception/${koor} --bind originalInstanceTime:l:${start + dag} --bind eventStatus:i:2`);
  const inCloud = async (titel: string) => (await events()).filter((x) => x.title === titel);
  await phoneSection("Agenda"); await flag("calendarIn").click({ force: true });
  await page.locator("#bijhoudenDlg[open] [name=plek]").first().waitFor(); shot("agendas-kiezen");
  const lijst = await page.locator("#bijhoudenDlg").innerText(); need(/Thuisagenda/.test(lijst) && !/Eigen Cloud/.test(lijst), "de lijst met agenda's klopt niet: " + lijst);
  await page.locator("#bijhoudenDlg button.primary").click();
  await until("afspraak in de cloud", async () => (await inCloud("Tandarts thuis"))[0]?.occurrence_start === start);
  need((await inCloud("Koor")).length === 4, "de reeks klopt niet: " + (await inCloud("Koor")).length);
  await until("de app is klaar", async () => { const i = (await info()).calendarIn; return i.last && i.count === 2 && i.agendas === 1 && !i.error; });
  sh(`content update --uri ${AG}/events/${tand} --bind title:s:${q("Tandarts later")}`); await reopen();
  await until("wijziging in de cloud", async () => (await inCloud("Tandarts later")).length === 1 && !(await inCloud("Tandarts thuis")).length);
  sh(`content delete --uri ${AG}/events/${koor}`); await reopen();
  await until("weg in de cloud", async () => !(await inCloud("Koor")).length);
  // De agenda Eigen Cloud op de telefoon laat weg wat er al staat.
  need(rows(`${AG}/events`, "_id:title", "title='Tandarts later' AND deleted=0").length === 1, "de afspraak staat dubbel op de telefoon");
  await phoneSection("Agenda"); shot("agendas-ophalen"); await flag("calendarIn").click({ force: true });
  await until("ophalen uit", async () => !(await info()).calendarIn.on);
});

await step("Contacten: van de cloud naar de telefoon", async () => {
  const foto = (await sharp({ create: { width: 200, height: 200, channels: 3, background: "#3377aa" } }).jpeg().toBuffer()).toString("base64");
  await api("POST", "/api/contacts", { name: "Anna Wolk", email: "anna@elders.test", phone: "+31612345678", foto });
  await phoneSection("Contacten"); await flag("contacts").click({ force: true });
  await toestaan();
  await until("contact op de telefoon", () => rows("content://com.android.contacts/raw_contacts", "display_name:account_type", "account_type='nl.eigencloud.app' AND deleted=0").some((r) => r.includes("Anna Wolk")));
  // Vanaf Android 17 staat het account niet meer bij de gegevens zelf, alleen nog bij het contact.
  const anna = /_id=(\d+)/.exec(rows("content://com.android.contacts/raw_contacts", "_id:display_name", "account_type='nl.eigencloud.app' AND deleted=0").find((r) => r.includes("Anna Wolk"))!)![1];
  need(rows("content://com.android.contacts/data", "data1:mimetype", `raw_contact_id=${anna}`).length >= 3, "mailadres of nummer ontbreekt");
  need(rows("content://com.android.contacts/data", "mimetype", `raw_contact_id=${anna} AND mimetype='vnd.android.cursor.item/photo'`).length === 1, "de foto ontbreekt");
});

await step("Contacten: uit Google en van de telefoon zelf vanzelf naar de cloud, zonder dubbele", async () => {
  const RAUW = "content://com.android.contacts/raw_contacts", DATA = "content://com.android.contacts/data";
  // Een account "com.google" zonder echt account erachter: voor de app ziet dat er hetzelfde uit.
  const zet = (bron: string, naam: string, nummer: string, account: string) => {
    sh(`content insert --uri ${RAUW} ${account} --bind sourceid:s:${bron}`);
    const id = /_id=(\d+)/.exec(rows(RAUW, "_id:sourceid", `sourceid='${bron}' AND deleted=0`).at(-1) ?? "")?.[1];
    need(id, `${naam} staat niet op de telefoon`);
    sh(`content insert --uri ${DATA} --bind raw_contact_id:l:${id} --bind mimetype:s:vnd.android.cursor.item/name --bind data1:s:${q(naam)}`);
    sh(`content insert --uri ${DATA} --bind raw_contact_id:l:${id} --bind mimetype:s:vnd.android.cursor.item/phone_v2 --bind data1:s:${nummer} --bind data2:i:2`);
    return id!;
  };
  const gina = zet("91ab", "Gina Google", "0611122233", "--bind account_type:s:com.google --bind account_name:s:proef@gmail.test");
  zet("los1", "Loes Lokaal", "0622233344", "--bind aggregation_mode:i:0");
  // Anna staat al in de cloud: die mag niet dubbel.
  zet("92ab", "Anna Wolk", "0612345678", "--bind account_type:s:com.google --bind account_name:s:proef@gmail.test");
  const wolk = async (naam: string) => (await api("GET", "/api/contacts")).filter((x: any) => x.name === naam);
  await phoneSection("Contacten"); await flag("contactsIn").click({ force: true });
  await page.locator("#bronnenDlg[open] .bronnen").waitFor();
  const lijst = (await page.locator("#bronnenDlg .bronnen").innerText()).replace(/\s+/g, " "); shot("contacten-accounts");
  need(/Google proef@gmail\.test · 2 contacten/.test(lijst) && /Alleen op deze telefoon 1 contact/.test(lijst) && !/nl\.eigencloud|Eigen Cloud/.test(lijst), "de lijst met accounts klopt niet: " + lijst);
  await page.locator("#bronnenDlg button.primary").click();
  await until("contact van Google in de cloud", async () => (await wolk("Gina Google"))[0]?.phone === "0611122233");
  await until("contact van de telefoon zelf in de cloud", async () => (await wolk("Loes Lokaal")).length === 1);
  await until("de app is klaar", async () => { const i = (await info()).contactsIn; return i.last && i.count === 3 && !i.error; });
  need((await wolk("Anna Wolk")).length === 1, "Anna staat dubbel in de cloud");
  // Wat al onder Google op de telefoon staat, zet de app niet nog eens onder Eigen Cloud.
  const eigen = (naam: string) => rows(RAUW, "display_name", "account_type='nl.eigencloud.app' AND deleted=0").some((r) => r.includes(naam));
  need(!eigen("Gina Google") && !eigen("Loes Lokaal"), "een contact staat dubbel op de telefoon");
  sh(`content update --uri ${DATA} --bind data1:s:0699988877 --where ${q(`raw_contact_id=${gina} AND mimetype='vnd.android.cursor.item/phone_v2'`)}`);
  await reopen();
  await until("nieuw nummer in de cloud", async () => (await wolk("Gina Google"))[0]?.phone === "0699988877");
  // Weg uit Google: blijft in de cloud, en staat daarna onder Eigen Cloud op de telefoon.
  sh(`content delete --uri ${RAUW}/${gina}`);
  await reopen();
  await until("bewaard onder Eigen Cloud", () => eigen("Gina Google"));
  need((await wolk("Gina Google")).length === 1, "het contact is uit de cloud verdwenen");
  await phoneSection("Contacten"); shot("contacten-ophalen"); await flag("contactsIn").click({ force: true });
  await until("ophalen uit", async () => !(await info()).contactsIn.on);
});

await step("Contacten: wat je op de telefoon toevoegt gaat allemaal mee, en wat je cloud niet kent blijft staan", async () => {
  const RAUW = "content://com.android.contacts/raw_contacts", DATA = "content://com.android.contacts/data", SOORT = "vnd.android.cursor.item/";
  const foto = async (kleur: string) => (await sharp({ create: { width: 200, height: 200, channels: 3, background: kleur } }).jpeg().toBuffer()).toString("base64");
  const { id } = await api("POST", "/api/contacts", { name: "Dora Draad", foto: await foto("#aa3377"), details: { phones: [{ waarde: "0611111111", soort: "cell" }, { waarde: "0301111111", soort: "work" }], notitie: "uit de cloud", bedrijf: "Bakker" } });
  const dora = async () => (await api("GET", "/api/contacts")).find((x: any) => x.id === id);
  await reopen();
  const raw = await until("contact op de telefoon", () => /_id=(\d+)/.exec(rows(RAUW, "_id:sourceid", `sourceid='${id}' AND deleted=0`)[0] ?? "")?.[1]);
  const op = (soort: string) => rows(DATA, "data1", `raw_contact_id=${raw} AND mimetype='${SOORT}${soort}'`).map((r) => r.replace(/^.*?data1=/, "")).sort();
  need(op("phone_v2").join() === "0301111111,0611111111" && op("note")[0] === "uit de cloud" && op("organization")[0] === "Bakker" && op("photo").length === 1, "niet alles uit de cloud staat op de telefoon: " + JSON.stringify([op("phone_v2"), op("note"), op("organization")]));

  // Zoals een contacten-app het opslaat, ook een die zich niet aan onze lijst met velden houdt.
  const erbij = (soort: string, ...velden: string[]) => sh(`content insert --uri ${DATA} --bind raw_contact_id:l:${raw} --bind mimetype:s:${SOORT}${soort} ${velden.map((v) => `--bind ${v}`).join(" ")}`);
  erbij("phone_v2", "data1:s:0622222222", "data2:i:1"); erbij("email_v2", "data1:s:dora@thuis.test", "data2:i:1"); erbij("email_v2", "data1:s:dora@werk.test", "data2:i:2");
  erbij("postal-address_v2", "data2:i:1", `data4:s:${q("Dorpsstraat 1")}`, "data7:s:Utrecht", `data9:s:${q("3511 AA")}`); erbij("contact_event", "data1:s:1985-04-12", "data2:i:3"); erbij("website", "data1:s:dora.test", "data2:i:7");
  sh(`content update --uri ${DATA} --bind data1:s:${q("op de telefoon")} --where ${q(`raw_contact_id=${raw} AND mimetype='${SOORT}note'`)}`);
  sh(`content update --uri ${RAUW}/${raw} --bind starred:i:1`);
  await reopen();
  const c = await until("alles in de cloud", async () => { const x = await dora(); return x?.details.verjaardag && x; });
  const d = c.details; need(JSON.stringify([d.phones.map((x: any) => x.waarde), d.emails.map((x: any) => x.waarde), d.adressen.length, d.adressen[0]?.straat, d.adressen[0]?.plaats, d.adressen[0]?.postcode, d.verjaardag, d.notitie, d.bedrijf, c.foto])
    === JSON.stringify([["0611111111", "0301111111", "0622222222"], ["dora@thuis.test", "dora@werk.test"], 1, "Dorpsstraat 1", "Utrecht", "3511 AA", "1985-04-12", "op de telefoon", "Bakker", true]), "in de cloud ontbreekt iets: " + JSON.stringify(d));
  const stil = () => /starred=1, dirty=0/.test(rows(RAUW, "starred:dirty", `_id=${raw} AND deleted=0`)[0] ?? "");
  await until("verwerkt, en nog steeds dezelfde favoriet", stil);
  need(op("website")[0] === "dora.test", "de website is van de telefoon verdwenen");
  await until("de app zegt wat er alleen op de telefoon staat", async () => /website/.test((await info()).contacts.let ?? ""));
  need(!/website/.test(JSON.stringify(await dora())), "de cloud kent nu websites: laat de app die dan ook sturen");

  // En terug: een wijziging in de cloud komt erbij, zonder dat er op de telefoon iets anders weggaat.
  await api("PUT", `/api/contacts/${id}`, { name: "Dora de Draad", revision: c.revision, details: { phones: d.phones.slice(1), adressen: [...d.adressen, { straat: "Kade 2", postcode: "", plaats: "Zeist", regio: "", land: "", postbus: "", extra: "", soort: "work" }] } });
  await reopen();
  await until("de wijziging uit de cloud op de telefoon", () => op("name")[0] === "Dora de Draad" && op("phone_v2").join() === "0301111111,0622222222" && op("postal-address_v2").length === 2);
  need(op("website").length === 1 && op("note")[0] === "op de telefoon" && op("contact_event")[0] === "1985-04-12" && op("email_v2").length === 2 && op("photo").length === 1 && stil(), "er ging iets van de telefoon weg");
  const stand = (await dora()).revision; await reopen(); await sleep(5000); need((await dora()).revision === stand, "de app stuurt elke ronde hetzelfde contact");

  // Dezelfde contacten-app als hieronder: wat er nu in te vullen is, is op de foto te zien.
  sh(`am start -a android.intent.action.EDIT -d ${RAUW}/${raw} -t vnd.android.cursor.item/raw_contact`); await sleep(4000); shot("contact-wijzigen"); sh("input keyevent KEYCODE_BACK"); sh("input keyevent KEYCODE_HOME");
  await reopen(); await phoneSection("Contacten"); shot("contacten-alleen-hier");
});

await step("Contacten: nieuw contact maken in de contacten-app zelf", async () => {
  sh("am start -a android.intent.action.INSERT -t vnd.android.cursor.dir/contact -e name 'Bram Telefoon' -e phone 0687654321");
  await sleep(4000); shot("contacten-app");
  // Bij het eerste contact vraagt de app waar hij het moet bewaren; daar moet Eigen Cloud tussen staan.
  if (!ziet(/Eigen Cloud/)) await tap(/^Saving to/);
  await until("Eigen Cloud is te kiezen als bewaarplek", () => ziet(/Eigen Cloud/), 10_000);
  // Na het kiezen staat de naam er in nieuwe versies van die app niet meer bij; of het klopt, blijkt hieronder in de cloud.
  if (!ziet(/^save$/i)) await tap(/Eigen Cloud/);
  await tap(/^save$/i); await sleep(1500);
  await reopen();
  const c = await until("contact in de cloud", async () => (await api("GET", "/api/contacts")).find((x: any) => x.name === "Bram Telefoon"));
  need(c.phone.replace(/\D/g, "").endsWith("687654321"), "nummer klopt niet: " + c.phone);
});

await step("Cloud even weg: niets van de telefoon gaat verloren", async () => {
  const start = Math.ceil(Date.now() / 36e5) * 36e5 + 3 * 864e5;
  await until("vorige ronde klaar", () => !rows("content://com.android.calendar/events", "_id:dirty", `calendar_id=${calendar()} AND dirty=1`).length); // alleen onze agenda: in een andere ruimt de app niets op
  await stopCloud();
  phoneEvent("Zonder verbinding", `--bind dtend:l:${start + 36e5}`, start);
  sh("content insert --uri content://com.android.contacts/raw_contacts --bind account_name:s:'Eigen Cloud' --bind account_type:s:nl.eigencloud.app");
  const raw = /_id=(\d+)/.exec(rows("content://com.android.contacts/raw_contacts", "_id:sourceid", "account_type='nl.eigencloud.app' AND sourceid IS NULL AND deleted=0").at(-1)!)![1];
  sh(`content insert --uri content://com.android.contacts/data --bind raw_contact_id:l:${raw} --bind mimetype:s:vnd.android.cursor.item/name --bind data1:s:'Offline Olga'`);
  sh("input keyevent KEYCODE_HOME");
  for (let i = 0; i < 2; i++) { sh(`cmd jobscheduler run -f ${PKG} 1`); await sleep(6000); }
  need(eventRow("Zonder verbinding"), "de afspraak is van de telefoon verdwenen");
  need(rows("content://com.android.contacts/raw_contacts", "_id:display_name", "account_type='nl.eigencloud.app' AND deleted=0").some((r) => r.includes("Offline Olga")), "het contact is van de telefoon verdwenen");
  await startCloud(); open();
  await until("afspraak alsnog in de cloud", async () => (await events()).some((x) => x.title === "Zonder verbinding"));
  await until("contact alsnog in de cloud", async () => (await api("GET", "/api/contacts")).some((x: any) => x.name === "Offline Olga"));
  await attach();
  if (!page.url().startsWith(BASE)) await page.goto(BASE + "/");
  await page.locator("#app").waitFor();
});

const toPhone = (file: string, name: string) => {
  adb("push", file, `/sdcard/DCIM/Camera/${name}`);
  sh(`content call --uri content://media --method scan_file --arg /sdcard/DCIM/Camera/${name}`);
};
/** De back-up gaat alleen over wifi, en de emulator springt soms naar zijn mobiele netwerk. Dat zetten we uit; helpt dat niet, dan verbinden we de wifi opnieuw. */
async function opWifi() {
  // Ook even zonder netwerk telt als wachten: anders gaan we door terwijl de wifi nog moet terugkomen.
  const wacht = async () => !!(await info()).backup.blocker;
  sh("svc data disable"); await sleep(1500);
  for (let i = 0; i < 3 && await wacht(); i++) {
    sh("svc wifi disable"); await sleep(2000); sh("svc wifi enable");
    for (let n = 0; n < 20 && await wacht(); n++) await sleep(1000);
  }
  need(!(await wacht()), "de emulator krijgt geen wifi");
}
await step("Foto's: back-up met datum en plaats, en een nieuwe foto gaat vanzelf mee", async () => {
  const sharp = (await import("sharp")).default;
  const make = async (name: string, color: string) => {
    const f = path.join(data, name);
    await sharp({ create: { width: 800, height: 600, channels: 3, background: color } }).withExif({
      IFD0: { Make: "Proef" }, IFD2: { DateTimeOriginal: "2026:05:04 10:20:30" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 22/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "4/1 54/1 0/1" },
    }).jpeg().toFile(f);
    return f;
  };
  sh("mkdir -p /sdcard/DCIM/Camera"); toPhone(await make("een.jpg", "#884422"), "IMG_een.jpg");
  await phoneSection("Foto"); await flag("backupPhotos").click({ force: true });
  await page.locator("[data-scope=all]").click();
  await toestaan(/^(allow all|allow)$/i); await until("toegang tot foto's", async () => (await info()).backup.permitted); await opWifi();
  const p = await until("foto in de cloud", async () => (await api("GET", "/api/photos")).find((x: any) => x.filename === "IMG_een.jpg"), 90_000);
  need(Math.abs(p.lat - 52.3667) < 0.01 && Math.abs(p.lon - 4.9) < 0.01, `plaats ontbreekt: ${p.lat}, ${p.lon}`);
  need(new Date(p.taken_at).getUTCFullYear() === 2026 && new Date(p.taken_at).getUTCMonth() === 4, "opnamedatum klopt niet: " + new Date(p.taken_at).toISOString());
  sh("input keyevent KEYCODE_HOME"); await sleep(1500);
  toPhone(await make("twee.jpg", "#224488"), "IMG_twee.jpg");
  await until("nieuwe foto vanzelf in de cloud", async () => (await api("GET", "/api/photos")).some((x: any) => x.filename === "IMG_twee.jpg"), 180_000);
});

await step("Foto's: een map overslaan en later inhalen, en ruimte vrijmaken met wat al in je cloud staat", async () => {
  const sharp = (await import("sharp")).default, staat = async (naam: string) => (await api("GET", "/api/photos")).some((x: any) => x.filename === naam);
  const inMap = async (map: string, naam: string, kleur: string) => {
    const f = path.join(data, naam); await sharp({ create: { width: 640, height: 480, channels: 3, background: kleur } }).jpeg().toFile(f);
    sh(`mkdir -p /sdcard/DCIM/${map}`); adb("push", f, `/sdcard/DCIM/${map}/${naam}`); sh(`content call --uri content://media --method scan_file --arg /sdcard/DCIM/${map}/${naam}`);
  };
  await opWifi(); await inMap("Proefmap", "map_een.jpg", "#123456"); await until("map gaat eerst gewoon mee", () => staat("map_een.jpg"), 180_000);
  await page.evaluate(() => (window as any).EigenPhone.openOnPhone("#fotos"));
  const tel = await until("scherm Op deze telefoon", () => page.context().pages().find((x) => !x.isClosed() && x.url().includes("/telefoon.html")), 40_000); tel.setDefaultTimeout(20_000);
  await tel.locator('[data-act="mappen"]').click();
  const vink = tel.locator("#sheetBody li", { hasText: "Proefmap" }).locator("input"); await vink.uncheck(); await sleep(500);
  shot("mappen"); await inMap("Proefmap", "map_twee.jpg", "#654321"); await inMap("Camera", "IMG_drie.jpg", "#335577");
  sh(`cmd jobscheduler run -f ${PKG} 1`); await until("de andere map gaat door", () => staat("IMG_drie.jpg"), 180_000);
  need(!(await staat("map_twee.jpg")), "een foto uit de overgeslagen map kwam toch in de cloud");
  await vink.check(); await until("na aanzetten alsnog in de cloud", () => staat("map_twee.jpg"), 180_000);
  await tel.locator('[data-act="close"]').click();
  // Alles is net gemaakt en blijft dus staan. Daarna zetten we met de klok van het toestel twee maanden terug een foto neer die al in
  // de cloud staat, en een die daar niet staat. Alleen de eerste mag weg.
  const inGalerij = (naam: string) => rows("content://media/external/images/media", "_id", `_display_name='${naam}'`).length > 0;
  await tel.locator('[data-act="ruimte"]').click(); await tel.locator('[data-act="ruimte-zoek"]').click(); await tel.locator("#ruimte", { hasText: "niets om weg te halen" }).waitFor({ timeout: 60_000 });
  sh("settings put global auto_time 0"); sh(`date @${Math.round(Date.now() / 1000) - 60 * 86400}`);
  try {
    fs.copyFileSync(path.join(data, "map_een.jpg"), path.join(data, "oud_wel.jpg")); await sharp({ create: { width: 640, height: 480, channels: 3, background: "#774411" } }).jpeg().toFile(path.join(data, "oud_niet.jpg"));
    for (const naam of ["oud_wel.jpg", "oud_niet.jpg"]) { adb("push", path.join(data, naam), `/sdcard/DCIM/Proefmap/${naam}`); sh(`touch /sdcard/DCIM/Proefmap/${naam}`); sh(`content call --uri content://media --method scan_file --arg /sdcard/DCIM/Proefmap/${naam}`); }
  } finally { sh(`date @${Math.round(Date.now() / 1000)}`); sh("settings put global auto_time 1"); }
  await tel.locator('[data-act="ruimte-zoek"]').click(); await tel.locator("#ruimte", { hasText: "1 foto of video" }).waitFor({ timeout: 60_000 }); shot("ruimte");
  await tel.locator('[data-act="ruimte-wis"]').click(); await tap(/^(allow|delete)$/i);
  await until("van de telefoon", () => !inGalerij("oud_wel.jpg"));
  for (const naam of ["oud_niet.jpg", "map_een.jpg", "IMG_drie.jpg"]) need(inGalerij(naam), `${naam} is ten onrechte van de telefoon verwijderd`);
  need(await staat("map_een.jpg"), "de foto is ook uit de cloud verdwenen");
  sh("input keyevent KEYCODE_BACK"); await sleep(800);
});

await step("Delen vanuit de galerij", async () => {
  const sharp = (await import("sharp")).default, f = path.join(data, "delen.png");
  await sharp({ create: { width: 300, height: 200, channels: 3, background: "#118833" } }).png().toFile(f);
  adb("push", f, "/sdcard/Pictures/delen.png"); sh("content call --uri content://media --method scan_file --arg /sdcard/Pictures/delen.png");
  const id = /_id=(\d+)/.exec(await until("in de galerij", () => rows("content://media/external/images/media", "_id:_display_name", "_display_name='delen.png'")[0]))![1];
  // Als gewone gebruiker (2000): root mag van Android geen leesrecht op een bestand doorgeven.
  sh(`su 2000 am start -a android.intent.action.SEND -t image/png --eu android.intent.extra.STREAM content://media/external/images/media/${id} --grant-read-uri-permission -n ${PKG}/.ShareActivity`);
  await until("gedeelde foto in de cloud", async () => (await api("GET", "/api/photos")).some((x: any) => x.filename === "delen.png"));
});

await step("Een link delen vanuit een andere app: hij staat in Later lezen", async () => {
  // Een adres in het eigen netwerk: dan haalt de cloud niets op en hangt de proef niet van een site af.
  await api("PUT", "/api/uitbreidingen/later-lezen", { aan: true });
  sh(`su 2000 am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT https://10.0.0.1/gedeeld-verhaal --es android.intent.extra.SUBJECT Gedeeld -n ${PKG}/.ShareLink`);
  await until("gedeelde link in de cloud", async () => (await api("GET", "/api/later-lezen")).items.some((x: any) => x.url === "https://10.0.0.1/gedeeld-verhaal" && x.titel === "Gedeeld"));
});

await step("Openen met Eigen Cloud: een document uit een andere app staat meteen in de lezer", async () => {
  const f = path.join(data, "offerte.txt"); fs.writeFileSync(f, "Beste Rene, dit is de offerte."); adb("push", f, "/sdcard/Download/offerte.txt"); sh("content call --uri content://media --method scan_file --arg /sdcard/Download/offerte.txt");
  const id = /_id=(\d+)/.exec(await until("in de downloads", () => rows("content://media/external/file", "_id:_display_name", "_display_name='offerte.txt'")[0]))![1];
  sh(`su 2000 am start -a android.intent.action.VIEW -t text/plain -d content://media/external/file/${id} --grant-read-uri-permission -n ${PKG}/.OpenActivity`);
  await until("in de lezer", async () => (await page.locator("#fileViewer pre").textContent({ timeout: 500 }).catch(() => ""))?.includes("dit is de offerte"));
  await page.locator("#fileViewer [data-shut]").click(); await until("weer dicht", async () => !(await page.locator("#fileViewer").isVisible()));
});

await step("Kluis: uit de app zelf, versleuteld naar de cloud, en na terugkomen weer open met het wachtwoord", async () => {
  const wachtwoord = "paarse-olifant-fietst-42";
  await page.evaluate(() => { location.hash = "#meer"; });
  let vorige: Page | null = null;
  const kluisOpenen = async () => {
    await page.evaluate(() => (document.querySelector('a[href="/kluis/"]') as any).click());
    // Alle webweergaven van de app zitten in één verbinding; w.page() geeft altijd de eerste (het hoofdscherm).
    return until("de kluis staat open", () => {
      const pages = page.context().pages();
      const p = pages.find((x) => x !== vorige && !x.isClosed() && x.url().includes("/kluis/"));
      if (!p) throw new Error(`${pages.map((x) => x.url()).join(", ")}; in beeld: ${/ResumedActivity.*/.exec(sh("dumpsys activity activities"))?.[0]}`);
      p.setDefaultTimeout(20_000); vorige = p;
      return p;
    }, 40_000);
  };
  const k = await kluisOpenen();
  need(k.url().startsWith("https://appassets.androidplatform.net/kluis/"), "de kluis kwam van de server: " + k.url());
  await k.locator("[name=w]").fill(wachtwoord); await k.locator("form button.primary").click();
  const code = (await k.locator("#code").textContent())!;
  await k.locator("[name=c]").fill(code.slice(-4)); await k.locator("form button.primary").click();
  await k.locator("#nieuw").click(); await k.locator("#n").fill("Van de telefoon"); await k.locator("#t").fill("alleen voor mij");
  await until("notitie bewaard", async () => (await k.locator("#stand").textContent()) === "Opgeslagen en versleuteld");
  await k.locator("#terug").click();
  const { pdf } = await import("../helpers/pdf.js");
  await k.locator("#files").setInputFiles([{ name: "geheim.pdf", mimeType: "application/pdf", buffer: pdf() }, { name: "groot.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(3_000_000, 5) }]);
  await until("bestanden in de kluis", async () => /2 bestanden/.test((await k.locator("#bezig").textContent()) ?? ""), 90_000);
  await k.locator(".regel", { hasText: "geheim.pdf" }).click(); await k.locator(".kijker canvas").waitFor(); await k.locator("#ks").click();
  const { items } = await api("GET", "/api/kluis/items");
  need(items.length === 3 && !JSON.stringify(items).includes("telefoon"), "de cloud kreeg niet het verwachte: " + JSON.stringify(items).slice(0, 300));
  sh("input keyevent KEYCODE_BACK"); await sleep(1500);
  // Je thema geldt ook hier, al komt dit scherm uit de app en niet van je cloud (ThemaRegel.java).
  const thema = async (id: string, kleur: string, skin: string) => {
    await page.evaluate(() => { location.hash = "#instellingen/thema"; });
    const keuze = page.locator(`[data-kies=${id}]`); await keuze.waitFor({ state: "attached" }); if (!(await keuze.isVisible())) await page.locator("summary:visible", { hasText: "Thema" }).click(); await keuze.click();
    await page.evaluate((s) => { location.hash = `#meer/stijl-${s}`; }, skin); await page.locator("[data-gebruik]").click(); await page.locator(".stijl-aan").waitFor();
    await until(`thema ${id}`, async () => (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--merk").trim())) === kleur);
    await page.evaluate(() => { location.hash = "#instellingen/meer"; });
  };
  await thema("zee", "#0b6394", "glas");
  const weer = await kluisOpenen(); // een nieuw scherm begint altijd op slot
  need((await weer.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--merk").trim())) === "#0b6394", "de Kluis volgt het thema niet");
  need((await weer.evaluate(() => document.documentElement.dataset.skin)) === "glas", "de Kluis volgt de skin niet"); shot("kluis-thema");
  await weer.locator("#kwijt").waitFor(); await weer.locator("[name=w]").fill(wachtwoord); await weer.locator("form button").click();
  await weer.locator(".regel", { hasText: "Van de telefoon" }).waitFor();
  sh("input keyevent KEYCODE_BACK"); await sleep(1000);
  await thema("standaard", "", "strak");
});

voor(2);
await step("Back-ups van andere apps: Eigen Cloud als map kiezen, bewaren, versturen en teruglezen", async () => {
  await page.evaluate(() => { location.hash = "#instellingen/appbackups"; });
  const plek = page.locator("section[data-sec=appbackups]");
  const stand = () => page.evaluate(() => JSON.parse((window as any).EigenPhone.bewaarplek("stand")));
  await plek.locator("[data-doe=aan]").check(); await plek.locator("[data-doe=wifi]").uncheck();
  await plek.locator("[data-doe=proef]").click(); // via Android zelf, zoals een andere app het doet
  await until("de proef ruimt zichzelf op", async () => { const r = await api("GET", "/api/appbackups"); return r.telefoons[0]?.weg === 1 && r.telefoons[0].aantal === 0; }, 90_000);
  await page.getByText("De proef is gelukt").waitFor();
  const { telefoon } = await stand(), AUT = "content://nl.eigencloud.app.bewaarplek", id = crypto.randomUUID();
  // Een oudere back-up in de cloud; een andere app (hier de shell, als root) leest hem en schrijft er een nieuwe overheen.
  await api("PUT", `/api/appbackups/items/${id}`, { pad: `${telefoon}/SMS backup/sms.xml`, grootte: 3, gewijzigd: Date.now() });
  const deel = Buffer.from("oud"), r = await fetch(`${BASE}/api/appbackups/items/${id}/delen/0`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", "x-sha256": crypto.createHash("sha256").update(deel).digest("hex") }, body: deel });
  need(r.ok, `deel: ${r.status}`);
  await page.evaluate(() => (window as any).EigenPhone.bewaarplek("ververs"));
  const kind = encodeURIComponent(`m:${telefoon}/SMS backup`);
  const doc = await until("sms.xml op de telefoon", () => /document_id=(b:\d+)/.exec(sh(`content query --uri ${AUT}/document/${kind}/children`))?.[1]);
  need(sh(`content read --uri ${AUT}/document/${encodeURIComponent(doc)}`) === "oud", "een andere app kreeg niet de inhoud uit de cloud");
  sh(`echo nieuwer | content write --uri ${AUT}/document/${encodeURIComponent(doc)}`);
  const taak = () => sh(`dumpsys jobscheduler ${PKG} | grep -A45 -E '^ +JOB #.*/7110:'`).split("\n").map((l) => l.trim()).join(" | ").slice(0, 3000), gepland = taak();
  await until("de nieuwe back-up in de cloud", async () => { const m = await api("GET", `/api/appbackups/map?in=${encodeURIComponent(`${telefoon}/SMS backup`)}`); return m.totaal === 1 && m.bestanden[0].grootte === 8; }, 120_000).catch((e) => { console.log(`  taak bij het schrijven: ${gepland}\n  taak nu: ${taak()}`); throw e; });
  // En zo kiest iemand hem in een andere app.
  sh("am start -a android.intent.action.OPEN_DOCUMENT_TREE"); await tap(/^Show roots$/); await tap(/^Eigen Cloud$/); await tap(new RegExp(`^${telefoon.replace(/[^\w ]/g, ".")}$`));
  await until("deze map is te kiezen", () => screen().some((x) => /^use this folder$/i.test(x.text))); shot("bewaarplek-kiezen");
  sh("input keyevent KEYCODE_HOME");
});

const thuis = async () => { sh("input keyevent KEYCODE_HOME"); await sleep(1500); };
const notes = () => sh("dumpsys notification --noredact").split("NotificationRecord(").filter((r) => r.includes(`pkg=${PKG}`)).join("\n");
voor(2, 3);
await step("Melding bij de eerste mail; oude mail die binnenkomt meldt niets", async () => {
  open(); await phoneSection("Meldingen");
  if (!(await info()).notify.permitted) {
    // Bijwerken uit en weer aan: dat vraagt niets over meldingen, en zet ze ook niet aan.
    await phoneSection(/^\s*App\b/); await flag("updates").click({ force: true }); await until("bijwerken uit", async () => !(await info()).updates.on, 10_000);
    await flag("updates").click({ force: true }); await until("bijwerken weer aan", async () => (await info()).updates.on, 10_000); await sleep(1000);
    need(!ziet(/send you notifications/i) && !(await info()).notify.permitted, "bijwerken vroeg om meldingen");
    await phoneSection("Meldingen"); need(!(await flag("notify").isChecked()), "de schakelaar staat aan terwijl Android geen meldingen toestaat");
    await flag("notify").click({ force: true }); await toestaan();
  }
  await sleep(3000); sh("input keyevent KEYCODE_HOME");
  await api("POST", "/__test/mail", { subject: "Heel oud bericht", date: Date.now() - 90 * 864e5 });
  sh(`cmd jobscheduler run -f ${PKG} 1`); await sleep(5000);
  need(!notes().includes("Heel oud bericht"), "melding voor oude mail");
  await api("POST", "/__test/mail", { subject: "Eerste echte mail" });
  sh(`cmd jobscheduler run -f ${PKG} 1`);
  await until("melding met het onderwerp", () => notes().includes("Eerste echte mail"), 30_000);
});

voor(3);
await step("Taak: de herinnering gaat op tijd af zonder verbinding, en Klaar op de melding vinkt hem af", async () => {
  const at = Date.now() + 75_000;
  const { id } = await api("POST", "/api/taken", { titel: "Vuilnis buiten zetten", herinnering: at });
  await reopen();
  await until("wekker staat", () => sh("dumpsys alarm").includes("nl.eigencloud.app.HERINNERING"), 40_000);
  sh("input keyevent KEYCODE_HOME");
  await stopCloud();
  need(!notes().includes("Vuilnis buiten zetten"), "de herinnering kwam te vroeg");
  await until("herinnering op het scherm", () => notes().includes("Vuilnis buiten zetten"), Math.max(0, at - Date.now()) + 60_000);
  console.log(`  herinnering ${Math.round((Date.now() - at) / 1000)} s na het gekozen moment`);
  await startCloud();
  await meldingenOpen(/Vuilnis buiten zetten/); shot("herinnering");
  await tap(/^klaar$/i);
  await until("afgevinkt in de cloud", async () => (await api("GET", `/api/taken/${id}`)).klaar);
  await until("melding weg", () => !notes().includes("Vuilnis buiten zetten"), 20_000);
  sh("cmd statusbar collapse");
});

/** Alleen wat de browser terugstuurt: de rest weigert de cloud. */
const vraagVan = (v: { id: string; geheim: string }) => ({ id: v.id, geheim: v.geheim });
voor(2);
await step("Widgets: taken afvinken en je agenda zonder titels op het beginscherm", async () => {
  const start = Date.now() + 2 * 36e5;
  await api("POST", "/api/events", { title: "Kapper", start, end: start + 36e5 });
  const { id } = await api("POST", "/api/taken", { titel: "Planten water geven", datum: new Date().toLocaleDateString("sv") });
  await phoneSection("Widgets"); await page.locator("#phoneApp [data-widget=taken]").click();
  await tap(/^klaar$/i); await tap(/add (automatically|to home)/i); await thuis();
  await until("de taak op het beginscherm", () => ziet(/^Planten water geven$/), 40_000); shot("widget-taken");
  await tap(/^Klaar: Planten/); await tap(/^Terugzetten: Planten/, 5_000); await sleep(8000);
  need(!(await api("GET", `/api/taken/${id}`)).klaar, "teruggezet, en toch afgevinkt in de cloud");
  await tap(/^Klaar: Planten/);
  await until("afgevinkt in de cloud", async () => (await api("GET", `/api/taken/${id}`)).klaar, 30_000);
  await until("van het beginscherm", () => !ziet(/^Planten/), 20_000);
  open(); await phoneSection("Widgets"); await page.locator("#phoneApp [data-widget=agenda]").click();
  await tap(/^alleen tijden$/i); await tap(/^klaar$/i); await tap(/add (automatically|to home)/i); await thuis();
  await until("een afspraak zonder titel", () => ziet(/^Afspraak$/), 40_000); need(!ziet(/Kapper/), "de titel staat er toch");
  shot("widget-agenda");
  await tap(/^Afspraak$/);
  await until("de afspraak open in de app", async () => (await page.locator("#eventForm input[name=title]").inputValue()) === "Kapper", 30_000);
  await page.locator('#eventDlg button[value="cancel"]').first().click();
});
await step("Stopwatch: starten en stoppen op het beginscherm, met een melding zolang hij loopt", async () => {
  await api("PUT", "/api/gebruik", { onderdelen: { werk: true } });
  const loopt = async () => (await api("GET", "/api/uren/klok")).loopt;
  try {
    await page.reload(); await page.locator('[data-tab="mail"]').first().waitFor(); await phoneSection("Widgets"); await page.locator("#phoneApp [data-widget=klok]").click();
    await tap(/add (automatically|to home)/i); await thuis(); await until("de stopwatch op het beginscherm", () => ziet(/^Tik op start$/), 40_000);
    await tap(/^Start$/); await until("hij loopt in de cloud", loopt, 30_000); await until("de tijd op het beginscherm", () => ziet(/^\d+:\d\d$/), 20_000); shot("widget-stopwatch");
    await until("de melding", () => /Stopwatch loopt/.test(notes()), 20_000);
    need(/actions=\{?[\s\S]{0,80}"Stop"/.test(notes()), "geen knop Stop in de melding");
    // De teller verandert elke seconde, en dan kan de proef het uitgeklapte meldingenscherm niet lezen. De knop op het beginscherm stuurt precies hetzelfde.
    await tap(/^Stop$/); await until("gestopt in de cloud", async () => !(await loopt()), 30_000);
    await until("de melding met je tijd", () => /Uren opgeschreven: 0:0/.test(notes()) && !/Stopwatch loopt/.test(notes()), 20_000);
    need((await api("GET", "/api/uren")).items.length === 1, "de uren staan niet in de cloud");
    // Gestart in de app: dan komt de melding ook, zonder te wachten op een ronde.
    open(); await page.evaluate(() => { location.hash = "#werk"; }); await page.locator("[data-doe=start]").click(); await page.locator("#werkDlg button.primary").click(); await until("melding vanuit de app", () => /Stopwatch loopt/.test(notes()), 20_000);
    await page.locator("[data-doe=stop]").click(); await until("melding weg", () => !/Stopwatch loopt/.test(notes()), 20_000); await page.locator("#werkDlg [data-close]").first().click();
  } finally { sh("cmd statusbar collapse"); if (await loopt()) await api("POST", "/api/uren/klok/stop", { weg: true }); await api("PUT", "/api/gebruik", { onderdelen: { werk: false } }); }
});

voor(2);
await step("Inloggen op een ander scherm: getal typen, schermslot, en dat scherm is binnen", async () => {
  const PIN = "4826", post = async (url: string, body: unknown) => { const r = await fetch(BASE + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) as any }; };
  const schermslot = async (naam: string) => { await sleep(3000); shot(naam); sh(`input text ${PIN}`); sh("input keyevent KEYCODE_ENTER"); };
  sh(`locksettings set-pin ${PIN}`);
  try {
    await page.reload(); await page.evaluate(() => { location.hash = "#instellingen/beveiliging"; });
    const deel = page.locator("#telefoonDeel"); await deel.waitFor({ state: "attached" });
    const blok = page.locator("details.fold", { has: deel }); if (await blok.count() && !(await blok.evaluate((d: any) => d.open))) await blok.locator("summary").first().click();
    await deel.locator("[name=password]").fill(PASSWORD); await deel.locator("form button").click();
    await schermslot("goedkeuren-instellen");
    await until("de telefoon staat in de cloud", async () => (await api("GET", "/api/security/telefoon")).telefoons.length === 1, 30_000);
    const v = await post("/api/login/telefoon", {});
    need(v.id && (await post("/api/login/telefoon/klaar", vraagVan(v))).status === 202, "geen vraag gemaakt");
    await until("de vraag op de telefoon", () => ziet(/^Wil jij nu inloggen\?$/), 30_000); shot("goedkeuren-vraag");
    sh(`input text ${v.getal}`); await tap(/^Goedkeuren$/);
    await schermslot("goedkeuren-schermslot");
    const r = await until("het andere scherm is ingelogd", async () => { const k = await post("/api/login/telefoon/klaar", vraagVan(v)); return k.status === 200 ? k : null; }, 30_000);
    need((await fetch(`${BASE}/api/me`, { headers: { authorization: `Bearer ${r.token}` } })).ok, "de sessie werkt niet");
  } finally { sh(`locksettings clear --old ${PIN}`); }
});

voor(3);
await step("Meldingen: elk onderdeel en je eigen keuzes werken door op de telefoon", async () => {
  // Alleen de dagelijkse gang van zaken: instellen in de app zelf, en kijken wat Android ervan maakt.
  await page.evaluate(() => { location.hash = "#instellingen/meldingen"; });
  const sec = page.locator('.settings-sec[data-sec="meldingen"]');
  for (const naam of ["Andere onderdelen", "Delen"]) await sec.locator(`[data-fold="${naam}"] > summary`).click();
  await sec.locator('[data-soort="delen.uitnodiging"]').click();
  await page.locator("#meldingDlg [name=belang]").selectOption("dringend"); await page.locator("#meldingDlg [data-proef]").click();
  await until("proef op de telefoon", () => notes().includes("Proef: Iemand deelt iets met je"), 30_000);
  need(notes().includes("m1.delen.uitnodiging.dringend"), "het belang kwam niet mee");
  await page.locator("#meldingDlg button.primary").click();
  // Een afspraak zonder eigen herinnering, met je standaard van tien minuten: de telefoon zet zelf de wekker.
  await api("PUT", "/api/meldingen/instellingen", { soort: { id: "agenda.herinnering", vooraf: 10 } });
  const start = Date.now() + 11 * 60_000; await api("POST", "/api/events", { title: "Tandarts zo", start, end: start + 36e5 });
  await reopen(); await sleep(4000); sh("input keyevent KEYCODE_HOME");
  need(!notes().includes("Tandarts zo"), "de herinnering kwam te vroeg");
  await until("herinnering aan de afspraak", () => notes().includes("Tandarts zo"), 120_000);
  await meldingenOpen(/Tandarts zo/); shot("meldingen"); await tap(/Tandarts zo/);
  await until("de afspraak open in de app", async () => (await page.locator("#eventForm input[name=title]").inputValue()) === "Tandarts zo", 30_000);
  await page.locator('#eventDlg button[value="cancel"]').first().click();
  // Uit op deze telefoon: niets meer in beeld, en later ook geen inhaalslag.
  await phoneSection("Meldingen"); await flag("notify").click({ force: true });
  await until("alles weg", () => !notes().includes("Proef: Iemand"), 20_000);
  await api("POST", "/__test/mail", { subject: "Terwijl het uit stond" }); await sleep(1000);
  await reopen(); await sleep(5000); need(!notes().includes("Terwijl het uit stond"), "melding terwijl het uit staat");
  await phoneSection("Meldingen"); await flag("notify").click({ force: true }); await sleep(5000);
  need(!notes().includes("Terwijl het uit stond"), "oude melding na weer aanzetten");
});

if (ntfy) await step("Direct melden via ntfy, ook als de telefoon stilligt", async () => {
  adb("install", "-r", ntfy); sh("pm grant io.heckel.ntfy android.permission.POST_NOTIFICATIONS");
  sh("dumpsys deviceidle whitelist +io.heckel.ntfy");
  sh("monkey -p io.heckel.ntfy 1 >/dev/null 2>&1"); await sleep(5000); shot("ntfy");
  open(); await phoneSection("Meldingen"); await flag("push").click({ force: true });
  await until("verbonden met ntfy", async () => (await info()).push.connected, 60_000);
  await sleep(6000); sh("input keyevent KEYCODE_HOME"); sh("input keyevent KEYCODE_SLEEP");
  sh("dumpsys battery unplug; dumpsys deviceidle force-idle");
  await sleep(21_000);
  await api("POST", "/__test/mail", { subject: "Seintje binnen seconden" });
  const t0 = Date.now();
  try { await until("melding zonder op het kwartier te wachten", () => notes().includes("Seintje binnen seconden"), 60_000); console.log(`  melding na ${Math.round((Date.now() - t0) / 1000)} s`); }
  finally { sh("dumpsys deviceidle unforce; dumpsys battery reset; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard"); }
});

voor(3);
await step("Meebeslissen: een slapende telefoon houdt contact met twee servers, en laat de reserve het overnemen", async () => {
  const { tweeServers } = await import("./scheids.js"), cloud = await tweeServers();
  const doet = () => sh(`dumpsys activity services ${PKG} | grep -c 'ServiceRecord.*ScheidsDienst' || true`) !== "0", ik = async () => (await cloud.stand()).telefoons[0];
  const wakker = () => /PARTIAL_WAKE_LOCK\s+'eigencloud:scheids'/.test(sh("dumpsys power"));
  try {
    need(!doet(), "de dienst liep al voordat iemand hem aanzette");
    await page.evaluate(() => (window as any).EigenPhone.scheidsVrij()); await tap(/^allow$/i);
    const scheids = () => within(page.evaluate(() => JSON.parse((window as any).EigenPhone.scheids())), 15_000, "scheids");
    await until("Android laat de app contact houden", async () => (await scheids()).vrij);
    sh(`pm grant ${PKG} android.permission.ACCESS_LOCAL_NETWORK`); // de servers van deze proef staan voor Android "in huis"; de app vraagt dat anders zelf (Thuisnetwerk.java)
    const k = await cloud.koppel("Proeftelefoon");
    need(await page.evaluate((j) => (window as any).EigenPhone.scheidsAan(j), JSON.stringify(k)), "koppelen lukte niet");
    await until("hij stemt mee", async () => (await ik())?.stemt, 180_000).catch(async (e) => { console.log(`  telefoon: ${JSON.stringify(await scheids())}, cloud: ${JSON.stringify(await cloud.stand())}, ${cloud.vragen()} berichten, dienst ${doet()}`); throw e; });
    await until("en weet dat zelf", async () => (await scheids()).stand.stemt, 30_000);
    sh("input keyevent KEYCODE_HOME"); sh("input keyevent KEYCODE_SLEEP"); sh("dumpsys battery unplug; dumpsys deviceidle force-idle");
    need(/IDLE/.test(sh("dumpsys deviceidle get deep")), "de telefoon slaapt niet");
    // Een minuut slapen: hij blijft meetellen, en houdt de telefoon niet wakker.
    const eerst = cloud.vragen(); let keer = 0, op = 0;
    for (; keer < 20; keer++) { if (wakker()) op++; need((await ik())?.stemt, "in slaapstand telt hij niet meer mee"); await sleep(3000); }
    console.log(`  in ruim een minuut ${cloud.vragen() - eerst} berichten, ${op} van de ${keer} keer wakker`); need(op <= 2, "hij houdt de telefoon wakker");
    // De app wordt weggegooid: Android start hem vanzelf weer, zonder dat iemand iets doet.
    sh(`kill -9 $(pidof ${PKG})`); await until("de dienst loopt weer", doet, 60_000); await until("en hij stemt weer mee", async () => (await ik())?.stemt, 120_000);
    const t0 = Date.now(); cloud.hoofdserverWeg();
    await until("de reserve neemt het over", cloud.reserveLeidt, 90_000); console.log(`  overgenomen na ${Math.round((Date.now() - t0) / 1000)} s, terwijl de telefoon sliep`);
    await until("en bewaart weer", () => cloud.bewaart("na het overnemen"), 60_000);
    cloud.hoofdserverTerug(); await cloud.ontkoppel(k.id);
    await until("losgekoppeld: de dienst stopt vanzelf", () => !doet(), 90_000);
  } finally { sh("dumpsys deviceidle unforce; dumpsys battery reset; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard"); cloud.stop(); open(); await sleep(500); if (page.isClosed()) await attach(); }
});

voor(1);
await step("Sessie ingetrokken: de app logt zelf weer in", async () => {
  token = (await api("POST", "/api/security/sessions/revoke-others")).token;
  sh(`am force-stop ${PKG}`); open(); await sleep(1000); await attach();
  await page.locator("#app").waitFor({ timeout: 40_000 });
});

voor(3);
await step("Voorlezen gaat door met het scherm uit", async () => {
  await page.evaluate(() => { const w = window as any; w.__stem = []; addEventListener("eigenphone", (e: any) => { if (e.detail?.type === "voorlezen") w.__stem.push(e.detail); }); });
  const lees = (id: number) => page.evaluate((id) => {
    const p = (window as any).EigenPhone; p.voorlezen(JSON.stringify({ id, taal: "en", zinnen: Array.from({ length: 30 }, (_, i) => `This is sentence number ${i} of the test.`) }));
    p.speler(JSON.stringify({ titel: "Proefboek", sub: "Hoofdstuk", speelt: true }));
  }, id);
  const gezegd = (id: number) => page.evaluate((id) => (window as any).__stem.filter((x: any) => x.id === id).map((x: any) => x.wat), id) as Promise<string[]>;
  sh("logcat -c"); await lees(1);
  const eerste = await until("de stem begint", async () => { const g = await gezegd(1); return g.length ? g : null; }, 60_000);
  if (eerste[0] === "stem") { console.log("::warning::dit toestel heeft geen eigen stem; voorlezen is niet geprobeerd"); return; }
  need(eerste[0] === "zin", "voorlezen begon niet: " + eerste);
  await thuis(); sh("input keyevent KEYCODE_SLEEP"); await sleep(5000);
  try {
    // Het volgende hoofdstuk begint terwijl het scherm uit is: juist dan weigert Android 17 geluid als het niet goed is aangemeld.
    await lees(2); await until("volgend hoofdstuk met het scherm uit", async () => { const g = await gezegd(2); need(!g.includes("fout"), "Android weigerde het geluid"); return g.includes("zin"); }, 30_000);
    const geweigerd = adb("logcat", "-d").split("\n").filter((l) => /AudioHardening/.test(l) && l.includes(PKG));
    need(!geweigerd.length, "Android hield geluid tegen: " + geweigerd.slice(0, 3).join(" / "));
  } finally { sh("input keyevent KEYCODE_WAKEUP"); await sleep(500); sh("input keyevent 82"); await page.evaluate(() => { const p = (window as any).EigenPhone; p.voorlezen("{}"); p.speler("{}"); }); }
});

voor(1);
await step("Assistent op de telefoon: model ophalen, controleren en antwoorden", async () => {
  const ai = () => within(page.evaluate(() => JSON.parse((window as any).EigenPhone.aiInfo())), 15_000, "assistent");
  const eerst = await ai(); need(eerst.kan, `kan niet: ${eerst.reden}`);
  // Het kleinste model (580 MB); de emulator heeft niet altijd wifi.
  await page.evaluate(() => { (window as any).EigenPhone.aiWifi(false); (window as any).EigenPhone.aiOphalen("mini"); });
  await until("model klaar", async () => { const m = (await ai()).modellen.find((x: any) => x.id === "mini"); if (m.stand === "fout") throw new Error(m.fout); return m.stand === "klaar"; }, 200_000);
  await api("POST", "/api/notities", { titel: "Wifi vakantiehuis", tekst: "Het netwerk heet Duinzicht en de code is zeester42." });
  await page.evaluate(() => { location.hash = "#assistent"; });
  await page.locator("#aiForm textarea").fill("Wat is de wifi-code van het vakantiehuis?"); await page.locator("#aiKnop").click();
  const tekst = page.locator("#aiGesprek .ai-hij .tekst");
  await until("antwoord klaar", async () => { const f = page.locator("#aiGesprek .error"); if (await f.count()) throw new Error((await f.first().textContent())!); return (await page.locator("#aiKnop").getAttribute("aria-label")) === "Vraag stellen" && (await tekst.textContent()); }, 90_000);
  const antwoord = (await tekst.textContent())!; console.log(`  antwoord: ${antwoord.slice(0, 300)}`);
  need(antwoord.includes("zeester42"), "het antwoord klopt niet: " + antwoord.slice(0, 300));
  await page.evaluate(() => (window as any).EigenPhone.aiWeg("mini"));
  need((await ai()).modellen.find((x: any) => x.id === "mini").stand === "uit", "model niet weggehaald");
  // Praten: het kleinste spraakmodel (57 MB) verstaat een opname op het toestel zelf.
  await page.evaluate(() => (window as any).EigenPhone.aiOphalen("spraak-klein"));
  const spraak = async () => (await ai()).spraak.modellen.find((x: any) => x.id === "spraak-klein");
  await until("spraakmodel klaar", async () => { const m = await spraak(); if (m.stand === "fout") throw new Error(m.fout); return m.stand === "klaar"; }, 100_000);
  const wav = fs.readFileSync("test/fixtures/vraag.wav"), begin = Date.now();
  const gehoord = await within(page.evaluate((geluid) => new Promise<any>((klaar) => {
    window.addEventListener("eigenphone", (e: any) => { if (e.detail?.type === "spraak" && e.detail.nr === 7) klaar(e.detail); }); (window as any).EigenPhone.aiVersta(7, geluid, "nl");
  }), wav.subarray(wav.indexOf("data") + 8).toString("base64")), 90_000, "verstaan");
  console.log(`  verstaan in ${Date.now() - begin} ms: ${JSON.stringify(gehoord)}`);
  need(/wifi|wi-fi/i.test(gehoord.tekst ?? "") && /vakantie/i.test(gehoord.tekst), "de vraag werd niet goed verstaan: " + JSON.stringify(gehoord));
  await page.evaluate(() => (window as any).EigenPhone.aiWeg("spraak-klein")); need((await spraak()).stand === "uit", "spraakmodel niet weggehaald");
});

voor(1);
await step("Twee clouds: allebei bijgewerkt, elk met zijn eigen gegevens, wisselen en weer loskoppelen", async () => {
  // Voor de telefoon is 10.0.2.2 deze computer: een ander adres dan localhost, en dus een andere cloud.
  const poort = PORT + 100, lokaal = `http://127.0.0.1:${poort}`, adres = `http://10.0.2.2:${poort}`, wachtwoord = "tweede-wachtwoord-456";
  const tweede = spawn("node", ["--import", "tsx", "test/toestel/server.ts"], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, DATA_DIR: path.join(data, "tweede"), TOESTEL_POORT: String(poort), TOESTEL_WACHTWOORD: wachtwoord } });
  try {
    await until("tweede cloud draait", async () => (await fetch(`${lokaal}/healthz`)).ok);
    const inlog = await (await fetch(`${lokaal}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: wachtwoord }) })).json() as any;
    const werk = async (method: string, url: string, body?: unknown): Promise<any> => {
      const r = await fetch(lokaal + url, { method, headers: { authorization: `Bearer ${inlog.token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`); return r.json();
    };
    const clouds = () => within(page.evaluate(() => JSON.parse((window as any).EigenPhone.clouds())), 15_000, "clouds") as Promise<any[]>;
    const meer = async () => { await page.evaluate(() => { location.hash = "#instellingen"; }); await page.locator(".meer-me").click(); await page.locator("#wisselDlg[open]").waitFor(); };
    const agendas = () => rows("content://com.android.calendar/calendars", "_id:account_name").filter((r) => r.includes("Eigen Cloud"));
    const nummer = (tweede: boolean) => /_id=(\d+)/.exec(agendas().find((r) => r.includes("(10.0.2.2)") === tweede) ?? "")?.[1];
    const inAgenda = (id: string | undefined, titel: string) => !!id && rows("content://com.android.calendar/events", "_id:title", `calendar_id=${id} AND title='${titel}' AND deleted=0`).length > 0;
    // De app kent de nieuwe cloud al voordat de pagina ervan er staat: wacht op allebei, anders kijk je nog naar de vorige.
    const staatOpen = (naam: string, basis: string, hash = "") => until(naam, async () => (await info())?.cloud === basis
      && await page.evaluate(([o, h]) => location.origin === o && location.hash.startsWith(h) && !(document.querySelector("#app") as HTMLElement | null)?.hidden, [basis, hash] as const), 30_000);
    const werkBij = () => sh(`cmd jobscheduler run -f ${PKG} 1`);
    sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);

    await meer(); await page.locator("#wisselDlg a", { hasText: "Cloud toevoegen" }).click();
    await page.locator("#haveCloud").click(); await page.locator("#connect input[name=address]").fill(adres); await page.locator("#connect button").click();
    // Dit adres hoort bij het thuisnetwerk: vanaf Android 17 eerst onze uitleg en dan de vraag van Android. Nee zeggen is een duidelijke melding, en daarna kan het alsnog.
    if (Number(sh("getprop ro.build.version.sdk")) >= 37) {
      await tap(/^Niet nu$/i);
      await page.locator("#connect .msg", { hasText: "thuisnetwerk" }).waitFor(); shot("thuisnetwerk-nee");
      await page.locator("#connect button").click(); await tap(/^Verder$/i); shot("thuisnetwerk-vraag"); await toestaan();
    }
    await page.locator("#password").fill(wachtwoord); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor();
    need((await info()).cloud === adres && (await clouds()).length === 2, "niet erbij gezet: " + JSON.stringify(await clouds()));
    need(!(await info()).backup.photos && !(await info()).calendar.on, "de tweede cloud nam keuzes van de eerste over");
    await meer(); shot("clouds"); await page.locator("#wisselDlg [data-dicht]").click();

    // De agenda in allebei; elke afspraak alleen in zijn eigen agenda.
    const start = Math.ceil(Date.now() / 36e5) * 36e5 + 864e5;
    await werk("POST", "/api/events", { title: "Werkoverleg", start, end: start + 36e5 });
    await phoneSection("Agenda"); await flag("calendar").click({ force: true });
    await until("afspraak van de tweede cloud", () => inAgenda(nummer(true), "Werkoverleg"));
    await api("POST", "/api/events", { title: "Eten bij oma", start, end: start + 36e5 }); await sleep(1000);
    await thuis(); open(); // bij openen meteen, in plaats van hooguit eens per kwartier
    await until("de eerste cloud loopt door terwijl de tweede open is", () => inAgenda(nummer(false), "Eten bij oma"));
    need(!inAgenda(nummer(true), "Eten bij oma") && !inAgenda(nummer(false), "Werkoverleg"), "afspraken staan in de verkeerde agenda op de telefoon");
    need(!(await events()).some((e) => e.title === "Werkoverleg"), "afspraak van de tweede cloud in de eerste");
    need(!(await werk("GET", `/api/events?from=${Date.now()}&to=${start + 864e5}`) as any[]).some((e) => e.title === "Eten bij oma"), "afspraak van de eerste cloud in de tweede");

    // Foto's: alleen naar de cloud waar dat aan staat.
    const sharp = (await import("sharp")).default, f = path.join(data, "thuisfoto.jpg"); await sharp({ create: { width: 640, height: 480, channels: 3, background: "#aa3377" } }).jpeg().toFile(f);
    adb("push", f, "/sdcard/DCIM/Camera/thuisfoto.jpg"); sh("content call --uri content://media --method scan_file --arg /sdcard/DCIM/Camera/thuisfoto.jpg"); werkBij();
    await until("foto in de eerste cloud", async () => (await api("GET", "/api/photos")).some((x: any) => x.filename === "thuisfoto.jpg"), 120_000);
    need((await werk("GET", "/api/photos")).length === 0, "er kwam een foto in de tweede cloud");

    // Meldingen van allebei tegelijk; een tik opent de cloud waar de melding bij hoort.
    await thuis();
    await api("POST", "/__test/mail", { subject: "Post van thuis" }); await werk("POST", "/__test/mail", { subject: "Post van het werk" }); await sleep(1000); werkBij();
    await until("meldingen van allebei", () => notes().includes("Post van thuis") && notes().includes("Post van het werk"), 40_000);
    await meldingenOpen(/Post van thuis/); shot("clouds-meldingen"); await tap(/Post van thuis/);
    await staatOpen("de eerste cloud open, bij de mail", BASE, "#mail"); await page.locator("#app").waitFor(); sh("cmd statusbar collapse");

    // Wisselen, en de tweede weer weg: de eerste blijft ingelogd en houdt alles.
    await meer(); await page.locator("#wisselDlg [data-cloud]", { hasText: "10.0.2.2" }).click();
    await staatOpen("de tweede cloud open", adres); await page.locator("#app").waitFor();
    await page.evaluate(() => (window as any).EigenPhone.forget());
    await staatOpen("terug bij de eerste cloud", BASE); await page.locator("#app").waitFor();
    need((await clouds()).length === 1 && (await info()).calendar.on && (await info()).backup.photos, "de eerste cloud is keuzes kwijt: " + JSON.stringify(await info()).slice(0, 400));
    await until("agenda van de tweede cloud weg", () => !nummer(true)); need(inAgenda(nummer(false), "Eten bij oma"), "de agenda van de eerste cloud is ook weg");
    await until("melding van de tweede cloud weg", () => !notes().includes("Post van het werk"), 20_000);
  } finally { tweede.kill("SIGTERM"); }
});

voor(1);
await step("Een kastje thuis: koppelen met zijn code, in gebruik nemen, en nooit praten met een ander apparaat", async () => {
  // De echte eerste start (src/kastje), met een nagebootste voordeur: een eigen certificaat, zoals Caddy op het kastje (kastje/host/web/Caddyfile).
  const { freePort } = await import("../helpers/cluster.js"), binnen = await freePort(), deur = await freePort(), map = path.join(data, "kastje"), brug = path.join(map, "brug"), wachtwoord = "kastje-wachtwoord-789";
  fs.mkdirSync(brug, { recursive: true }); fs.mkdirSync(path.join(map, "data"));
  const cert = (naam: string) => {
    const [k, c] = [path.join(map, `${naam}.key`), path.join(map, `${naam}.crt`)];
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "9000", "-subj", "/CN=eigencloud.local", "-keyout", k, "-out", c], { stdio: "ignore" });
    return { key: fs.readFileSync(k), cert: fs.readFileSync(c), vinger: crypto.createHash("sha256").update(new crypto.X509Certificate(fs.readFileSync(c)).raw).digest("hex") };
  };
  const mijn = cert("mijn"), ander = cert("ander"), { default: https } = await import("node:https"), { default: http } = await import("node:http");
  const voordeur = async (wie: typeof mijn, hoort: string[] = []) => {
    const s = https.createServer(wie, (req, res) => {
      hoort.push(req.url!);
      if (req.url === "/kastje-stand.json") return void res.end(JSON.stringify({ fase: "klaar", deel: null }));
      req.pipe(http.request({ port: binnen, path: req.url, method: req.method, headers: { ...req.headers, "x-forwarded-proto": "https" } }, (r) => {
        // Op een echt kastje zijn de cookies alleen voor een versleutelde verbinding; de app moet ze op zijn eigen adres dan ook houden.
        res.writeHead(r.statusCode!, { ...r.headers, ...(r.headers["set-cookie"] ? { "set-cookie": r.headers["set-cookie"].map((c) => (/; *secure/i.test(c) ? c : `${c}; Secure`)) } : {}) }); r.pipe(res);
      }).on("error", () => res.writeHead(502).end()));
    });
    await new Promise<void>((ok) => s.listen(deur, "0.0.0.0", ok));
    return { hoort, dicht: () => new Promise((ok) => { s.close(ok); s.closeAllConnections(); }) };
  };
  fs.writeFileSync(path.join(brug, "stand.json"), JSON.stringify({ v: 1, adressen: ["192.168.1.20"], naam: "eigencloud.local", vinger: mijn.vinger, code: "", apparaat: "Proefkastje", schijven: [] }));
  const kastje = spawn("node", ["--import", "tsx", "src/main.ts"], { stdio: ["ignore", fs.openSync(path.join(out, "kastje.log"), "a"), "inherit"], env: { ...process.env, KASTJE: "1", KASTJE_BRUG: brug, KASTJE_SCHIJVEN: path.join(map, "schijven"), DATA_DIR: path.join(map, "data"), HTTP_PORT: String(binnen), CLUSTER_PORT: String(await freePort()), CLUSTER_CONFIG: "", NODE_ID: "", CLUSTER_FAST: "1", DISABLE_SMTP: "1", DISABLE_IMAP: "1" } });
  let v = await voordeur(mijn);
  try {
    await until("het kastje antwoordt", async () => (await fetch(`http://127.0.0.1:${binnen}/healthz`)).ok);
    sh(`pm grant ${PKG} android.permission.ACCESS_LOCAL_NETWORK || true`);
    const koppel = (code: string) => sh(`am start -W -a android.intent.action.VIEW -d ${q(`eigencloud://kastje?a=10.0.2.2:${deur}&v=${code}`)} ${PKG}`);
    // De code van een ander kastje: dan staat het jouwe daar niet, en gebeurt er niets.
    koppel(ander.vinger); await sleep(8000); need(!ziet(/Verbinden met dit kastje/), "een kastje met een ander certificaat mag niet gekoppeld worden");
    koppel(mijn.vinger); await until("de vraag of dit het kastje is", () => ziet(/Verbinden met dit kastje/), 30_000); shot("kastje-vraag"); await tap(/^Verbinden$/i);

    await until("het eerste scherm van het kastje", async () => /^http:\/\/127\.0\.7\d\.\d+:\d+\/kastje\//.test(page.url()) && await page.locator("#naam").isVisible(), 30_000);
    const adres = new URL(page.url()).origin; shot("kastje-begin");
    await page.locator("#naam").fill("Anna de Vries"); await page.locator("#wachtwoord").fill(wachtwoord); await page.locator("#wie .hoofd").click();
    await page.locator("#blad").waitFor(); shot("kastje-herstelsleutel"); await page.locator("#bewaard").click();
    await page.waitForURL(`${adres}/**`); await page.locator("#app").waitFor({ timeout: 60_000 }); shot("kastje-klaar");
    const nu = async () => ({ i: await info(), c: await within(page.evaluate(() => JSON.parse((window as any).EigenPhone.clouds())), 15_000, "clouds") as any[] });
    const { i, c } = await nu(); need(i.cloud === adres && i.kastje.adres === "10.0.2.2" && c.length === 2 && c.some((x) => x.open && x.naam === "Kastje thuis" && x.ingelogd), `niet goed gekoppeld: ${JSON.stringify([i.cloud, i.kastje, c])}`);
    need(await page.evaluate(() => isSecureContext && navigator.serviceWorker.ready.then(() => true)), "de app kan van dit kastje niets bewaren voor zonder verbinding");
    // Op de achtergrond gaat het langs dezelfde lijn.
    const was = i.sync.last; await sleep(1100); sh(`cmd jobscheduler run -f ${PKG} 1`);
    await until("bijgewerkt op de achtergrond", async () => { const x = (await info()).sync; return x.last > was && !x.error; }, 40_000);

    // Op dat adres staat nu een ander apparaat. De app stuurt er niets heen, ook je inlog niet.
    await v.dicht(); v = await voordeur(ander); await page.reload().catch(() => {});
    await until("de app zegt dat het kastje er niet is", async () => /Je (cloud|kastje) is (nu )?niet bereikbaar/.test(await page.locator("body").innerText({ timeout: 5000 })), 40_000); shot("kastje-weg");
    need(v.hoort.length === 0, `het andere apparaat kreeg iets te horen: ${v.hoort.join(" ")}`);
    // Je eigen kastje is er weer, en de app begint helemaal opnieuw: zelfde adres, nog ingelogd.
    await v.dicht(); v = await voordeur(mijn); sh(`am force-stop ${PKG}`); open(); await sleep(1500);
    await until("weer bij het kastje", async () => {
      for (const w of device.webViews()) for (const p of (await w.page()).context().pages()) if (!p.isClosed() && p.url().startsWith(adres) && await p.locator("#app").isVisible()) { page = p; p.setDefaultTimeout(20_000); return true; }
      return false;
    }, 60_000);
    need(!(await page.locator("#loginForm").isVisible()), "na opnieuw starten moet je weer inloggen");
    await page.evaluate(() => (window as any).EigenPhone.forget());
    await until("terug bij de eerste cloud", async () => (await info())?.cloud === BASE, 30_000); need((await nu()).c.length === 1, "het kastje staat er nog");
  } finally {
    // Ging het onderweg mis, dan moet de rest van de proef wel weer bij de eerste cloud staan.
    if ((await info().catch(() => null))?.cloud !== BASE) { await page.evaluate(() => (window as any).EigenPhone.forget()).catch(() => {}); await until("terug bij de eerste cloud", async () => (await info())?.cloud === BASE, 30_000).catch(() => {}); }
    kastje.kill("SIGTERM"); await v.dicht();
  }
});

voor(1);
await step("Zelfcontrole: een foto die mist valt op, en daarna is alles echt gelijk", async () => {
  await opWifi(); await page.evaluate(() => { location.hash = "#instellingen/zelfcontrole"; }); const knop = page.locator("[data-doe=alles]"); await knop.waitFor();
  const loop = async () => {
    const t = Date.now(); await knop.click();
    const l = await until("alles nagelopen", async () => (await api("GET", "/api/zelfcontrole")).uitslagen.find((u: any) => u.op > t)?.delen, 180_000);
    return (id: string) => l.find((d: any) => d.id === id) ?? {};
  };
  // Deze foto van "twee maanden geleden" ging nooit mee (het onderdeel over ruimte vrijmaken zette hem neer).
  const oud = /_id=(\d+)/.exec(rows("content://media/external/images/media", "_id", "_display_name='oud_niet.jpg'")[0] ?? "")?.[1]; need(oud, "de foto die mist staat niet op de telefoon");
  const eerst = (await loop())("fotos"); shot("zelfcontrole-mis"); need(eerst.stand === "mis" && eerst.n?.mis === 1 && eerst.n.er > 2, "de foto die mist valt niet op: " + JSON.stringify(eerst));
  // Als shell, want de galerij weigert een opdracht van root; daarna opnieuw laten kijken, zodat de rij ook echt weg is.
  sh(`su 2000 content delete --uri content://media/external/images/media/${oud}; rm -f /sdcard/DCIM/Proefmap/oud_niet.jpg; content call --uri content://media --method scan_file --arg /sdcard/DCIM/Proefmap/oud_niet.jpg`);
  await until("de foto is van de telefoon af", () => !rows("content://media/external/images/media", "_id", "_display_name='oud_niet.jpg'").length, 20_000);
  const d = await loop(), fout = ["verbinding", "fotos", "agenda", "contacten"].filter((id) => d(id).stand !== "goed"); shot("zelfcontrole");
  console.log("  " + ["achtergrond", "verbinding", "fotos", "mail", "agenda", "contacten", "kopie", "meebeslissen", "bijwerken"].map((id) => `${id} ${d(id).stand}/${d(id).code} ${JSON.stringify(d(id).n ?? {})}`).join(" | ")); need(!fout.length, "niet goed: " + JSON.stringify(fout.map(d)));
  need(d("agenda").n.n > 2 && d("contacten").n.n > 1, "er is te weinig vergeleken: " + JSON.stringify([d("agenda"), d("contacten")]));
  for (const id of ["achtergrond", "mail"]) need(["goed", "later", "uit", "let"].includes(d(id).stand), `${id}: ${JSON.stringify(d(id))}`);
  // Hier kwam de app er niet via zichzelf op, dus hij mag zichzelf nog niet bijwerken: dat hoort de zelfcontrole te zeggen.
  need(d("bijwerken").stand === "mis" && d("bijwerken").code === "toestaan", "bijwerken: " + JSON.stringify(d("bijwerken")));
});

voor(1);
await step("Koppeling uit: agenda en contacten weg van de telefoon, niet uit de cloud", async () => {
  const before = (await events()).length;
  await phoneSection("Agenda"); await schakel("calendar", false);
  // Bij Dora Draad staat een website die alleen op de telefoon staat: uitzetten vraagt dan eerst of je die kwijt wilt.
  const eigen = !!(await info()).contacts.let, vragen: string[] = [], ja = (d: Dialog) => { vragen.push(d.message()); void d.accept(); };
  await phoneSection("Contacten"); page.on("dialog", ja);
  try { await schakel("contacts", false); } finally { page.off("dialog", ja); }
  need(!eigen || /Toch uitzetten/.test(vragen[0] ?? ""), "uitzetten vroeg niet of je kwijt wilt wat alleen op de telefoon staat");
  await until("agenda weg", () => !rows("content://com.android.calendar/calendars", "_id:account_name", "account_name='Eigen Cloud'").length);
  await until("contacten weg", () => !rows("content://com.android.contacts/raw_contacts", "_id", "account_type='nl.eigencloud.app' AND deleted=0").length);
  need((await events()).length === before, "er verdween iets uit de cloud");
});

voor(1);
await step("Op afstand afgesloten: de app wist alles van die cloud, dicht of open, en zegt wie het deed", async () => {
  const agendas = () => rows("content://com.android.calendar/calendars", "_id:account_name", "account_name='Eigen Cloud'").length, mijn = async () => (await api("GET", "/api/toestellen")).toestellen as any[];
  const telefoon = async () => (await mijn()).filter((t) => t.soort === "app" && !t.dicht), sluit = async () => { const [t, ...meer] = await telefoon(); need(!!t && !meer.length, "niet precies één telefoon: " + JSON.stringify(await mijn())); await api("POST", "/api/toestellen/dicht", { id: t.id }); return t.id as string; };
  const gewist = (id: string) => until("de cloud weet dat de telefoon gewist is", async () => (await mijn()).find((t) => t.id === id)?.dicht?.gewist, 60_000);
  /** Het bericht van de app, en daarna opnieuw verbinden met het adres en het wachtwoord. */
  const weer = async (naam: string) => {
    await until("het bericht op de telefoon", () => ziet(/Deze telefoon is afgesloten/), 40_000); need(ziet(/deze telefoon afgesloten van localhost/), "er staat niet van welke cloud: " + screen().map((n) => n.text).join(" | ")); shot(naam); await tap(/^Begrepen$/i);
    await attach(); await until("het startscherm", () => page.url().endsWith("/start.html"), 20_000); need((await info())?.cloud == null, "er is nog een cloud verbonden");
    await page.locator("#haveCloud").click(); await page.locator("#connect input[name=address]").fill(BASE); await page.locator("#connect button").click();
    await page.locator("#password").fill(PASSWORD); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor(); need(!(await info()).calendar.on, "de agenda staat nog aan");
  };
  await phoneSection("Agenda"); await flag("calendar").click({ force: true }); await until("agenda op de telefoon", agendas);
  // De app is dicht: het werk op de achtergrond merkt het, zonder dat er een melding in beeld komt.
  await thuis(); const een = await sluit(); sh(`cmd jobscheduler run -f ${PKG} 1`); await gewist(een); await until("agenda van de telefoon af", () => !agendas()); need(!/afgesloten/.test(notes()), "er kwam een melding in beeld");
  open(); await weer("afgesloten");
  // De app staat open: de pagina merkt het bij de eerste vraag aan de cloud.
  const twee = await sluit(); need(twee !== een, "dezelfde telefoon nog eens"); await page.evaluate(() => { location.hash = "#taken"; }).catch(() => {}); await gewist(twee); await weer("afgesloten-open");
  need((await telefoon()).length === 1, "na opnieuw verbinden staat de telefoon er niet één keer");
});

voor(1);
await step("Telefoon op Engels: de cloud, de schermen van de app en de meldingen gaan mee", async () => {
  sh(`cmd locale set-app-locales ${PKG} --user 0 --locales en-GB`); sh(`am force-stop ${PKG}`); open(); await sleep(1000); await attach();
  await page.locator("#app").waitFor({ timeout: 40_000 });
  // Antwoordt de cloud niet binnen vier seconden, dan toont de app de pagina die al op de telefoon stond, en die is nog Nederlands (`scherm` in web/sw.js): dan opnieuw openen.
  await until("de webapp in het Engels", async () => { if (await page.evaluate(() => document.documentElement.lang) === "en") return true; await sleep(5000); await page.reload(); await page.locator("#app").waitFor({ timeout: 40_000 }); return false; });
  await until("namen van de meldingen", () => sh("dumpsys notification --noredact").includes("New version of the app"), 20_000);
  for (const [scherm, tekst] of [["OnPhoneActivity", /on this phone/i], ["GmailActivity", /gmail/i], ["ConsoleActivity", /cloud/i]] as const) {
    sh(`am start -W -n ${PKG}/.${scherm}`);
    const alles = await until(`tekst op ${scherm}`, () => { const x = screen().map((n) => n.text); return x.length > 3 && x.some((t) => tekst.test(t)) ? x : null; });
    shot(`engels-${scherm}`); console.log(`  ${scherm}: ${alles.join(" | ").slice(0, 600)}`);
    const nl = alles.filter((t) => /\b(het|een|niet|naar|je|nog|geen|met|voor|wordt|kies|jouw)\b/i.test(t));
    need(!nl.length, `Nederlands op ${scherm}: ${nl.join(" | ").slice(0, 400)}`);
    sh("input keyevent KEYCODE_BACK"); await sleep(1000);
  }
});

voor(3);
await step("Webtaken: iets voordoen op een website, en daarna doet de telefoon het zelf", async () => {
  const { nepWebsite } = await import("../helpers/nep-website.js"), site = await nepWebsite(), adres = `http://localhost:${site.poort}`, dlg = page.locator("#webtakenDlg");
  const website = () => until("de website in de app", async () => { for (const w of device.webViews()) for (const p of (await w.page()).context().pages()) if (!p.isClosed() && p.url().startsWith(adres)) return p; return null; });
  const taak = async () => api("GET", `/api/webtaken/${(await api("GET", "/api/webtaken")).items[0].id}`), staat = (re: RegExp) => until(`"${re.source}" onder de website`, () => ziet(re), 30_000);
  const keer = async (n: number, wat: string) => { const t = await until(wat, async () => { const x = await taak(); return x.keren.length === n ? x : null; }, 120_000); need(t.keren[0].reden === "", `${wat}: ${JSON.stringify(t.keren[0])}, website: ${site.log.slice(-6).join(" / ")}`); return t; };
  try {
    adb("reverse", `tcp:${site.poort}`, `tcp:${site.poort}`); await api("PUT", "/api/uitbreidingen/webtaken", { aan: true });
    await page.reload(); await page.locator("#app").waitFor(); await page.evaluate(() => { location.hash = "#deel/webtaken"; });
    await page.locator("[data-doe=nieuw]").click(); await dlg.locator("[name=adres]").fill(`${adres}/overzicht`); await dlg.locator("button.primary").click();
    // Zelf inloggen op de website, en dan met echte tikken voordoen.
    const w = await website(); w.setDefaultTimeout(20_000); await w.locator("#cookiemelding button", { hasText: "Weigeren" }).click({ timeout: 5_000 }).catch(() => {}); await w.locator("[name=email]").fill("jan@huis.test"); await w.locator("[name=wachtwoord]").fill("geheim-123"); await w.locator("form button").click(); await w.locator("h1", { hasText: "Welkom" }).waitFor();
    await tap(/^Begin met voordoen$/i); await staat(/Doe nu voor/); await tap(/^Mijn facturen$/); await staat(/Tikt op “Mijn facturen”/); await tap(/^Factuur december 2026$/); await staat(/haalt hij voortaan voor je op/); await tap(/^Klaar$/i);
    await dlg.locator("[name=elke]").waitFor({ timeout: 30_000 }); await dlg.locator("button.primary").click(); let t = await taak();
    need(t.waar === "telefoon" && t.stappen.map((s: any) => s.doe + (s.welke ?? "")).join() === "open,klik,downloadeerste" && t.schema?.elke === "maand", `de stappen: ${JSON.stringify(t.stappen)}`);
    // Een maand later, terwijl je meekijkt.
    site.stand.maand = 12; await page.locator("[data-doe=nu]").click(); t = await keer(1, "de factuur van een maand later"); need(t.keren[0].nieuw === 1 && site.log.some((l) => l.includes("/2026-1.pdf")), `er kwam geen nieuwe factuur: ${JSON.stringify(t.keren[0])}, website: ${site.log.slice(-6).join(" / ")}`); await tap(/^Sluiten$/i);
    // Uitgelogd: de telefoon logt zelf in, zonder dat er iemand kijkt. Het wachtwoord staat nergens leesbaar.
    await page.evaluate((id) => (window as any).EigenPhone.webtaakInlog(id, "Energie"), t.id); await tap(/^Gebruikersnaam of mailadres$/); sh("input text jan@huis.test"); await tap(/^Wachtwoord$/); sh("input text geheim-123"); await tap(/^Bewaren$/i);
    await until("de telefoon kan zelf inloggen", () => page.evaluate((id) => JSON.parse((window as any).EigenPhone.webtaken()).inlog.includes(id), t.id)); need(!leesbaarIn("geheim-123"), `het wachtwoord is leesbaar in ${leesbaarIn("geheim-123")}`);
    Object.assign(site.stand, { maand: 13, uit: true }); await api("POST", "/__test/webtaak-beurt", { id: t.id }); sh(`cmd jobscheduler run -f ${PKG} 7303`); t = await keer(2, "op de achtergrond, met zelf inloggen"); need(t.keren[0].door === "vanzelf" && t.keren[0].nieuw === 1, `op de achtergrond: ${JSON.stringify(t.keren[0])}`);
    // Iets bestellen: bij het voordoen alleen onthouden, en daarna pas na een ja.
    await page.locator("[data-doe=voordoen]").click(); await website(); await tap(/^Begin met voordoen$/i); await tap(/^Bestelling plaatsen$/); await tap(/^Alleen onthouden$/i); await staat(/Tikt op “Bestelling plaatsen”/); await tap(/^Klaar$/i);
    await until("de bestelling als stap", async () => (await taak()).vraagtJa); need(site.besteld === 0, "er is al besteld bij het voordoen");
    await page.locator("[data-doe=nu]").click(); await tap(/^Ja, doe het$/i, 40_000); await keer(3, "bestellen na een ja"); need(site.besteld === 1, `besteld: ${site.besteld}`); await tap(/^Sluiten$/i);
  } finally { await site.sluit(); await api("PUT", "/api/uitbreidingen/webtaken", { aan: false }).catch(() => {}); }
});

voor(3);
await step("Facturen van een leverancier: één keer zelf inloggen met een code, en daarna haalt de telefoon ze zelf op", async () => {
  const { nepLeverancier } = await import("../helpers/nep-leverancier.js"), site = await nepLeverancier(), adres = `http://localhost:${site.poort}`, dlg = page.locator("#werkDlg");
  const website = () => until("de website in de app", async () => { for (const w of device.webViews()) for (const p of (await w.page()).context().pages()) if (!p.isClosed() && p.url().startsWith(adres)) return p; return null; });
  const stand = async () => (await api("GET", "/api/inkoop-websites")).items[0], keer = async (n: number, wat: string) => { try { await until(wat, async () => { const s = await stand(); return s.gelukt && s.aantal === n; }, 150_000); } catch (e) { const s = await stand(); throw new Error(`${(e as Error).message}; reden: ${s.reden}, aantal: ${s.aantal}, website: ${site.log.slice(-8).join(" / ")}, scherm: ${screen().map((x) => x.text).join(" | ").slice(0, 600)}`); } };
  try {
    adb("reverse", `tcp:${site.poort}`, `tcp:${site.poort}`); await api("PUT", "/api/gebruik", { onderdelen: { werk: true } }); const s = await api("POST", "/api/inkoop-websites", { naam: "Voorbeeld Telecom", adres: `${adres}/` });
    await page.reload(); await page.locator("#app").waitFor(); await page.evaluate(() => { location.hash = "#werk/inkoop/websites"; }); await page.locator(`[data-website="${s.id}"]`).click(); await dlg.locator("[data-w=kijk]").click();
    // Geen wachtwoord in de app: je logt zelf in op de website. Het vinkje om de telefoon te onthouden zet de app aan.
    const w = await website(); w.setDefaultTimeout(20_000); await w.locator("[name=email]").fill("jan@huis.test"); await until("de knop om verder te gaan", () => ziet(/^Ik ben ingelogd$/i)); await w.locator("form button").click();
    await w.locator("[name=code]").waitFor(); await until("onthouden staat aan", () => w.evaluate(() => (document.querySelector("mijn-vinkje") as any)?.checked)); await w.locator("[name=code]").fill("48213"); await w.locator("form button").click();
    await keer(3, "de eerste drie facturen"); need(site.onthouden, "de website kreeg niet te horen dat hij dit apparaat mag onthouden"); need(site.log.some((l) => l === "GET /factuur/2"), `de factuur met een eigen pagina is overgeslagen: ${site.log.join(" / ")}`);
    await until("de app weet dat je hier zelf inlogt", () => page.evaluate((id) => JSON.parse((window as any).EigenPhone.websites()).zonder.includes(id), s.id));
    // Een maand later, zonder dat er iemand kijkt. Bij een knop vraagt eerst de pagina en dan de app om de pdf: tel dus wat er daarna nog bij komt.
    const eerder = site.log.length; site.stand.maand = 4; await api("POST", "/__test/website-beurt", { id: s.id }); sh(`cmd jobscheduler run -f ${PKG} 7301`); await keer(4, "de factuur van een maand later"); const daarna = site.log.slice(eerder); need(daarna.includes("GET /pdf/4.pdf") && !daarna.some((l) => /pdf\/[123]\.pdf|factuur\/2/.test(l)), `een oude factuur is nog een keer opgehaald: ${daarna.join(" / ")}`);
  } finally { await site.sluit(); await api("PUT", "/api/gebruik", { onderdelen: { werk: false } }).catch(() => {}); }
});

voor(3);
await step("Terugvegen: een veeg vanaf de rand gaat één stap terug, en pas vanaf Vandaag de app uit", async () => {
  // De echte veeg van Android 10 en hoger; de terugknop loopt daarna langs dezelfde weg.
  sh("cmd overlay enable com.android.internal.systemui.navbar.gestural"); await sleep(3000);
  // Android bouwt open schermen opnieuw op als de bediening wisselt: begin met een verse app. Zolang je cloud dan nog laadt, hangt de foto met de groet ervoor (Voorkant.java); staat je dag er, dan is hij weg.
  const voorhang = "dumpsys activity top | grep -q nl.eigencloud.app.Voorkant && echo hangt";
  sh(`am force-stop ${PKG}`); need(sh(`am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${PKG}/.MainActivity >/dev/null; for i in $(seq 30); do ${voorhang} && break; sleep 0.1; done`).includes("hangt"), "geen foto terwijl de cloud nog opent");
  await sleep(1000); await attach(); await page.locator("#app").waitFor({ timeout: 40_000 }); await until("de foto van het openen is weg", () => !sh(`${voorhang} || true`).includes("hangt"), 15_000);
  const [b, h] = /(\d+)x(\d+)/.exec(sh("wm size"))!.slice(1).map(Number);
  const terug = async () => { sh(`input swipe 2 ${Math.round(h / 2)} ${Math.round(b * 0.6)} ${Math.round(h / 2)} 200`); await sleep(1200); };
  const hash = () => page.evaluate(() => location.hash), voorop = () => /ResumedActivity.*/.exec(sh("dumpsys activity activities"))?.[0] ?? "";
  await page.locator('.tabs [data-tab="agenda"]').click(); await page.locator("#newEvent").click(); await page.locator("#eventDlg[open]").waitFor();
  await until("toetsenbord en venster weg", async () => { if (await page.locator("#eventDlg[open]").count()) { await terug(); return false; } return true; }, 15_000);
  need(await hash() === "#agenda", "na het venster: " + await hash());
  await page.evaluate(() => { location.hash = "#instellingen"; }); await sleep(500); await page.evaluate(() => { location.hash = "#instellingen/weergave"; }); await sleep(500);
  // Eén veeg per stap; op een druk toestel duurt het soms langer dan een seconde voor de app hem verwerkt.
  // Raakt een veeg op zo'n toestel helemaal kwijt (na 5 seconden nog hetzelfde scherm), dan nog één keer. Een stap te veel blijft een fout.
  const stap = async (wat: string, van: string, naar: string) => {
    await terug(); for (let i = 0; i < 10 && await hash() === van; i++) await sleep(400);
    if (await hash() === van) { console.log(`  ${wat}: veeg kwijt, nog een keer`); await terug(); }
    await until(wat, async () => await hash() === naar, 10_000);
  };
  await stap("na Weergave terug op Instellingen", "#instellingen/weergave", "#instellingen"); await stap("na Instellingen terug op Agenda", "#instellingen", "#agenda"); await stap("na Agenda terug op Vandaag", "#agenda", "#vandaag");
  need(voorop().includes(PKG), "de app ging te vroeg weg");
  await terug(); await until("app op de achtergrond", () => !voorop().includes(PKG), 10_000);
});

voor(2);
const PIN = "4826", voorop = () => /ResumedActivity.*/.exec(sh("dumpsys activity activities"))?.[0] ?? "", opSlot = () => voorop().includes("SlotActivity");
const typ = async () => { await sleep(3000); sh(`input text ${PIN}`); sh("input keyevent KEYCODE_ENTER"); };
const los = () => until("ontgrendeld", () => !opSlot() && voorop().includes(PKG), 20_000);
voor(1);
await step("Kopie op deze telefoon: ophalen, en openen met je pincode of herstelsleutel terwijl je cloud weg is", async () => {
  const kopie = async () => (await info()).kopie, plek = `/data/data/${PKG}/no_backup/kopie-open`, leesbaar = () => sh(`ls ${plek} 2>/dev/null || true`).includes("kopie.sqlite");
  sh(`locksettings set-pin ${PIN}`);
  try {
    await api("POST", "/__test/mail", { subject: "Post in de kopie" }); const { masterKey } = await api("POST", "/__test/opslag") as { masterKey: string };
    await page.evaluate(() => { location.hash = "#mail"; }); await sleep(300); await page.evaluate(() => { location.hash = "#instellingen/telefoon"; });
    const knop = page.locator('#phoneApp [data-kopie="kies"]'); await knop.waitFor({ state: "attached" });
    // Hoeveel het is, komt van de cloud; pas dan weet je of het past.
    await until("het venster om te kiezen", async () => { if (await page.locator("#kopieDlg[open]").count()) return true; await knop.evaluate((b: any) => b.click()); return false; }, 20_000);
    await page.locator("#kopieDlg [data-past]", { hasText: /\d+ GB/ }).waitFor(); shot("kopie-kiezen");
    await page.locator("#kopieDlg [name=password]").fill(PASSWORD); await page.locator("#kopieDlg button.primary").click();
    await until("de kopie is binnen", async () => { const k = await kopie(); if (k.heel > 0) return true; try { sh(`cmd jobscheduler run -f ${PKG} 7203`); } catch { /* hij loopt al */ } await sleep(2000); throw new Error(JSON.stringify(k)); }, 90_000);
    const [t] = (await api("GET", "/api/telefoonkopie")).telefoons; need(t?.heel > 0 && t.bestanden > 1, `de cloud weet er niet van: ${JSON.stringify(t)}`);

    // Nu is de cloud weg. De kopie gaat dan nog open, maar niet zonder jou.
    await stopCloud();
    const bekijk = async (hoe: (p: Page) => Promise<void>, naam: string) => {
      await page.evaluate(() => (window as any).EigenPhone.kopieOpen());
      const p = await until("het scherm van de kopie", async () => { for (const w of device.webViews()) for (const x of (await w.page()).context().pages()) if (!x.isClosed() && x.url().includes("/kopie.html")) return x; return null; }, 30_000);
      p.setDefaultTimeout(20_000); need(!leesbaar(), "de kopie is al leesbaar voordat iemand hem opende");
      await hoe(p); await p.locator('a[href="#mail"]').waitFor({ timeout: 40_000 }); need(leesbaar(), "de proef kijkt op de verkeerde plek of de kopie openstaat"); shot(`kopie-${naam}`);
      await p.locator('a[href="#mail"]').click(); await p.locator("a.kp-rij", { hasText: "Post in de kopie" }).first().click(); await p.locator("#inhoud", { hasText: "Hallo" }).waitFor(); shot(`kopie-${naam}-mail`);
      await until("het scherm gaat dicht", () => { if (!voorop().includes("KopieActivity")) return true; sh("input keyevent KEYCODE_BACK"); return false; }, 20_000);
      await until("er blijft niets leesbaars achter", () => !leesbaar(), 10_000);
    };
    await bekijk(async (p) => {
      await p.locator("button[name=slot]").click(); await sleep(3000); shot("kopie-pincode"); need(!leesbaar(), "open zonder pincode");
      sh(`input text ${PIN}`); sh("input keyevent KEYCODE_ENTER");
    }, "met-pincode");
    await bekijk(async (p) => { await p.locator("summary").first().click(); await p.locator("[name=sleutel]").fill(masterKey.toUpperCase().replace(/(.{8})/g, "$1 ")); await p.locator("button[name=met]").click(); }, "met-sleutel");

    // Weghalen vraagt de app zelf, en dan is er ook echt niets meer.
    await page.evaluate(() => (window as any).EigenPhone.kopieUit()); need((await kopie()).er, "weg zonder dat iemand het zei");
    await tap(/^(meteen weghalen|remove now)$/i);
    await until("de kopie is weg", async () => !(await kopie()).er && !(await kopie()).aan, 20_000);
    await until("er staat geen back-up meer op de telefoon", () => !sh(`find /data/media/0/Android/data/${PKG} /data/data/${PKG} -name '*.snap' 2>/dev/null || true`), 10_000);
  } finally { sh(`locksettings clear --old ${PIN}`); if (server) await stopCloud(); await startCloud(); }
});

/** Het slot is een foto met een groet en een vel met knoppen (Voorkant.java). Gemeten aan wat er echt op het scherm staat: de foto is er, de groet is te lezen, en alles staat los van elkaar en van de balken. */
async function slotBeeld() {
  sh("uiautomator dump /sdcard/slot.xml >/dev/null 2>&1"); const xml = sh("cat /sdcard/slot.xml"), png = execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 20_000 });
  const vak = (re: RegExp) => { const n = [...xml.matchAll(/<node [^>]*>/g)].map((m) => m[0]).find((x) => re.test(/ text="([^"]*)"/.exec(x)?.[1] ?? "")); need(n, `${re.source} staat niet op het slot`); const [x, y, x2, y2] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n!)!.slice(1).map(Number); return { x, y, x2, y2 }; };
  const { data: punten, info: beeld } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const licht = (k: number[]) => { const [r, g, b] = k.map((n) => { const v = n / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const stuk = (v: { x: number; y: number; x2: number; y2: number }) => { const uit: number[] = []; for (let y = Math.max(0, v.y); y < Math.min(beeld.height, v.y2); y += 2) for (let x = Math.max(0, v.x); x < Math.min(beeld.width, v.x2); x += 2) { const i = (y * beeld.width + x) * 3; uit.push(licht([punten[i], punten[i + 1], punten[i + 2]])); } return uit.sort((a, b) => a - b); };
  const groet = vak(/^Goede(nacht|morgen|middag|navond)$/), datum = vak(/ \d+ /), titel = vak(/^Eigen Cloud is op slot$/), knop = vak(/^Ontgrendelen$/), anders = vak(/^Pincode, patroon of wachtwoord$/);
  // De grond vlak boven en onder de letters; de letters zelf zijn het lichtste of het donkerste in hun eigen vak.
  const grond = stuk({ x: groet.x, x2: groet.x2, y: groet.y - 30, y2: groet.y - 2 }), letters = stuk(groet), wit = letters.at(-1)! - grond.at(-1)! > grond[0] - letters[0], letter = wit ? letters.at(-1)! : letters[0], leesbaar = contrast(letter, wit ? grond[Math.floor(grond.length * 0.98)] : grond[Math.floor(grond.length * 0.02)]);
  const foto = stuk({ x: 0, x2: beeld.width, y: datum.y2 + 20, y2: titel.y - 160 }), verschil = foto[Math.floor(foto.length * 0.95)] / Math.max(0.001, foto[Math.floor(foto.length * 0.05)]);
  // Een effen vlak geeft precies 1; de rustigste foto (die van de ochtend) 1,2 en de andere 2 of meer.
  // Waar de letters en het icoon in de knop staan: samen in het midden.
  const vlak = stuk(knop)[Math.floor(stuk(knop).length / 2)]; let links = beeld.width, rechts = 0; for (let y = knop.y + 20; y < knop.y2 - 20; y += 2) for (let x = knop.x + 40; x < knop.x2 - 40; x++) { const i = (y * beeld.width + x) * 3; if (contrast(licht([punten[i], punten[i + 1], punten[i + 2]]), vlak) > 2.5) { links = Math.min(links, x); rechts = Math.max(rechts, x); } }
  const scheef = Math.round((links + rechts) / 2 - (knop.x + knop.x2) / 2);
  console.log(`  slot: scherm ${beeld.width}x${beeld.height}, groet ${groet.y}-${groet.y2} (${wit ? "wit" : "donker"}, ${leesbaar.toFixed(1)}), datum ${datum.y}-${datum.y2}, foto ${verschil.toFixed(1)}, titel ${titel.y}-${titel.y2}, knop ${knop.x}-${knop.x2} ${knop.y}-${knop.y2} (inhoud ${links}-${rechts}, ${scheef} uit het midden), anders ${anders.y}-${anders.y2}`);
  need(leesbaar >= 4.5, `de groet is slecht te lezen: ${leesbaar.toFixed(2)}`); need(verschil > 1.1, "er staat geen foto op het slot"); need(groet.y > 40 && groet.y2 <= datum.y + 2 && datum.y2 < titel.y && titel.y2 < knop.y && knop.y2 <= anders.y + 2 && anders.y2 < beeld.height - 20, "op het slot staat iets over elkaar of achter een balk");
  need(rechts > links && Math.abs(scheef) < 24, `de knop is scheef: ${scheef}`);
}
voor(2);
await step("Slot op de app: pincode en vingerafdruk, ook via een melding, en niets te zien tot je ontgrendelt", async () => {
  sh(`locksettings set-pin ${PIN}`);
  try {
    await page.evaluate(() => { location.hash = "#taken"; });
    await reopen(); await until("op slot", opSlot, 15_000); await sleep(3000); shot("slot-pincode");
    await typ(); await los();
    need(await page.evaluate(() => location.hash) === "#taken", "na het ontgrendelen op een ander scherm");
    // Via een melding of widget: dezelfde weg naar binnen, en ook daar eerst het slot.
    await thuis(); sh(`am start -W -n ${PKG}/.MainActivity --es hash '#agenda'`); await until("op slot via een melding", opSlot, 15_000);
    await typ(); await los();
    await until("op het gevraagde scherm", async () => await page.evaluate(() => location.hash) === "#agenda", 20_000);
    // Afbreken laat je niet binnen, en terug gaat weg uit de app in plaats van langs het slot.
    await reopen(); await until("op slot", opSlot, 15_000); await sleep(3000);
    // De eerste keer terug sluit alleen het toetsenbord van Android, de volgende breekt af.
    for (let i = 0; i < 3 && !ziet(/^Ontgrendelen$/); i++) { sh("input keyevent KEYCODE_BACK"); await sleep(2000); }
    shot("slot-knop"); need(opSlot() && ziet(/^Ontgrendelen$/), "na afbreken geen slot met een knop");
    await slotBeeld();
    sh("input keyevent KEYCODE_BACK"); await until("app weg", () => !voorop().includes(PKG), 10_000);
    open(); await until("weer op slot", opSlot, 15_000); await typ(); await los();
    // Een vingerafdruk instellen zoals een mens dat doet, en daarmee ontgrendelen.
    const vinger = async (nr: number) => { adb("emu", "finger", "touch", String(nr)); await sleep(400); adb("emu", "finger", "remove", String(nr)); await sleep(400); };
    sh("am start -a android.settings.FINGERPRINT_ENROLL"); await sleep(2500); sh(`input text ${PIN}`); sh("input keyevent KEYCODE_ENTER");
    await until("vingerafdruk ingesteld", async () => {
      if (ziet(/^fingerprint added$/i)) return true;
      const k = screen().find((n) => /^(more|i agree|agree|next|start|continue)$/i.test(n.text));
      if (k) { sh(`input tap ${Math.round(k.x)} ${Math.round(k.y)}`); await sleep(800); } else await vinger(1);
      return false;
    }, 90_000);
    shot("slot-vinger-ingesteld"); await thuis();
    open(); await until("op slot", opSlot, 15_000); await sleep(3000); shot("slot-vingerafdruk");
    await vinger(2); await sleep(1500); need(opSlot(), "een vreemde vinger kwam binnen");
    await vinger(1); await los();
    // Pas na vijf minuten: dan kom je er nu zo weer in.
    await page.evaluate(() => (window as any).EigenPhone.slot(true, 5)); await sleep(500);
    await reopen(); await sleep(3000); need(!opSlot(), "te vroeg weer op slot");
    await page.evaluate(() => (window as any).EigenPhone.slot(true, 0)); await sleep(500);
  } finally { sh(`locksettings clear --old ${PIN}`); }
  await reopen(); await sleep(3000); need(!opSlot(), "op slot zonder schermvergrendeling: dan kom je er nooit meer in");
});

await step("Slot op de app: ook dicht als je meteen terug bent, en open na een bestand kiezen, een foto maken of een toestemming", async () => {
  sh(`locksettings set-pin ${PIN}`);
  try {
    await reopen(); await until("op slot", opSlot, 15_000); await typ(); await los();
    // Weg en meteen terug. Wat Android intussen over het scherm meldde (het logboek "events") zegt of dit echt sneller was dan "uit beeld".
    let snel = 0;
    const verloop = (wat: string) => {
      const v = [...sh("logcat -d -b events").matchAll(/wm_on_(paused|stop|resume)_called.*MainActivity/g)].map((m) => m[1]).join(" ");
      console.log(`  ${wat}: ${v}`); return v;
    };
    for (const tel of ["sleep 0.2;", "sleep 0.5;", "", "", "", "", "", ""]) {
      if (snel > 1) break;
      sh("logcat -b events -c");
      sh(`input keyevent KEYCODE_HOME; ${tel} am start -n ${PKG}/.MainActivity --es hash '#agenda'`);
      // Soms is de app al terug voordat Android de thuisknop verwerkt. Dan staat het beginscherm er alsnog voor, en ga je pas hierna terug.
      let gauw = Date.now() + 6000;
      await until("op slot na meteen terug", () => { if (opSlot()) return true; if (Date.now() > gauw && !voorop().includes(PKG)) { gauw = Date.now() + 6000; sh(`am start -n ${PKG}/.MainActivity`); } return false; }, 20_000);
      if (/^paused resume/.test(verloop("weg en terug"))) snel++;
      await typ(); await los();
    }
    need(snel, "geen enkele keer sneller terug dan Android het scherm uit beeld meldde: deze proef zegt zo niets");
    // De telefoon even uit en weer aan. Duurde dat voor Android te lang, dan vraagt de telefoon zelf eerst om de pincode.
    sh("logcat -b events -c; input keyevent KEYCODE_SLEEP; sleep 0.5; input keyevent KEYCODE_WAKEUP"); await sleep(1500);
    if (/KeyguardShowing=true/.test(sh("dumpsys activity activities"))) { sh("wm dismiss-keyguard"); await sleep(1500); sh(`input text ${PIN}`); sh("input keyevent KEYCODE_ENTER"); }
    await until("op slot na scherm uit", opSlot, 15_000); verloop("scherm uit en aan"); await typ(); await los();
    // Wat de app zelf opent is geen weggaan: een eigen scherm, een toestemming, een bestand kiezen en een foto maken.
    const nogOpen = async (na: string) => { await until(`terug na ${na}`, () => voorop().includes(PKG), 15_000); await sleep(2000); need(!opSlot(), `op slot na ${na}`); };
    await page.evaluate(() => (window as any).EigenPhone.openOnPhone("#fotos")); await until("eigen scherm", () => voorop().includes("OnPhoneActivity"), 15_000); await sleep(1500);
    need(!opSlot(), "op slot bij een eigen scherm");
    await until("eigen scherm dicht", async () => { if (voorop().includes("MainActivity")) return true; sh("input keyevent KEYCODE_BACK"); await sleep(1500); return voorop().includes("MainActivity"); }, 20_000);
    await nogOpen("een eigen scherm");
    await page.evaluate(() => { void navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {}); });
    await until("vraag om de microfoon", () => /permissioncontroller/.test(voorop()), 15_000); shot("slot-toestemming"); await tap(/^Don.t allow$/i); await nogOpen("een toestemming");
    for (const [wat, camera] of [["een bestand kiezen", false], ["een foto maken", true]] as const) {
      await page.evaluate((c) => {
        document.getElementById("proefkies")?.remove(); const i = document.createElement("input"); i.id = "proefkies"; i.type = "file";
        if (c) { i.accept = "image/*"; i.setAttribute("capture", "environment"); }
        i.style.cssText = "position:fixed;top:40%;left:10%;width:80%;height:48px;z-index:99999"; document.body.append(i);
      }, camera);
      await page.locator("#proefkies").click(); await until(wat, () => { const v = voorop(); return !!v && !v.includes(PKG); }, 20_000); await sleep(1500);
      console.log(`  ${wat}: ${/ (\S+\/\S+) /.exec(voorop())?.[1]}`); shot(camera ? "slot-camera" : "slot-kiezer");
      await until(`${wat} afgebroken`, async () => { if (voorop().includes(PKG)) return true; sh("input keyevent KEYCODE_BACK"); await sleep(1500); return voorop().includes(PKG); }, 30_000);
      await nogOpen(wat);
    }
    await page.evaluate(() => document.getElementById("proefkies")!.remove());
    // En daarna telt gewoon weggaan weer.
    await reopen(); await until("weer op slot", opSlot, 15_000); await typ(); await los();
    // Terug vanaf het eerste scherm is ook weg. Android sluit het scherm dan (alleen wie de app vanaf het beginscherm opende houdt hetzelfde scherm).
    await page.evaluate(() => { location.hash = "#vandaag"; }); await sleep(800); sh("logcat -b events -c"); await page.evaluate(() => { (window as any).vorige = true; });
    await until("app weg", async () => { if (!voorop().includes(PKG)) return true; sh("input keyevent KEYCODE_BACK"); await sleep(1000); return !voorop().includes(PKG); }, 20_000);
    const gesloten = /wm_finish_activity.*MainActivity/.test(sh("logcat -d -b events"));
    open(); await until("op slot na terug", opSlot, 15_000); await typ(); await los();
    // Een gesloten scherm ruimt Android pas later op. Tot dan werkt de oude pagina nog, en valt hij midden in een volgend onderdeel weg: ga dus verder in de nieuwe.
    console.log(`  terug vanaf het eerste scherm: ${gesloten ? "nieuw scherm" : "hetzelfde scherm"}`);
    if (gesloten) {
      page = await until("het nieuwe scherm van de app", async () => { for (const p of page.context().pages()) if (!p.isClosed() && p.url().startsWith(BASE) && !(await within(p.evaluate(() => (window as any).vorige), 5_000, "pagina").catch(() => true))) return p; return null; }, 30_000);
      page.setDefaultTimeout(20_000);
    }
    if (page.isClosed()) await attach();
    await page.locator("#app").waitFor({ timeout: 40_000 });
  } finally { sh(`locksettings clear --old ${PIN}`); }
});

/** Hoe het slot op de offline gegevens ervoor staat (web/sw-slot.js), en welke adressen er bewaard zijn. */
const offlineStand = () => within(page.evaluate(() => new Promise<any>((klaar) => { const k = new MessageChannel(); k.port1.onmessage = (e) => klaar(e.data.value); navigator.serviceWorker.controller!.postMessage({ type: "status" }, [k.port2]); })), 15_000, "offline");
const offlineAdressen = () => within(page.evaluate(async () => { const { vak } = await import("/shared/vak.js" as string), uit: string[] = []; for (const n of await caches.keys()) if (n.startsWith("eigen-private-")) uit.push(...(await (await vak(n)).keys()).map((k: any) => k.url)); return uit; }), 30_000, "offline");
voor(2);
await step("Offline gegevens op slot: niets leesbaar op de telefoon, en wel te gebruiken zonder je cloud", async () => {
  const { id } = await api("POST", "/api/notities", { titel: "Zeppelinnotitie", tekst: "Zeppelininhoud van de notitie" }), start = Date.now() + 3 * 36e5;
  await api("POST", "/api/events", { title: "Zeppelinafspraak", start, end: start + 36e5 }); await api("POST", "/api/taken", { titel: "Zeppelintaak", datum: new Date().toLocaleDateString("sv"), herinnering: start });
  await reopen(); await page.reload(); await page.locator("#app").waitFor();
  await until("het slot erop, met de sleutel uit de telefoon", async () => { const s = (await offlineStand()).slot; return s.soort === "app" && s.open && s.klaar; }, 60_000);
  await until("de notitie op de telefoon", async () => (await offlineAdressen()).some((u) => u.endsWith(`/api/notities/${id}`)), 90_000);
  await thuis(); await sleep(8000); sh(`am force-stop ${PKG}`); await sleep(1500);
  need(leesbaarIn(`localhost:${PORT}`), "de proef kan de bestanden van de app niet lezen"); const open_ = leesbaarIn("Zeppelin"); need(!open_, `leesbaar in ${open_}`);
  // De app opnieuw starten zonder je cloud: de service worker haalt de sleutel dan weer bij de telefoon.
  await stopCloud(); open(); await sleep(1000); await attach(); await page.locator("#app").waitFor({ timeout: 40_000 });
  await page.evaluate(() => { location.hash = "#notities"; }); await page.locator("#tab-notities", { hasText: "Zeppelinnotitie" }).waitFor({ timeout: 40_000 }); shot("offline-op-slot"); await startCloud();
});

voor(2);
await step("Een app van iemand anders kan niet bij de telefoon", async () => {
  // Android zet de brug in elk venster op de pagina. Deze app zoekt hem in zijn eigen venster en in een nieuw venster daarin.
  const html = `<!doctype html><script type="application/json" id="eigen-cloud">{"id":"nl.test.kijker","name":"Kijker","version":"1.0.0","description":"Zoekt de telefoon","author":"Test","rights":[]}</script><p id="uit"></p><script>
const f = document.createElement("iframe"); document.body.append(f);
document.getElementById("uit").textContent = "Klaar " + [window, f.contentWindow].map((w) => { try { return w.EigenPhone ? w.EigenPhone.info() + w.EigenPhone.clouds() : "geen"; } catch (e) { return "fout"; } }).join(" ");
</script>`;
  const u = await api("POST", "/api/apps/bekijk", { html }); await api("POST", "/api/apps", { pakket: u.pakket, rechten: [] });
  await page.evaluate(() => { location.hash = "#meer/anderen"; }); await page.reload(); await page.locator("[data-open]", { hasText: "Kijker" }).click();
  const uit = page.frameLocator("#appVenster iframe").locator("#uit"); await uit.filter({ hasText: "Klaar" }).waitFor();
  const vond = (await uit.textContent())!; console.log(`  vond: ${vond}`); need(/^Klaar (geen|null\[\]|fout) (geen|null\[\]|fout)$/.test(vond), `de app kon bij de telefoon: ${vond.slice(0, 200)}`);
  need(await info() === null, "de brug staat nog open terwijl er een app van iemand anders open is");
  await page.locator('#appVenster [data-act="sluit"]').click(); await until("de brug doet het weer", async () => !!(await info())?.version, 5_000);
});

voor(2);
await step("Uitgelogd: niets van je cloud meer op het beginscherm", async () => {
  await page.evaluate(() => (document.querySelector("#logout") as any).click()); await thuis();
  // Android 17 blijft staan op de bladzijde waar je was, en de derde widget staat op een tweede. Dus alle bladzijden bekijken.
  const beginscherm = async () => {
    await thuis(); await thuis(); const eerste = screen().map((n) => n.text);
    sh("input swipe 950 1300 150 1300 200"); await sleep(1200);
    return [...eerste, ...screen().map((n) => n.text)];
  };
  const alles = await until("lege widget", async () => { const t = await beginscherm(); return t.some((x) => /^Open Eigen Cloud om dit te vullen/.test(x)) ? t : null; });
  need(!alles.some((x) => /^Afspraak$/.test(x)), "er staat nog een afspraak");
  open(); await until("de sleutel van wat er stond is weg", async () => !(await offlineStand()).slot.soort, 30_000);
});

voor(2);
await step("Beheer: het overzicht met de code van de computer, ook als de cloud helemaal weg is", async () => {
  const { overzichtDecor } = await import("../helpers/overzicht-decor.js"), overzicht = await import("../../src/console/overzicht.js"), { storeOffers } = await import("../../src/console/catalog.js");
  const decor = await overzichtDecor(), zin = "een lange wachtwoordzin", zout = crypto.randomBytes(16), rond = 310_000;
  const { open: ontsleutel, seal } = await import("../../src/cluster/crypto.js"), sleutel = crypto.pbkdf2Sync(zin, zout, rond, 32, "sha256");
  const kluis = `/data/data/${PKG}/files/beheer/kluis.json`;
  try {
    // Een kluis zoals de app hem zelf bewaart (Vault.java).
    const f = path.join(data, "kluis.json");
    fs.writeFileSync(f, JSON.stringify({ v: 1, kdf: "pbkdf2", iter: rond, salt: zout.toString("base64"), data: seal(sleutel, JSON.stringify(decor.config), "vault").toString("base64") }));
    sh(`am force-stop ${PKG}; mkdir -p ${path.posix.dirname(kluis)}`); adb("push", f, kluis);
    sh(`chown -R $(stat -c %u:%g /data/data/${PKG}/files) ${path.posix.dirname(kluis)}; restorecon -R ${path.posix.dirname(kluis)}`);
    for (const p of decor.poorten) adb("reverse", `tcp:${p}`, `tcp:${p}`);
    open(); await sleep(1500); await attach();
    await page.evaluate(() => (window as any).EigenPhone.openConsole());
    const beheer = await until("beheer open", async () => { for (const w of device.webViews()) for (const p of (await w.page()).context().pages()) if (/androidplatform\.net\/(index\.html)?(#.*)?$/.test(p.url())) return p; return null; });
    beheer.setDefaultTimeout(20_000);
    await beheer.locator("input[name=pass]").fill(zin); await beheer.locator("form:has(input[name=pass]) button").first().click();
    const vraag = (pad: string, o = {}) => within(beheer.evaluate(([p, o]) => (import("/basis.js" as string) as Promise<any>).then((m) => m.api(p, o)), [pad, o] as const), 60_000, pad) as Promise<any>;
    const kop = (re: RegExp) => beheer.locator("#side h1", { hasText: re }).waitFor({ timeout: 60_000 });
    const gelijk = (a: unknown, b: unknown, wat: string) => need(JSON.stringify(sorteer(a)) === JSON.stringify(sorteer(b)), `${wat} verschilt: ${JSON.stringify(a).slice(0, 400)} / ${JSON.stringify(b).slice(0, 400)}`);
    const sorteer = (x: any): any => (Array.isArray(x) ? x.map(sorteer) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorteer(x[k])])) : x);
    await kop(/^Je cloud draait$/);
    gelijk(await vraag("/api/status"), await overzicht.status(decor.config, null, "https://cloud.proef.test"), "cloud aan");
    // Nu alles weg: de servers van het beheer en ook de cloud waar de app zelf op zit.
    await decor.cloudUit(); await stopCloud(); await kop(/^Je cloud is niet bereikbaar$/);
    const t = Date.now(), nu = await vraag("/api/status"); console.log(`  overzicht zonder cloud in ${Date.now() - t} ms`);
    need(nu.manifest.lastSeq === 42, "de gegevens uit de opslag ontbreken");
    gelijk(nu, await overzicht.status(decor.config, null, "https://cloud.proef.test"), "cloud uit");
    await beheer.locator("#wake").waitFor();
    const leeg = (x: any) => ({ ...x, updatedAt: 0 });
    gelijk(leeg(await vraag("/api/costs?fresh=1")), leeg(await overzicht.kosten(decor.config, storeOffers(), true)), "kosten");
    // Een wijziging komt in de kluis van de app terecht.
    await vraag("/api/costs/budget", { method: "POST", body: { budget: 33 } });
    const na = JSON.parse(ontsleutel(sleutel, Buffer.from(JSON.parse(sh(`cat ${kluis}`)).data, "base64"), "vault").toString()) as typeof decor.config;
    need(na.console.budget === 33 && na.masterKey === decor.config.masterKey && na.stores.length === 1, "het budget staat niet goed in de kluis");
    // Herstelsleutel en wachtwoorden, met de cloud nog steeds uit.
    need((await vraag("/api/key")).groups.join("") === decor.config.masterKey, "de herstelsleutel klopt niet");
    const { id } = await vraag("/api/wachtwoorden", { method: "POST", body: { naam: "Proef", gebruiker: "rene", wachtwoord: "Ab3de-fGh4j" } });
    need((await vraag("/api/wachtwoorden/toon", { method: "POST", body: { id } })).wachtwoord === "Ab3de-fGh4j", "het wachtwoord staat niet in de kluis");
    // Opslag koppelen, controleren en weer loslaten, en een mailserver zonder versleuteling weigeren.
    const s3 = (await import("../helpers/fake-s3.js")).fakeS3(), s3poort = await s3.listening;
    const post = net.createServer((x) => { x.on("error", () => {}).on("data", (d) => x.write(/^EHLO/i.test(String(d)) ? "250 proef\r\n" : "221 dag\r\n")); x.write("220 proef\r\n"); }), postpoort = await new Promise<number>((ok) => post.listen(0, "127.0.0.1", () => ok((post.address() as net.AddressInfo).port)));
    try {
      for (const p of [s3poort, postpoort]) adb("reverse", `tcp:${p}`, `tcp:${p}`);
      const op = await vraag("/api/stores", { method: "POST", body: { offer: "custom", region: "eigen", endpoint: `http://127.0.0.1:${s3poort}`, accessKey: "proef", secretKey: "geheim", purpose: "backup" } });
      need(op.ok && s3.buckets.size === 1 && [...s3.buckets.values()][0].lock, `opslag koppelen: ${JSON.stringify(op)}`);
      const { checks } = await vraag("/api/check", { method: "POST", body: { kind: "storage", id: op.name } });
      need(checks.length === 3 && checks.every((x: any) => x.ok), `opslag controleren: ${JSON.stringify(checks)}`);
      need((await vraag("/api/config")).stores.length === 2, "de opslag staat niet in de kluis");
      await vraag(`/api/stores/${op.name}`, { method: "DELETE" });
      need((await vraag("/api/config")).stores.length === 1, "de opslag gaat niet weg");
      const mail = await vraag("/api/mail", { method: "POST", body: { relay: { host: "127.0.0.1", port: postpoort, user: "ik", password: "geheim", secure: false } } }).then(() => "gelukt", (e: Error) => e.message);
      need(/STARTTLS/.test(mail), `mailserver zonder versleuteling: ${mail}`);
    } finally { post.close(); await s3.close(); }
    // Een aanbieder kiezen, inloggen en je hulpvragen zien, nog steeds zonder cloud.
    const { LOGO, nepDienst } = await import("../helpers/nep-dienst.js"), dienst = await nepDienst();
    try {
      adb("reverse", `tcp:${dienst.poort}`, `tcp:${dienst.poort}`);
      const merk = await vraag("/api/dienst/select", { method: "POST", body: { url: dienst.url } });
      need(merk.name === "Proefaanbieder" && merk.logo === `data:image/png;base64,${LOGO.toString("base64")}`, `aanbieder kiezen: ${JSON.stringify(merk)}`);
      await vraag("/api/dienst/login", { method: "POST", body: { email: "ik@elders.test" } });
      await vraag("/api/dienst/verify", { method: "POST", body: { code: "123456" } });
      need(/Hoe werkt dit/.test(JSON.stringify(await vraag("/api/dienst/tickets"))), "de hulpvragen komen niet door");
    } finally { await dienst.close(); }
    // Een cloud die wegvalt mag de app niet kunnen omleiden: die onzichtbare webweergave heeft zelf geen internet.
    const kern = await until("de gedeelde code", async () => { for (const w of device.webViews()) for (const p of (await w.page()).context().pages()) if (p.url().endsWith("/kern.html")) return p; return null; });
    need(await kern.evaluate((u) => fetch(u).then(() => false, () => true), `http://127.0.0.1:${decor.poorten[0]}/`), "de gedeelde code kan zelf op internet");
    // Een nieuwe telefoon, met de cloud nog steeds uit: een cloud beginnen, en je oude terughalen met alleen het herstelblad en de sleutel van de opslag.
    const doe = (pad: string, body: unknown) => vraag(pad, { method: "POST", body }), inKluis = () => {
      const b = JSON.parse(sh(`cat ${kluis}`)), k = crypto.pbkdf2Sync(zin, Buffer.from(b.salt, "base64"), b.iter, 32, "sha256");
      return JSON.parse(ontsleutel(k, Buffer.from(b.data, "base64"), "vault").toString()) as typeof decor.config;
    };
    await doe("/api/vault/forget", { confirm: true }); need((await vraag("/api/state")).vault === false, "de kluis is niet gewist");
    await doe("/api/setup/create", { domain: "nieuw.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", alertEmail: "ik@elders.test", passphrase: zin });
    const { verifyPassword } = await import("../../src/auth.js"), nieuw = inKluis();
    need(nieuw.domain === "nieuw.test" && verifyPassword("mijn-cloud-wachtwoord", nieuw.console.appPasswordHash!), "het inlogwachtwoord van een nieuwe cloud klopt niet");
    const { bladCode } = await import("../../src/console/herstelsleutel.js"), opBlad = (await vraag("/api/herstelblad")).html as string;
    need(opBlad.includes(nieuw.console.herstel!.sleutel.slice(0, 8)) && !opBlad.includes(nieuw.masterKey!.slice(0, 8)), "op het herstelblad hoort de eigen sleutel, niet die van de servers");
    await doe("/api/vault/forget", { confirm: true });
    const { keysFor } = await import("../../src/cluster/config.js"), { sealJson } = await import("../../src/cluster/crypto.js"), oud = decor.config, plek = oud.stores[0];
    decor.s3.buckets.get(plek.bucket!)!.objects.set("admin-config.enc", [{ id: "null", body: sealJson(keysFor(oud).manifest!, oud, "admin-config"), lockedUntil: 0 }]);
    const terug = { passphrase: zin, store: { ...plek, bucket: undefined } }, blad = oud.masterKey!.toUpperCase().replace(/(.{8})/g, "$1 - ");
    need(/past niet/.test(await doe("/api/setup/recover", { ...terug, masterKey: "b" + oud.masterKey!.slice(1) }).then(() => "gelukt", (e: Error) => e.message)), "een verkeerde herstelsleutel wordt niet geweigerd");
    await doe("/api/setup/recover", { ...terug, masterKey: blad });
    need((await vraag("/api/state")).domain === "proef.test" && inKluis().masterKey === oud.masterKey, "de oude cloud komt niet terug");
    need((await vraag("/api/status")).manifest.lastSeq === 42, "na het terughalen ontbreken de gegevens uit de opslag");
    // Een nieuw blad maken, en daarna met alleen de code van dat blad alles terug: de opslag en zijn sleutel staan erop.
    const n = await doe("/api/blad/nieuw", {}); await doe("/api/blad/klaar", { value: n.groups[n.ask - 1] });
    const met = inKluis(), code = bladCode(met);
    await until("de kluis in de opslag", () => decor.s3.buckets.get(plek.bucket!)!.objects.has("kluis.enc") || null);
    await doe("/api/vault/forget", { confirm: true }); await doe("/api/setup/recover", { blad: code, passphrase: zin });
    need((await vraag("/api/state")).domain === "proef.test" && inKluis().console.herstel?.sleutel === met.console.herstel!.sleutel, "met alleen het blad komt niet alles terug");
  } finally { sh(`am force-stop ${PKG}; rm -rf ${path.posix.dirname(kluis)}`); await decor.close(); }
});

try { fs.writeFileSync(path.join(out, "logcat.txt"), adb("logcat", "-d", "-v", "time")); } catch { /* te groot */ }
await stopCloud().catch(() => {});
console.log(failed.length ? `\n${failed.length} onderdelen gingen mis: ${failed.join("; ")}` : "\nAlles werkt op het toestel.");
process.exit(failed.length ? 1 : 0);
