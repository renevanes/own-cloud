/** Een filmpje opnemen: de stappen één voor één doen in een echte browser, zo groot als een telefoon, en van elke stand een foto maken. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import readline from "node:readline";
import { chromium, type Browser, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import type { Film, Klaarzet, Opname, Taal } from "./film.js";

/** Het beeld van de app: 360 bij 640 punten, twee keer zo scherp. Daarboven komt een balk met de zin. */
export const BREED = 720, HOOG = 1280, BALK = 200, SCHERP = 2;
/** `rek`: dit beeld mag langer blijven staan als de zin nog bezig is. `vinger`: waar de vinger is, in beeldpunten. */
export type Moment = { soort: "beeld"; foto: Buffer; duur: number; rek?: boolean; vloei?: boolean; vinger?: [number, number] } | { soort: "tik"; plek: [number, number] };
export interface Opgenomen { eerste: Buffer; stappen: Moment[][]; balken: Buffer[]; titelbalk: Buffer }

const slaap = (ms: number) => new Promise((k) => setTimeout(k, ms));

/** De cloud voor deze opname, in een eigen proces. */
async function cloud() {
  const wachtwoord = randomBytes(12).toString("hex"), kind = spawn(process.execPath, ["--import", "tsx", "scripts/films/cloud.ts"], { env: { ...process.env, TZ: "Europe/Amsterdam", FILM_WACHTWOORD: wachtwoord }, stdio: ["ignore", "pipe", "inherit", "ipc"] });
  const regel = await new Promise<string>((k, fout) => { readline.createInterface({ input: kind.stdout! }).once("line", k); kind.once("exit", (code) => fout(new Error(`De cloud voor het filmpje stopte (${code})`))); });
  return { ...(JSON.parse(regel) as { adres: string; sleutel: string }), wachtwoord, stop: () => kind.kill("SIGTERM") };
}

/** Wacht tot alles binnen is en het beeld niet meer verandert, en geeft het. */
async function stil(page: Page, onderweg: Set<unknown>): Promise<Buffer> {
  let vorig: Buffer | undefined;
  for (let i = 0; i < 40; i++) { await slaap(120); if (onderweg.size && i < 39) continue; const nu = await page.screenshot({ type: "png" }); if (vorig?.equals(nu)) return nu; vorig = nu; }
  return vorig!;
}
const punten = (png: Buffer) => sharp(png).removeAlpha().raw().toBuffer();

