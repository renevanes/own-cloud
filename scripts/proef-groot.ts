/**
 * Een groot mailarchief en een grote fotoverzameling overzetten, en daarna elk bericht en elke foto nakijken. Alles nagemaakt en in een
 * eigen tijdelijke map; er is geen echte cloud bij betrokken.
 *
 *   npx tsx scripts/proef-groot.ts [mails=50000] [foto's=20000] [losse bestanden=0]
 *
 * Laat zien hoe snel het gaat en hoe lang de cloud tijdens het inlezen op een andere vraag laat wachten. Eindigt met een fout als er iets mist.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { ZipArchive } from "archiver";
import { schrijfMbox, schrijfTakeout } from "../test/helpers/archief.js";

const [mails = 50_000, fotos = 20_000, los = 0] = process.argv.slice(2).map(Number);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proef-groot-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "groot.test"; process.env.MAIL_FROM = "rene@groot.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { controleerMail, controleerFotos } = await import("../test/helpers/archief-controle.js");
const app = await buildApp(); setPassword("proef-wachtwoord");
const adres = await app.listen({ port: 0, host: "127.0.0.1" }), kop = { authorization: `Bearer ${createToken()}` };
const vraag = async (method: string, url: string, body?: unknown) => {
  const buf = Buffer.isBuffer(body), r = await fetch(adres + url, { method, headers: { ...kop, ...(body ? { "content-type": buf ? "application/octet-stream" : "application/json" } : {}) }, body: body ? (buf ? new Uint8Array(body) : JSON.stringify(body)) : undefined });
  if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
  return r.json() as Promise<any>;
};
const mb = (n: number) => `${Math.round(n / 1e6)} MB`, sec = (ms: number) => `${(ms / 1000).toFixed(0)} s`;
let fout = 0;

async function overzetten(naam: string, stuks: number, files: string[], kijk: () => Promise<string[]>) {
  const groot = files.reduce((n, f) => n + fs.statSync(f).size, 0), t0 = Date.now();
  for (const f of files) {
    const size = fs.statSync(f).size, u = await vraag("POST", "/api/import/uploads", { name: path.basename(f), size }), fd = fs.openSync(f, "r");
    for (let o = 0; o < size; ) { const b = Buffer.alloc(Math.min(8 << 20, size - o)); fs.readSync(fd, b, 0, b.length, o); await vraag("PUT", `/api/import/uploads/${u.id}?offset=${o}`, b); o += b.length; }
    fs.closeSync(fd); fs.rmSync(f);
  }
  const t1 = Date.now(); await vraag("POST", "/api/import/start", {});
  const wacht: number[] = []; let s: any, piek = 0;
  for (;;) {
    const t = performance.now(); s = await vraag("GET", "/api/import/status"); wacht.push(performance.now() - t); piek = Math.max(piek, process.memoryUsage().rss);
    if (!s.running) break; await new Promise((r) => setTimeout(r, 250));
  }
  const duur = Date.now() - t1; wacht.sort((a, b) => a - b);
  const mist = await kijk(); if (mist.length || s.status !== "done" || s.progress.mislukt.length) fout++;
  console.log(`${naam}: ${stuks} stuks, ${mb(groot)}. Uploaden ${sec(t1 - t0)}, inlezen ${sec(duur)} (${Math.round(stuks / (duur / 1000))} per seconde).`);
  console.log(`  Status ${s.status}${s.error ? `: ${s.error}` : ""}. Antwoord op een andere vraag: meestal ${wacht[wacht.length >> 1].toFixed(0)} ms, 1 op de 100 langer dan ${wacht[Math.floor(wacht.length * 0.99)].toFixed(0)} ms, langst ${wacht.at(-1)!.toFixed(0)} ms. Geheugen ten hoogste ${mb(piek)}.`);
  console.log(mist.length ? `  NIET GOED: ${mist.length} afwijkingen\n    ${mist.slice(0, 20).join("\n    ")}` : "  Alles staat er precies zo in als in het archief.");
  if (s.progress.mislukt.length) console.log(`  Niet gelukt: ${s.progress.mislukt.slice(0, 10).join("; ")}`);
}

try {
  if (mails) { const f = path.join(tmp, "Alle e-mail.mbox"), { uniek } = await schrijfMbox(f, mails); await overzetten("Mail", mails, [f], () => controleerMail(uniek)); }
  if (fotos) { const { zips, fotos: alle } = await schrijfTakeout(tmp, fotos, 5); await overzetten("Foto's", fotos, zips, () => controleerFotos(alle)); }
  if (los) {
    const f = path.join(tmp, "veel.zip"), z = new ZipArchive({ store: true }), uit = fs.createWriteStream(f), klaar = once(uit, "close"); z.pipe(uit);
    for (let i = 0; i < los; i++) z.append("{}", { name: `Takeout/Google Foto's/Foto's uit 2017/${i}.json` }); await z.finalize(); await klaar;
    await overzetten("Losse bestanden", los, [f], async () => []);
  }
} finally { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(fout ? 1 : 0);
