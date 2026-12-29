/** De echte bundel van de console voor de app (scripts/telefoonkern.mjs), met Node in plaats van JsKern.java en ConsoleApi.java eromheen. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import nodemailer from "nodemailer";
import type { AdminConfig } from "../../src/console/vault.js";
import type { Bewaard, Uitkomst, Vraag } from "../../src/console/telefoon.js";

const u = (s: string) => Buffer.from(s, "base64");
const kopie = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const som = (s: string, b: Buffer) => crypto.createHash(s).update(b);

/** Wat Rekenbrug.java kan. */
const kan: Record<string, (a: any) => Buffer> = {
  hash: (a) => crypto.createHash(a.soort).update(u(a.data)).digest(),
  hmac: (a) => crypto.createHmac("sha256", u(a.key)).update(u(a.data)).digest(),
  hkdf: (a) => Buffer.from(crypto.hkdfSync("sha256", u(a.key), u(a.zout), u(a.doel), a.len)),
  scrypt: (a) => crypto.scryptSync(u(a.w), u(a.zout), a.len, { N: a.n, r: a.r, p: a.p }),
  seal: (a) => { const c = crypto.createCipheriv("aes-256-gcm", u(a.key), u(a.nonce)); c.setAAD(u(a.aad)); return Buffer.concat([c.update(u(a.data)), c.final(), c.getAuthTag()]); },
  gunzip: (a) => zlib.gunzipSync(u(a.data)),
  rsa: (a) => crypto.sign("RSA-SHA256", u(a.data), a.pem),
  open: (a) => { const d = u(a.data), c = crypto.createDecipheriv("aes-256-gcm", u(a.key), u(a.nonce)); c.setAAD(u(a.aad)); c.setAuthTag(d.subarray(-16)); return Buffer.concat([c.update(d.subarray(0, -16)), c.final()]); },
};

const isMap = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
/** Wat Verschil.java doet: alleen overnemen wat er tussen `was` en `nieuw` veranderde. */
function neemOver(echt: any, was: any, nieuw: any) {
  for (const k of Object.keys(was)) if (!(k in nieuw)) delete echt[k];
  for (const [k, w] of Object.entries(nieuw)) {
    if (k in was && JSON.stringify(was[k]) === JSON.stringify(w)) continue;
    if (isMap(echt[k]) && isMap(was[k]) && isMap(w)) neemOver(echt[k], was[k], w); else echt[k] = w;
  }
}

/**
 * Bouwt de bundel en geeft terug hoe je er een vraag aan stelt, en welke vragen hij kent. `config` is de kluis na de vraag, als die veranderde. `bij` krijgt
 * elke keer bewaren, met of het nog tijdens de vraag was; geeft hij een kluis terug, dan is dat wat de gedeelde code als de hele kluis ziet. `om` stuurt
 * vragen aan een echt adres naar een nagebootste server.
 */
