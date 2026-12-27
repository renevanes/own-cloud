/** De echte bundel van de console voor de app (scripts/telefoonkern.mjs), met Node in plaats van JsKern.java eromheen. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import nodemailer from "nodemailer";
import type { Uitkomst, Vraag } from "../../src/console/telefoon.js";

/** Wat JsKern.java doet, hier met Node. */
function brug(klaar: (nr: number, r: any) => void, wereld: () => any) {
  const u = (s: string) => Buffer.from(s, "base64");
  const kan: Record<string, (a: any) => Buffer> = {
    hash: (a) => crypto.createHash(a.soort).update(u(a.data)).digest(),
    hmac: (a) => crypto.createHmac("sha256", u(a.key)).update(u(a.data)).digest(),
    hkdf: (a) => Buffer.from(crypto.hkdfSync("sha256", u(a.key), u(a.zout), u(a.doel), a.len)),
    seal: (a) => { const c = crypto.createCipheriv("aes-256-gcm", u(a.key), u(a.nonce)); c.setAAD(u(a.aad)); return Buffer.concat([c.update(u(a.data)), c.final(), c.getAuthTag()]); },
    rsa: (a) => crypto.sign("RSA-SHA256", u(a.data), a.pem),
    open: (a) => { const d = u(a.data), c = crypto.createDecipheriv("aes-256-gcm", u(a.key), u(a.nonce)); c.setAAD(u(a.aad)); c.setAuthTag(d.subarray(-16)); return Buffer.concat([c.update(d.subarray(0, -16)), c.final()]); },
  };
  return {
    reken: (wat: string, json: string) => { try { return JSON.stringify({ uit: kan[wat](JSON.parse(json)).toString("base64") }); } catch (e) { return JSON.stringify({ fout: (e as Error).message }); } },
    http: (nr: number, json: string) => {
      const v = JSON.parse(json);
      delete v.headers.host; delete v.headers["content-length"];
      void fetch(v.url, { method: v.method, headers: v.headers, body: v.body ? u(v.body) : undefined, redirect: "manual" })
        .then(async (r) => ({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()).toString("base64") }), (e: Error) => ({ fout: e.message }))
        .then((r) => wereld().__kernAntwoord(nr, r));
    },
    mail: (nr: number, json: string) => {
      const v = JSON.parse(json), t = nodemailer.createTransport(v.url, { connectionTimeout: 10_000 } as never);
      void (v.bericht ? t.sendMail(v.bericht) : t.verify()).then(() => ({ ok: true }), (e: Error) => ({ fout: e.message })).then((r) => wereld().__kernAntwoord(nr, r));
    },
    klaar: (nr: number, json: string) => klaar(nr, JSON.parse(json)),
  };
}

/** Bouwt de bundel en geeft terug hoe je er een vraag aan stelt, en welke vragen hij kent. */
export async function telefoonkern() {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "telefoonkern-"));
  try {
    const { bundel } = await import("../../scripts/telefoonkern.mjs" as string);
    await bundel(path.join(map, "kern.js"));
    const wacht = new Map<number, (r: any) => void>();
    // Alleen wat een webweergave ook heeft: geen require, process of Buffer.
    const w: any = vm.createContext({ console, setTimeout, clearTimeout, URL, URLSearchParams, TextEncoder, TextDecoder, AbortSignal, AbortController, crypto: globalThis.crypto, EigenKern: brug((nr, r) => { wacht.get(nr)!(r); wacht.delete(nr); }, () => w) });
    vm.runInContext(fs.readFileSync(path.join(map, "kern.js"), "utf8"), w);
    let nr = 0;
    return {
      routes: JSON.parse(fs.readFileSync(path.join(map, "kern-routes.json"), "utf8")) as string[],
      vraag: (v: Vraag) => new Promise<Uitkomst & { body: any }>((r) => { wacht.set(++nr, r); w.__kernVraag(nr, v); }),
    };
  } finally { fs.rmSync(map, { recursive: true, force: true }); }
}