export async function neemOp(naam: string, film: Film, taal: Taal, hoog = HOOG): Promise<Opgenomen> {
  const c = await cloud(); let browser: Browser | undefined;
  try {
    const t = (nl: string, en: string) => (taal === "nl" ? nl : en);
    const doe: Klaarzet["doe"] = async (method, pad, inhoud) => {
      const r = await fetch(c.adres + pad, { method, headers: { authorization: `Bearer ${c.sleutel}`, "x-taal": taal, ...(inhoud ? { "content-type": "application/json" } : {}) }, body: inhoud && JSON.stringify(inhoud) }), tekst = await r.text();
      if (!r.ok) throw new Error(`${method} ${pad}: ${r.status} ${tekst.slice(0, 300)}`);
      return tekst ? JSON.parse(tekst) : undefined;
    };
    let nr = 0;
    const mail: Klaarzet["mail"] = (m) => doe("POST", "/__film/mail", { ruw: [`From: ${m.van} <${m.adres}>`, "To: Sanne de Vries <sanne@voorbeeld.nl>", `Subject: =?utf-8?B?${Buffer.from(m.onderwerp).toString("base64")}?=`, `Date: ${new Date(Date.now() - m.geleden * 6e4).toUTCString()}`,
      `Message-ID: <film-${++nr}@voorbeeld.nl>`, ...(m.kop ? [m.kop] : []), "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", m.tekst].join("\r\n") });
    const bestand: Klaarzet["bestand"] = async (naam, inhoud, map) => {
      const f = new FormData(); f.append("file", new Blob([inhoud as BlobPart]), naam); const r = await fetch(`${c.adres}/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${c.sleutel}` }, body: f });
      const [een] = (await r.json()) as { id?: number; fout?: string }[]; if (!een?.id) throw new Error(`${naam} kon niet in Bestanden: ${een?.fout}`); return een.id;
    };
    const toestel: Klaarzet["toestel"] = async (ua) => { const r = await fetch(`${c.adres}/api/login`, { method: "POST", headers: { "content-type": "application/json", "user-agent": ua, origin: c.adres }, body: JSON.stringify({ password: c.wachtwoord }) }); if (!r.ok) throw new Error(`Ander toestel: ${r.status} ${await r.text()}`); };
    await film.klaar?.({ taal, t, doe, mail, bestand, toestel, stand: (s) => doe("POST", "/__film/stand", s) });

    browser = await chromium.launch({ args: [`--lang=${taal === "nl" ? "nl-NL" : "en-GB"}`], env: { ...process.env, LANGUAGE: taal === "nl" ? "nl" : "en_GB" } as Record<string, string>, executablePath: process.env.EIGEN_CHROMIUM || undefined });
    const context = await browser.newContext({ viewport: { width: BREED / SCHERP, height: hoog / SCHERP }, deviceScaleFactor: SCHERP, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", locale: taal === "nl" ? "nl-NL" : "en-GB", timezoneId: "Europe/Amsterdam", reducedMotion: "reduce", colorScheme: "light", bypassCSP: true, serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage(); page.setDefaultTimeout(10_000); const onderweg = new Set<unknown>();
    page.on("request", (r) => { if (!r.url().endsWith("/api/lijn")) onderweg.add(r); }); for (const wat of ["requestfinished", "requestfailed"] as const) page.on(wat as "requestfinished", (r) => { onderweg.delete(r); });
    // Deze cloud draait maar even, dus heeft geen back-up en is niet ingericht. Dat hoort niet in beeld.
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = "#healthBanner, #dagInrichten, #dagDoen, .health-dot { display: none !important }"; document.head.append(s); }));
    await page.goto(c.adres); await page.locator("#password").fill(c.wachtwoord); await page.locator("#loginForm button.primary").tap(); await page.locator("#app").waitFor(); await stil(page, onderweg);
    await doe("POST", "/__film/stil", {}); await doe("POST", "/api/logout", {}); await page.reload(); await page.locator("#app").waitFor();

    const stappen: Moment[][] = []; let nu: Moment[] = [];
    const beeld = async (extra: Partial<Extract<Moment, { soort: "beeld" }>> = {}, vlug = false) => { nu.push({ soort: "beeld", foto: await punten(vlug ? await page.screenshot({ type: "png" }) : await stil(page, onderweg)), duur: 0.9, ...extra }); };
    const midden = async (op: Locator): Promise<[number, number]> => { await op.waitFor(); const b = (await op.boundingBox())!, m: [number, number] = [b.x + b.width / 2, b.y + b.height / 2];
      if (!(await op.evaluate((el, [x, y]) => { const e = document.elementFromPoint(x, y); return !!e && (el.contains(e) || e.contains(el)); }, m))) throw new Error(`Niet te raken, er ligt iets overheen of het is buiten beeld (gebruik eerst \`schuif\`): ${op}`);
      return m; };
    const plek = ([x, y]: [number, number]): [number, number] => [x * SCHERP, y * SCHERP];
    const vinger = await context.newCDPSession(page), raak = (type: string, bij?: [number, number]) => vinger.send("Input.dispatchTouchEvent", { type: type as "touchMove", touchPoints: bij ? [{ x: bij[0], y: bij[1] }] : [] });
    const o: Opname = {
      page, taal, t,
      tik: async (op) => { const m = await midden(op); nu.push({ soort: "tik", plek: plek(m) }); await page.touchscreen.tap(...m); await beeld({ rek: true, vloei: true }); },
      wijs: async (op) => { nu.push({ soort: "tik", plek: plek(await midden(op)) }); await beeld({ rek: true }); },
      typ: async (veld, tekst) => {
        await veld.focus();
        for (let i = 0; i < tekst.length; i += 2) { await page.keyboard.type(tekst.slice(i, i + 2)); await slaap(15); await beeld({ duur: 0.09 }, true); }
        await beeld({ duur: 0.6, rek: true });
      },
      veeg: async (op, ver) => {
        const [x, y] = await midden(op), begin = x - ver / 2, stuks = 9; await raak("touchStart", [begin, y]);
        for (let i = 0; i <= stuks; i++) { const bij: [number, number] = [begin + (ver * i) / stuks, y]; if (i) await raak("touchMove", bij); await beeld({ duur: i === stuks ? 0.3 : 0.05, vinger: plek(bij) }, true); }
        await raak("touchEnd"); await beeld({ rek: true, vloei: true });
      },
      schuif: async (naar) => {
        await naar.waitFor(); const ver = await naar.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 - innerHeight / 2; }), stuks = 14; let gedaan = 0;
        for (let i = 1; i <= stuks; i++) { const tot = ver * (1 - Math.cos((Math.PI * i) / stuks)) / 2, erbij = tot - gedaan; gedaan = tot; await naar.evaluate((el, dy) => { let p = el.parentElement; while (p && !(p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement; (p ?? document.scrollingElement!).scrollBy(0, dy); }, erbij); await beeld({ duur: 0.05 }, true); }
        await beeld({ duur: 0.4, rek: true });
      },
      kijk: (duur = 0.9) => beeld({ duur, rek: true, vloei: true }),
      rust: async () => { await page.locator("#melding").waitFor({ state: "hidden", timeout: 12_000 }); },
      naar: async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await stil(page, onderweg); },
    };
    await film.begin(o); nu = []; const eerste = await punten(await stil(page, onderweg));
    for (const [i, stap] of film.stappen.entries()) {
      try { await stap.doe?.(o); } catch (e) { const mis = `/tmp/film-${naam}-mis.png`; await page.screenshot({ path: mis }); throw new Error(`Stap ${i + 1} (${stap.nl}): ${(e as Error).message} (zie ${mis})`); }
      stappen.push(nu); nu = [];
    }

    // De balk erboven: in de kleuren en letters van de app zelf, dus die gaat mee als de app er anders uit gaat zien.
    const los = await (await browser.newContext({ viewport: { width: BREED, height: BALK }, bypassCSP: true })).newPage(); await los.goto(`${c.adres}/healthz`);
    const balk = async (zin: string, tot: number) => {
      await los.setContent(`<!doctype html><html data-thema="licht"><link rel="stylesheet" href="/shared/tokens.css"><style>body{margin:0;box-sizing:border-box;height:${BALK}px;padding:22px 34px 20px;display:flex;flex-direction:column;gap:14px;background:var(--accent);color:var(--accent-ink);font-family:var(--font)}
        p{margin:0;flex:1;display:flex;align-items:center;font-size:32px;line-height:1.28;font-weight:600;letter-spacing:-.01em;text-wrap:balance}div{display:flex;gap:8px}i{flex:1;height:6px;border-radius:3px;background:currentColor;opacity:.28}i.aan{opacity:1}</style>
        <div>${film.stappen.map((_, i) => `<i${i <= tot ? ' class="aan"' : ""}></i>`).join("")}</div><p><span></span></p>`, { waitUntil: "load" });
      await los.locator("span").evaluate((el, z) => { el.textContent = z; }, zin); await los.evaluate(() => document.fonts.ready);
      if (await los.locator("p").evaluate((el) => el.scrollHeight > el.clientHeight + 1 || el.querySelector("span")!.offsetHeight > 126)) throw new Error(`Deze zin past niet in drie regels: ${zin}`);
      return punten(await los.screenshot({ type: "png" }));
    };
    const balken: Buffer[] = []; for (const [i, s] of film.stappen.entries()) balken.push(await balk(s[taal], i));
    return { eerste, stappen, balken, titelbalk: await balk(film.titel[taal], -1) };
  } finally { await browser?.close(); c.stop(); }
}