export async function telefoonkern(bij: (b: Bewaard, tijdens: boolean) => AdminConfig | void = () => {}, om: Record<string, string> = {}) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "telefoonkern-"));
  try {
    const { bundel } = await import("../../scripts/telefoonkern.mjs" as string);
    await bundel(path.join(map, "kern.js"));
    const wacht = new Map<number, (r: any) => void>(), bewaard = new Map<number, Bewaard[]>(), bestanden = new Map<number, Buffer>();
    /** Wat de bundel los van een vraag meldt, de tijdelijke bestanden die er nu zijn, en hoeveel het er in totaal waren. */
    const stand = { bezig: false, wakker: null as string | null, bestanden, gehaald: 0 };
    const EigenKern = {
      reken: (wat: string, json: string) => { try { return JSON.stringify({ uit: kan[wat](JSON.parse(json)).toString("base64") }); } catch (e) { return JSON.stringify({ fout: (e as Error).message }); } },
      http: (nr: number, json: string) => {
        const v = JSON.parse(json);
        delete v.headers.host; delete v.headers["content-length"];
        const echt = Object.keys(om).find((x) => v.url.startsWith(x)), url = echt ? om[echt] + v.url.slice(echt.length) : v.url;
        void fetch(url, { method: v.method, headers: v.headers, body: v.vanBestand ? bestanden.get(v.vanBestand) : v.body ? u(v.body) : undefined, redirect: "manual" })
          .then(async (r) => {
            const b = Buffer.from(await r.arrayBuffer()), kop = { status: r.status, headers: Object.fromEntries(r.headers) };
            if (!v.naarBestand || !r.ok) return { ...kop, body: b.toString("base64") };
            bestanden.set(nr, b); stand.gehaald++;
            return { ...kop, bestand: { id: nr, size: b.length, sha256: som("sha256", b).digest("hex"), md5: som("md5", b).digest("base64") } };
          }).catch((e: Error) => ({ fout: e.message })).then((r) => w.__kernAntwoord(nr, r));
      },
      mail: (nr: number, json: string) => {
        const v = JSON.parse(json), t = nodemailer.createTransport(v.url, { connectionTimeout: 10_000 } as never);
        void (v.bericht ? t.sendMail(v.bericht) : t.verify()).then(() => ({ ok: true }), (e: Error) => ({ fout: e.message })).then((r) => w.__kernAntwoord(nr, r));
      },
      weg: (id: number) => { bestanden.delete(id); },
      bezig: (aan: boolean) => { stand.bezig = aan; },
      wakker: (url: string) => { stand.wakker = url; },
      bewaar: (nr: number, json: string) => { const b = JSON.parse(json) as Bewaard, lijst = bewaard.get(nr); lijst?.push(b); return JSON.stringify({ nu: bij(b, !!lijst) ?? b.nieuw }); },
      klaar: (nr: number, json: string) => {
        const b = bewaard.get(nr)!, klaar = wacht.get(nr)!;
        bewaard.delete(nr); wacht.delete(nr);
        klaar({ ...JSON.parse(json), ...(b.length ? { config: b.at(-1)!.nieuw, bewaard: b } : {}) });
      },
    };
    const klokken = new Set<NodeJS.Timeout>();
    let uit = false;
    const later = (f: () => void, ms: number) => { const t = setTimeout(() => { klokken.delete(t); f(); }, ms); klokken.add(t); if (uit) clearTimeout(t); return t; };
    // Alleen wat een webweergave ook heeft: geen require, process of Buffer.
    const w: any = vm.createContext({ console, setTimeout: later, clearTimeout, URL, URLSearchParams, TextEncoder, TextDecoder, AbortSignal, AbortController, atob, crypto: globalThis.crypto, EigenKern });
    vm.runInContext(fs.readFileSync(path.join(map, "kern.js"), "utf8"), w);
    w.__kernOmgeving.EIGEN_ECHTHEID = process.env.EIGEN_ECHTHEID; // zonder nagebootste registry: niet nakijken (test/echtheid.test.ts)
    let nr = 0;
    return {
      stand,
      /** De webweergave stopt: wat op de achtergrond liep, houdt op. */
      stop: () => { uit = true; for (const t of klokken) clearTimeout(t); },
      routes: JSON.parse(fs.readFileSync(path.join(map, "kern-routes.json"), "utf8")) as { open: string[]; slot: string[] },
      vraag: (v: Vraag) => new Promise<Uitkomst & { body: any; config?: AdminConfig; bewaard?: Bewaard[] }>((r) => { wacht.set(++nr, r); bewaard.set(nr, []); w.__kernVraag(nr, v); }),
    };
  } finally { fs.rmSync(map, { recursive: true, force: true }); }
}

/** Een telefoon met een kluis in het geheugen: `doe` stelt een vraag zoals het scherm dat doet, en `kluis.c` is wat er dan in de kluis staat. */
export async function telefoon(omgeving: Record<string, string> = {}, om: Record<string, string> = {}) {
  const kluis = { c: null as AdminConfig | null };
  const kern = await telefoonkern((b) => { neemOver(kluis.c, b.was, b.nieuw); return kopie(kluis.c!); }, om);
  const doe = async (method: string, pad: string, body: unknown = {}) => {
    const r = await kern.vraag({ method, path: pad, body: body as Record<string, unknown>, config: kopie(kluis.c), kluis: { vault: !!kluis.c, unlocked: !!kluis.c, phone: true }, omgeving });
    if (r.maak) kluis.c = r.maak;
    if (r.wis) kluis.c = null;
    return { status: r.status, json: r.body, text: JSON.stringify(r.body) };
  };
  return { kluis, doe, stand: kern.stand, stop: kern.stop };
}
