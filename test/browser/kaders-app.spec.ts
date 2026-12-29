import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { vertaalBestand } from "../../src/taal/index.js";
import { meet, volgLaden } from "../helpers/kaders.js";
// Dezelfde meting als kaders.spec.ts, voor de pagina's die in de Android-app zelf zitten: het startscherm, Op deze telefoon en Gmail,
// met een nagebootste app erachter die lange namen en grote getallen teruggeeft.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });
const ORIGIN = "https://appassets.androidplatform.net", LANG = "Burgemeester van der Heijden-Oosterhuis en kinderen", ADRES = "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test";
const CLOUD = "https://cloud.van-der-heijden-oosterhuis-administratiekantoor.test", DAG = 864e5, NU = new Date().setHours(12, 0, 0, 0);
const AAN = { headers: { done: 12345, total: 123456 }, walkDone: false, bodies: { done: 1234, total: 123456 }, waitingForWifi: true };

const agenda = (id: number, o: object = {}) => ({ id, key: `k${id}`, name: `${LANG} ${id}`, account: ADRES, color: "#1a73e8", sync: true, writable: true, backup: true, type: "google", ...o });
const afspraak = (id: number, o: object = {}) => ({ id, calendar: 1, title: `Overleg met ${LANG}`, location: ADRES, begin: NU, end: NU + 36e5, allDay: false, color: "#1a73e8", ...o });
const verschil = [{ title: `Overleg met ${LANG}`, start: NU, what: "andere tijd en andere plaats" }];
/** Wat de app antwoordt op Op deze telefoon (OnPhoneActivity.java). */
const TELEFOON: Record<string, unknown> = {
  "agenda.status": { permitted: true, cloud: true, accounts: [{ name: ADRES, sync: { known: true, master: true, auto: false }, calendars: [agenda(1, { primary: true }), agenda(2, { sync: false, writable: false })] }],
    others: [agenda(3, { type: "eigen", writable: false })], backup: { on: true, months: 6, keep: 14, last: NU, events: 12345 }, eigenCloud: { on: true, skipFollowed: true } },
  "agenda.events": [afspraak(1), afspraak(2, { recurring: true }), afspraak(3, { calendar: 3, allDay: true, begin: NU, end: NU + 3 * DAG }), ...[4, 5, 6, 7].map((i) => afspraak(i, { begin: NU + i * DAG, end: NU + i * DAG + 36e5 }))],
  "agenda.event": { ...afspraak(1), start: NU, end: NU + 36e5, repeat: "WEEKLY", reminder: 45, description: ADRES },
  "agenda.backups": [{ key: "k1", name: LANG, account: ADRES, copies: [{ file: "a.ics", time: NU, events: 12345 }, { file: "b.ics", time: NU - DAG, events: 12344 }] }],
  "agenda.preview": { missing: 12, changed: 3, same: 12345, only: 4, calendar: LANG, missingList: verschil, changedList: verschil },
  "fotos.status": { cloud: true, gallery: { permitted: true, images: 123456, videos: 12345, bytes: 123e9 }, backup: { on: true, pending: 12345, blocker: "wacht op wifi en op de oplader" },
    takeout: { phase: "bezig", files: ["takeout-20261226T120000Z-001.zip", "takeout-20261226T120000Z-002.zip"], size: 123e9, total: 123456, position: 12345, added: 12000, duplicates: 345, failed: 12, withMeta: 12000, skipped: 45, waiting: "Wacht op wifi", otherGoogle: true, note: "Een van je bestanden is beschadigd." },
    cache: { on: true, months: 12, maxGb: 10, videos: true, mobile: false, originals: 12345, minis: 123456, miniBytes: 5e9, originalBytes: 5e10, total: 123456, recent: 12345, last: NU, error: "Er is te weinig ruimte op je telefoon" } },
  "fotos.page": { total: 12345, items: [1, 2, 3, 4].map((id) => ({ id, t: NU - id * 40 * DAG, f: `IMG_20261226_120000_${id}_schermafdruk.jpg`, v: id === 2, full: id === 3, h: false })) },
  "fotos.prepare": { ask: true }, "fotos.mappen": { mappen: [{ id: "1", naam: LANG, aan: true, aantal: 123456 }, { id: "2", naam: "Screenshots_van_mijn_vorige_telefoon_2026", aantal: 12 }] },
  "fotos.ruimte": { kan: true, klaar: true, aantal: 12345, bytes: 123e9, dagen: 30 },
  "opslag.status": { app: 123e9, free: 45e9, agenda: { bytes: 5e8, copies: 123 }, fotos: { mini: 5e9, originals: 5e10, index: 5e7 }, takeout: 5e8, parts: [{ name: "Taalmodel van de assistent", bytes: 5e9 }], gallery: { permitted: true, bytes: 123e9, images: 123456, videos: 12345 } },
};
const bericht = (id: string, o: object = {}) => ({ id, box: "all", date: NU, labels: ["\\Inbox", LANG, "Administratie en boekhouding"], fromName: LANG, fromAddr: ADRES, to: `${ADRES}, ${ADRES}`, cc: ADRES, subject: `${LANG}: uitnodiging voor de ledenvergadering`, snippet: `Beste ${LANG}`, attach: true, ...o });
/** Wat de app antwoordt op het Gmail-scherm (GmailActivity.java). */
const GMAIL: Record<string, unknown> = {
  "/api/state": { configured: true, address: ADRES, pending: 1234, status: { ...AAN, error: "Gmail antwoordt nu niet; de app probeert het later vanzelf opnieuw." }, settings: { months: 12, notify: true }, storage: 123e9, signature: `Groeten,\n${LANG}`,
    away: { on: true, active: true, until: NU + 9 * DAG, text: "Ik ben er even niet" }, outbox: [{ seq: 1, state: "failed", subject: LANG, to: [ADRES], error: "Het bericht is te groot voor de ontvanger." }, { seq: 2, state: "queued", subject: LANG, to: [ADRES, ADRES] }] },
  "/api/mailboxes": [{ view: "inbox", name: "Inbox", system: true, unread: 12345 }, { view: "label:Werk", name: LANG, system: false, unread: 12345 }], "/api/messages": { messages: [bericht("1"), bericht("2", { seen: true, flagged: true })], more: true },
  "/api/message": { ...bericht("1"), contentUrl: "about:blank", remoteImages: true, fetchError: "geen verbinding met Gmail", attachments: [{ name: `${LANG} - jaarrekening-en-begroting_2026.pdf`, size: 12e6, section: "2" }], thread: [{ id: "1", current: true, date: NU, fromName: LANG, snippet: LANG }, { id: "2", date: NU - DAG, fromAddr: ADRES }] },
  "/api/compose": { to: ADRES, subject: `Re: ${LANG}`, text: `\n\n${LANG}`, mode: "reply" }, "/api/account": { password: "abcd efgh ijkl mnop" },
  "/api/rules": [{ id: "r1", conditions: [{ field: "from", pattern: ADRES }], folder: "archive", label: LANG, read: true, star: true }],
};

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]]) test.describe(taal, () => {
  test.use({ locale });
  const fout: string[] = [];
  async function open(page: Page, pad: string) {
    await page.goto("about:blank"); await page.goto(`${ORIGIN}${pad}`);
  }
  async function kijk(page: Page, waar: string) { for (const x of await page.evaluate(meet) as string[]) fout.push(`${waar}: ${x}`); }
  test.beforeEach(async ({ page }) => {
    fout.length = 0;
    await page.route(`${ORIGIN}/**`, (route) => {
      // Zelfde volgorde als copyWebAssets in android/app/build.gradle, en dezelfde vertaling als scripts/taal-app.ts.
      const pad = new URL(route.request().url()).pathname, file = [`android/app/src/main/www${pad}`, `web-console${pad}`, `web${pad}`].find((f) => existsSync(f));
      if (!file) return route.fulfill({ status: 404 });
      return /\.(js|html)$/.test(file) ? route.fulfill({ contentType: file.endsWith("html") ? "text/html" : "text/javascript", body: vertaalBestand(taal, file, readFileSync(file, "utf8")) }) : route.fulfill({ path: file });
    });
    await page.addInitScript(volgLaden);
  });
  test.afterEach(() => { expect([...new Set(fout)].sort()).toEqual([]); });

  test(`het startscherm van de app valt niet buiten zijn kader (${taal})`, async ({ page }) => {
    const basis = { version: "1.177", device: "Samsung Galaxy S26 Ultra", android: "16", updates: { on: true, status: { available: "1.178", version: "1.178" } } };
    const standen: [string, object, string[]][] = [
      ["nieuw", {}, ["", "#keuzes"]], ["voorgekozen", { preset: CLOUD }, [""]], ["verbinden", { preset: CLOUD, presetAuto: true }, [""]],
      ["met kopie", { cloud: CLOUD, kopie: { er: true } }, ["#offline"]], ["verbonden", { cloud: CLOUD, console: true, dienst: CLOUD, dienstOwn: CLOUD, dienstName: LANG }, ["#keuzes", "#offline", "#over"]]];
    await page.addInitScript(({ CLOUD, LANG }) => {
      const w = window as any, info = JSON.parse(sessionStorage.getItem("info") ?? "{}"), niets = () => {};
      w.EigenPhone = Object.fromEntries(["connect", "connectPreset", "ownChoice", "openConsole", "openConsoleAt", "openDienst", "openOnPhone", "openGmail", "openCloud", "retry", "forget", "bereikbaar", "checkUpdate", "installUpdate", "foutenTonen", "kopieOpen"].map((n) => [n, niets]));
      w.EigenPhone.info = () => JSON.stringify(info);
      w.EigenPhone.clouds = () => JSON.stringify(info.cloud ? [{ nr: 1, naam: CLOUD.slice(8), wie: LANG, ingelogd: true }, { nr: 2, naam: LANG }] : []);
    }, { CLOUD, LANG });
    await open(page, "/start.html");
    for (const [naam, info, hashes] of standen) for (const h of hashes) {
      await page.evaluate((i) => sessionStorage.setItem("info", JSON.stringify(i)), { ...basis, ...info });
      await open(page, `/start.html${h}`);
      // Alles wat je op dit scherm uitklapt.
      await page.evaluate(() => { for (const id of ["phoneOnly", "existing", "provider"]) { const b = document.getElementById(id); if (b?.checkVisibility()) b.click(); } });
      await kijk(page, `${naam} ${h}`);
    }
  });

  test(`Op deze telefoon valt niet buiten zijn kader (${taal})`, async ({ page }) => {
    await page.addInitScript((antwoord) => {
      const w = window as any; w.antwoord = antwoord; w.gevraagd = [];
      w.EigenDevice = { call: (id: string, m: string) => w.gevraagd.push(m) && setTimeout(() => window.dispatchEvent(new CustomEvent("eigendevice", { detail: { type: "result", id, ok: true, data: structuredClone(w.antwoord[m] ?? {}) } }))) };
    }, TELEFOON);
    const klik = (s: string) => page.evaluate((s) => { const e = document.querySelector<HTMLElement>(s); if (!e) throw new Error(`${s} staat er niet`); e.click(); }, s);
    /** Knoppen na elkaar; `terug` sluit het venster weer. */
    const stap = async (hash: string, ...knoppen: string[]) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.evaluate("window.stil()"); for (const k of knoppen) { await klik(k); await page.evaluate("window.stil()"); } await kijk(page, `#${hash} ${knoppen.join(" ")}`); };
    const sluit = async () => { await page.keyboard.press("Escape"); await expect(page.locator("#sheet")).toBeHidden(); };
    await open(page, "/telefoon.html"); await kijk(page, "overzicht");
    for (const t of ["lijst", "agendas", "kopie"]) await stap("agenda", `#v-agenda [data-tab=${t}]`);
    for (const k of [["[data-tab=lijst]", "[data-act=new-event]"], ["[data-ev='0']"], ["[data-ev='1']"], ["[data-ev='1']", "[data-edit=all]"], ["[data-ev='2']"], ["[data-tab=kopie]", "[data-restore='0']"]]) { await stap("agenda", ...k); await expect(page.locator("#sheet")).toBeVisible(); await sluit(); }
    for (const t of ["galerij", "google", "cloud"]) await stap("fotos", `#v-fotos [data-tab=${t}]`);
    for (const k of ["mappen", "ruimte"]) { await stap("fotos", "#v-fotos [data-tab=galerij]", `[data-act=${k}]`); await expect(page.locator("#sheet")).toBeVisible(); await sluit(); }
    await stap("galerij"); await stap("galerij", "[data-g='0']"); await page.keyboard.press("Escape"); await stap("opslag");
    // Zonder toestemming, zonder Google-account en voor de eerste import staat er iets anders.
    await page.evaluate(() => { const a = (window as any).antwoord; a["agenda.status"] = { ...a["agenda.status"], permitted: false }; a["fotos.status"] = { cloud: true, gallery: {}, backup: {}, takeout: { phase: "leeg" }, cache: {} }; });
    await stap("agenda"); for (const t of ["galerij", "google", "cloud"]) await stap("fotos", `#v-fotos [data-tab=${t}]`);
    // Klaar met importeren: met dezelfde bestanden nog een keer kan meteen.
    await page.evaluate((t) => { (window as any).antwoord["fotos.status"].takeout = { ...t, phase: "klaar" }; }, (TELEFOON["fotos.status"] as { takeout: object }).takeout);
    await stap("opslag"); await stap("fotos", "#v-fotos [data-tab=google]", "[data-takeout=again]"); expect(await page.evaluate("gevraagd")).toContain("takeout.again");
    await page.evaluate(() => { const a = (window as any).antwoord; a["agenda.status"] = { ...a["agenda.status"], permitted: true, accounts: [] }; }); await stap("agenda", "#v-agenda [data-tab=agendas]");
  });

  test(`Gmail in de app valt niet buiten zijn kader (${taal})`, async ({ page }) => {
    await page.addInitScript((antwoord) => {
      const w = window as any; w.antwoord = antwoord;
      w.EigenGmail = { notificationsAllowed: () => false, call: (id: number, _m: string, pad: string) => setTimeout(() => w.__gmailReply(id, 200, JSON.stringify(w.antwoord[pad.split("?")[0]] ?? { ok: true }))) };
    }, GMAIL);
    for (const h of ["", "#msg/1", "#compose", "#settings"]) { await open(page, `/gmail.html${h}`); await kijk(page, h || "lijst"); }
    for (const k of ["[data-nieuw]", "[data-edit]"]) { await page.evaluate((k) => document.querySelector<HTMLElement>(k)!.click(), k); await kijk(page, `#settings ${k}`); await page.evaluate(() => (window as any).__eigenBack()); await page.evaluate("window.stil()"); }
    await page.evaluate(() => { location.hash = "#box/inbox"; }); await page.evaluate("window.stil()");
    await page.evaluate(() => { document.querySelector<HTMLElement>("#menuBtn")?.click(); }); await kijk(page, "menu");
    await page.addInitScript(() => { (window as any).antwoord["/api/state"] = { configured: false }; }); await open(page, "/gmail.html"); await kijk(page, "instellen");
  });
});
