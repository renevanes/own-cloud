/**
 * Hoe snel voelt de app met een grote cloud op een gewone telefoon? Opent Mail, Agenda, Foto's, Bestanden en de rest in een echte browser met een
 * vier keer zo trage processor en 60 ms vertraging op elke vraag, en laat per handeling zien hoe lang je wacht. Alles nagemaakt, in een eigen map.
 *
 *   npx tsx scripts/proef-browser.ts [mails=60000] [grens in ms=1000] [bestand voor de uitkomst (json)]
 *
 * Per regel: tot je ziet wat je vroeg, hoe lang de app daarbij het langst vastzat, hoeveel vragen aan de cloud, en hoe groot die waren.
 * Eindigt met een fout als iets over de grens gaat. Hoe snel de cloud zelf antwoordt: scripts/proef-schermen.ts.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http2 from "node:http2";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const VERTRAGING = 60, TRAAG = 4;

if (process.argv[2] === "cloud") {
  // ───────── De cloud, in een eigen proces ─────────
  const [map, mails] = [process.argv[3], Number(process.argv[4])];
  Object.assign(process.env, { DATA_DIR: path.join(map, "data"), MAIL_DOMAINS: "groot.test", MAIL_FROM: "rene@groot.test" });
  const { buildApp } = await import("../src/server.js"), { setPassword } = await import("../src/auth.js"), { db } = await import("../src/db.js");
  const { defaultCalendar } = await import("../src/users.js"), { vulGroot } = await import("../test/helpers/grote-cloud.js");
  const app = await buildApp(); setPassword("proef-wachtwoord");
  await vulGroot({ db, agenda: defaultCalendar(1), mails, nu: Date.now(), dataDir: process.env.DATA_DIR });
  const binnen = new URL(await app.listen({ port: 0, host: "127.0.0.1" }));
  // Zoals Caddy ervoor staat: HTTP/2 en ingepakt. Elke vraag krijgt de vertraging van een mobiele verbinding.
  const { request } = await import("node:http"), ingepakt = new Map<string, Buffer>();
  const deur = http2.createSecureServer({ key: fs.readFileSync(path.join(map, "key.pem")), cert: fs.readFileSync(path.join(map, "cert.pem")), allowHTTP1: true }, (req, res) => {
    const kop = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(":") && k !== "host" && k !== "connection"));
    const door = request({ host: binnen.hostname, port: binnen.port, path: req.url, method: req.method, headers: { ...kop, host: String(req.headers[":authority"] ?? req.headers.host) } }, (r) => {
      const delen: Buffer[] = []; r.on("data", (d) => delen.push(d)); r.on("end", () => setTimeout(() => {
        let lijf: Buffer = Buffer.concat(delen); const koppen = { ...r.headers }; for (const k of ["connection", "keep-alive", "transfer-encoding", "content-length"]) delete koppen[k];
        if (lijf.length > 500 && r.statusCode === 200 && /text|json|javascript|svg/.test(String(koppen["content-type"]))) {
          const naam = req.url!.startsWith("/api/") ? "" : `${req.url} ${lijf.length}`; lijf = (naam && ingepakt.get(naam)) || zlib.gzipSync(lijf, { level: 5 }); if (naam) ingepakt.set(naam, lijf); koppen["content-encoding"] = "gzip";
        }
        if (res.destroyed) return; res.writeHead(r.statusCode!, koppen); res.end(lijf);
      }, VERTRAGING));
    });
    door.on("error", () => { if (!res.destroyed) { res.writeHead(502); res.end(); } }); req.pipe(door);
  });
  deur.listen(0, "127.0.0.1", () => process.send!({ poort: (deur.address() as { port: number }).port }));
  process.on("disconnect", () => process.exit(0));
} else {
  const mails = Number(process.argv[2] ?? 60_000), grens = Number(process.argv[3] ?? 1000), uitkomst = process.argv[4];
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "proef-browser-")); let cloud: ChildProcess | undefined;
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", path.join(map, "key.pem"), "-out", path.join(map, "cert.pem")], { stdio: "ignore" });
  const { chromium } = await import("@playwright/test");
  type Regel = { wat: string; ms: number; vast: number; vragen: number; kb: number; elementen: number };
  const uit: Regel[] = [], fouten: string[] = [];
  try {
    cloud = spawn(process.execPath, [...process.execArgv, import.meta.filename, "cloud", map, String(mails)], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
    const poort = await new Promise<number>((ja, nee) => { cloud!.once("message", (m) => ja((m as { poort: number }).poort)); cloud!.once("exit", () => nee(new Error("De cloud startte niet"))); });
    const vast = "/opt/pw-browsers/chromium", browser = await chromium.launch({ args: ["--ignore-certificate-errors"], ...(fs.existsSync(vast) ? { executablePath: vast } : {}) });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: "nl-NL", timezoneId: "Europe/Amsterdam", ignoreHTTPSErrors: true });
    await context.addInitScript("window.__name = (f) => f"); // tsx zet dit om functies heen; in de pagina bestaat het niet
    await context.addInitScript(() => {
      const w = window as unknown as { taken: { op: number; ms: number }[] }; w.taken = [];
      // Wanneer je dag er voor het eerst staat, per beeldje bekeken: van buitenaf kijkt de proef hooguit elke halve seconde.
      const kijk = () => { if ([...document.querySelectorAll("#dagMail li, #dagAgenda li")].some((e) => e.checkVisibility())) (w as unknown as { dag: number }).dag = performance.timeOrigin + performance.now(); else requestAnimationFrame(kijk); };
      document.addEventListener("DOMContentLoaded", kijk);
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.taken.push({ op: e.startTime, ms: e.duration }); }).observe({ type: "longtask", buffered: true });
    });
    const page = await context.newPage(), cdp = await context.newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: TRAAG }); await cdp.send("Network.enable");
    let vragen = 0, kb = 0, laatst = Date.now();
    cdp.on("Network.requestWillBeSent", () => { vragen++; laatst = Date.now(); }); cdp.on("Network.loadingFinished", (e) => { kb += e.encodedDataLength / 1024; laatst = Date.now(); });
    page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => d.dismiss());
    const rustig = async () => { while (Date.now() - laatst < 250) await page.waitForTimeout(50); };
    /** Doet iets in de pagina en wacht tot je ziet wat je vroeg (`klaar`, in de pagina), gemeten vanaf de tik tot het getekend is. */
    async function meet(wat: string, doe: string, klaar: string) {
      await rustig(); vragen = kb = 0;
      const r = await page.evaluate(async ([doe, klaar]) => {
        const beeld = () => new Promise((r) => requestAnimationFrame(r)), $ = (s: string) => document.querySelector(s), t0 = performance.now(), test = new Function("$", `return (${klaar})`);
        new Function("$", doe)($); while (!test($)) { if (performance.now() - t0 > 20_000) throw new Error(`Niet te zien: ${klaar}`); await beeld(); } await beeld(); await beeld();
        const ms = performance.now() - t0; await new Promise((r) => setTimeout(r, 200)); return { ms, t0 };
      }, [doe, klaar]);
      await rustig();
      const na = await page.evaluate((t0) => ({ vast: Math.max(0, ...(window as unknown as { taken: { op: number; ms: number }[] }).taken.filter((t) => t.op >= t0 - 5).map((t) => t.ms)), elementen: document.querySelectorAll("*").length }), r.t0);
      uit.push({ wat, ms: Math.round(r.ms), vast: Math.round(na.vast), vragen, kb: Math.round(kb), elementen: na.elementen });
    }
    const klaarVandaag = "#dagMail li, #dagAgenda li";
    /** De app openen, vanaf leeg tot je je dag ziet. */
    async function open(wat: string, doe: () => Promise<unknown>) {
      await rustig(); vragen = kb = 0; const t = Date.now(); await doe(); await page.waitForSelector(klaarVandaag, { state: "visible" }); const ms = Math.round(await page.evaluate(() => (window as unknown as { dag: number }).dag) - t); await page.waitForTimeout(300); await rustig();
      const na = await page.evaluate(() => ({ vast: Math.max(0, ...(window as unknown as { taken: { ms: number }[] }).taken.map((t) => t.ms)), elementen: document.querySelectorAll("*").length })); uit.push({ wat, ms, vast: Math.round(na.vast), vragen, kb: Math.round(kb), elementen: na.elementen });
    }
    const thuis = `https://localhost:${poort}/`;
    { await rustig(); const t = Date.now(); await page.goto(thuis); await page.waitForSelector("#password", { state: "visible" }); uit.push({ wat: "Eerste keer openen, tot het inlogscherm", ms: Date.now() - t, vast: 0, vragen, kb: Math.round(kb), elementen: 0 }); }
    await page.fill("#password", "proef-wachtwoord"); await open("Inloggen, tot je je dag ziet", () => page.click("#loginForm button.primary"));
    // Wie de app later weer opent heeft hem al op het toestel staan (web/sw.js).
    await page.evaluate(async () => { await navigator.serviceWorker.ready; for (let i = 0; i < 100 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100)); });
    await page.waitForTimeout(1500); await open("App opnieuw openen", () => page.reload());
    const tik = (s: string) => `$('${s}').click()`, tab = (t: string) => tik(`.tabs [data-tab="${t}"]`), naar = (h: string) => `location.hash = '${h}'`;
    await meet("Mail openen", tab("mail"), "document.querySelectorAll('#messages li[data-id]').length > 9");
    await meet("Een mail lezen", tik("#messages li[data-id]:nth-child(3) .subj"), "$('#reader .meta')");
    await meet("Terug naar de lijst", tik("#reader [data-act=back]"), "!$('#tab-mail').classList.contains('reading')");
    for (let i = 1; i <= 4; i++) await meet(`Meer mail laden (${i}e keer)`, `window.n = document.querySelectorAll('#messages li').length; ${tik("#moreMail")}`, "document.querySelectorAll('#messages li').length > window.n");
    await meet("Andere map", `window.n = $('#messages li[data-id]').dataset.id; ${tik('#mapStrook [data-folder="archive"]')}`, "$('#messages li[data-id]') && $('#messages li[data-id]').dataset.id !== window.n");
    await meet("Zoeken in mail", "$('#mailQ').value = 'factuur vergadering'; $('#messages').innerHTML = ''; $('#mailSearch').requestSubmit()", "document.querySelectorAll('#messages li').length > 0");
    await meet("Agenda openen", tab("agenda"), "$('#calGrid .day')");
    await meet("Volgende maand", "window.t = $('#calTitle').textContent; $('#calNext').click()", "$('#calTitle').textContent !== window.t");
    const weergave = (w: string) => `${tik("#calMode")}; ${tik(`#agendaWeergaveDlg [data-weergave=${w}]`)}`;
    await meet("Naar de week", weergave("week"), "!$('#calWeek').hidden && $('.week-ev, .week-kolom')");
    await meet("Naar het jaar", weergave("jaar"), "$('.jaar-maand')"); await meet("Naar de lijst", weergave("lijst"), "!$('#dayList').hidden && $('#dayList .item')");
    await meet("Een afspraak openen", tik("#dayList .item[data-i]"), "$('#eventDlg').open");
    await page.keyboard.press("Escape"); await page.waitForFunction(() => !(document.querySelector("#eventDlg") as HTMLDialogElement).open);
    const beeldig = "[...document.querySelectorAll('#photoGrid img')].filter((i) => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }).every((i) => i.complete && i.naturalWidth)";
    await meet("Foto's openen", tab("fotos"), `$('#photoGrid img') && ${beeldig}`);
    const onder = "$('#tab-fotos').scrollTop = $('#tab-fotos').scrollHeight", aantal = "document.querySelectorAll('#photoGrid .ph').length";
    for (const i of [1, 10]) {
      for (let n = 2; n < i; n++) await page.evaluate(`(async () => { const n = ${aantal.replaceAll("$(", "document.querySelector(")}; ${onder.replaceAll("$(", "document.querySelector(")}; for (let t = 0; t < 100 && document.querySelectorAll('#photoGrid .ph').length === n; t++) await new Promise((r) => setTimeout(r, 30)); })()`);
      await meet(`Foto's verder naar beneden (bladzijde ${i})`, `window.n = ${aantal}; ${onder}`, `${aantal} > window.n`);
    }
    await meet("Een foto groot bekijken", "window.f = [...document.querySelectorAll('#photoGrid .ph')].at(-20); window.f.click()", "$('#photoDlg').open");
    await meet("Volgende foto", tik("#pvNext"), "$('#photoDlg').open"); await page.evaluate(() => (document.querySelector("#photoDlg") as HTMLDialogElement).close());
    await meet("Bestanden openen", tab("bestanden"), "$('#fileList .file-row')");
    await meet("Een map openen", tik(`#fileList [data-open="1"]`), "$('#filesTitle').textContent !== 'Bestanden' && $('#fileList .file-row')");
    await meet("Zoeken in bestanden", "$('#filesTitle').textContent = ''; $('#filesSearch').value = 'factuur'; $('#filesSearch').dispatchEvent(new Event('input', { bubbles: true }))", "$('#filesTitle').textContent !== ''");
    await meet("Terug naar Foto's", tab("fotos"), "!$('#tab-fotos').hidden"); await meet("Terug naar Mail", tab("mail"), "!$('#tab-mail').hidden");
    await meet("Vandaag", tab("vandaag"), "$('#dagMail li')"); await meet("Contacten openen", naar("contacten"), "$('#contactList li')"); await meet("Taken openen", naar("taken"), "$('#taskList li')"); await meet("Notities openen", naar("notities"), "$('#noteList li')");
    await meet("Meer openen", tab("instellingen"), "!$('#tab-instellingen').hidden"); await meet("Zoeken in alles openen", naar("zoeken"), "!$('#tab-zoeken').hidden");
    await meet("Zoeken in alles", "$('#zoekQ').value = 'factuur'; $('#zoekQ').dispatchEvent(new Event('input', { bubbles: true }))", "$('#zoekLijst .file-row')");
    await browser.close();
  } catch (e) { fouten.push(String(e)); } finally { cloud?.disconnect?.(); cloud?.kill(); fs.rmSync(map, { recursive: true, force: true }); }
  console.log(`${mails} mails, telefoon met ${TRAAG}x zo trage processor, ${VERTRAGING} ms vertraging\n    duur    vast  vragen   groot  elementen`);
  for (const r of uit) console.log(`${String(r.ms).padStart(5)} ms ${String(r.vast).padStart(4)} ms ${String(r.vragen).padStart(6)} ${String(r.kb).padStart(6)} kB ${String(r.elementen).padStart(8)}  ${r.wat}${r.ms > grens ? "  <<<" : ""}`);
  if (fouten.length) console.log(`\nFouten in de app:\n  ${[...new Set(fouten)].join("\n  ")}`);
  if (uitkomst) fs.writeFileSync(uitkomst, JSON.stringify(uit, null, 1));
  process.exit(fouten.length || uit.some((r) => r.ms > grens) ? 1 : 0);
}
