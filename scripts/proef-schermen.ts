/**
 * Elk scherm van een grote cloud één keer openen, en kijken wat er te lang duurt. Eén vraag die lang duurt, houdt iedereen op. Alles is
 * nagemaakt en staat in een eigen tijdelijke map; er is geen echte cloud bij betrokken.
 *
 *   npx tsx scripts/proef-schermen.ts [mails=60000] [grens in ms=250] [seconden achtergrondwerk=30] [alleen adressen met deze tekst]
 *
 * Vraagt vanzelf elk adres op dat geen nummer nodig heeft, dus een nieuw scherm doet mee zonder iets te doen. Eindigt met een fout als iets
 * over de grens gaat. Wat er in staat: test/helpers/grote-cloud.ts. Hoe snel het voelt in de browser: scripts/proef-browser.ts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import perf from "node:perf_hooks";

const [mails = 60_000, grens = 250, achtergrond = 30] = process.argv.slice(2, 5).map(Number), alleen = process.argv[5] ?? "", nu = Date.now();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proef-schermen-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "groot.test", MAIL_FROM: "rene@groot.test" });
const { luister, alleVragen, leesmeter } = await import("../test/helpers/schermen.js"), adressen = luister();
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { vulGroot } = await import("../test/helpers/grote-cloud.js");
const { defaultCalendar } = await import("../src/users.js");
const { alleOnderdelen } = await import("../src/gebruik/index.js");
const { ALLE, maakSleutel } = await import("../src/platform/sleutels.js");

const app = await buildApp(); setPassword("proef-wachtwoord"); setSetting("soort_gebruik", "bedrijf"); setSetting("onderdelen", JSON.stringify(Object.fromEntries(alleOnderdelen().map((o) => [o.id, true]))));

const t0 = Date.now(), agenda = defaultCalendar(1);
await vulGroot({ db, agenda, mails, nu });
console.log(`Gevuld in ${Math.round((Date.now() - t0) / 1000)} s: ${mails} mails, database ${Math.round(fs.statSync(path.join(tmp, "data", "eigen-cloud.sqlite")).size / 1e6)} MB`);

// ───────── Elke vraag aan de database meten ─────────

const soort = Object.getPrototypeOf(db.prepare("SELECT 1")) as Record<string, (...a: unknown[]) => unknown>;
let traagst = { ms: 0, q: "" }, aantal = 0;
for (const naam of ["all", "get", "run"]) {
  const echt = soort[naam];
  soort[naam] = function (this: { source: string }, ...a: unknown[]) { const t = performance.now(); try { return echt.apply(this, a); } finally { const ms = performance.now() - t; aantal++; if (ms > traagst.ms) traagst = { ms, q: this.source.replace(/\s+/g, " ").slice(0, 260) }; } };
}

// ───────── Elk scherm ─────────

const sleutel = maakSleutel(1, "proef", ALLE, null).token, token = createToken();
const vast = perf.monitorEventLoopDelay({ resolution: 5 }), uit: { url: string; ms: number; stil: number; kb: number; code: number; vragen: number; schijf: number; q: typeof traagst }[] = [];
await app.ready(); vast.enable();
const vragen = alleVragen(adressen, { nu, agenda }).filter((v) => v.url.includes(alleen)), meter = leesmeter(db);
for (const v of vragen) {
  const headers = { ...v.headers, authorization: `Bearer ${v.url.startsWith("/api/v1") ? sleutel : token}` };
  // De eerste keer kost laden en onthouden; wat telt is hoe lang het dan nog duurt. Beide keren mag niets de rest ophouden.
  let ms = 0, schijf = 0, r!: Awaited<ReturnType<typeof app.inject>>; traagst = { ms: 0, q: "" };
  vast.reset(); await new Promise((r) => setTimeout(r, 15));
  for (let i = 0; i < (v.method === "PUT" ? 1 : 2); i++) { aantal = 0; const t = performance.now(), m = await meter.meet(() => app.inject({ ...v, method: (v.method ?? "GET") as "GET", headers })); r = m.uit; ms = performance.now() - t; schijf = Math.max(schijf, m.mb); }
  await new Promise((r) => setTimeout(r, 12));
  uit.push({ url: `${v.method ? `${v.method} ` : ""}${v.url}`, ms, stil: vast.max / 1e6, kb: r.rawPayload.length / 1024, code: r.statusCode, vragen: aantal, schijf, q: traagst });
}
vast.disable();
uit.sort((a, b) => Math.max(b.ms, b.stil) - Math.max(a.ms, a.stil));
const over = uit.filter((r) => Math.max(r.ms, r.stil) > grens), leeg = uit.filter((r) => r.code >= 400);
console.log(`\n${uit.length} adressen, ${over.length} over de grens van ${grens} ms\n    duur  houdt op   groot  vragen`);
for (const r of uit.slice(0, Math.max(over.length, 15))) console.log(`${r.ms.toFixed(0).padStart(5)} ms ${r.stil.toFixed(0).padStart(6)} ms ${r.kb.toFixed(0).padStart(5)} kB ${String(r.vragen).padStart(6)}  ${r.url.slice(0, 110)}\n${" ".repeat(18)}traagste vraag ${r.q.ms.toFixed(0)} ms: ${r.q.q}`);
console.log("\nLeest veel van de schijf (MB, in de hoofddraad, met een koud geheugen):");
for (const r of uit.filter((r) => r.schijf > 0.5).sort((a, b) => b.schijf - a.schijf)) console.log(`${r.schijf.toFixed(1).padStart(7)}  ${r.url.slice(0, 130)}`);
console.log("\nVeel vragen aan de database of een groot antwoord:");
for (const r of uit.filter((r) => r.vragen > 300 || r.kb > 1500)) console.log(`  ${r.vragen}x ${r.kb.toFixed(0)} kB ${r.url.slice(0, 110)}`);
if (leeg.length) console.log("\nGaven geen gegevens, dus niet gemeten:", leeg.map((r) => `${r.code} ${r.url.slice(0, 60)}`).join(", "));

// ───────── Werk op de achtergrond ─────────

let stil = 0;
if (achtergrond) {
  console.log(`\nAchtergrondwerk, ${achtergrond} seconden:`);
  let vorige = performance.now(); const tot = Date.now() + achtergrond * 1000; traagst = { ms: 0, q: "" };
  while (Date.now() < tot) {
    await new Promise((r) => setTimeout(r, 20));
    const n = performance.now(), weg = n - vorige - 20; vorige = n;
    if (weg > grens) { stil++; console.log(`${weg.toFixed(0).padStart(7)} ms stil; traagste vraag ${traagst.ms.toFixed(0)} ms: ${traagst.q}`); }
    traagst = { ms: 0, q: "" };
  }
  console.log(stil ? `${stil} keer te lang stil` : "Nooit te lang stil");
}
await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true });
process.exit(over.length || stil ? 1 : 0);
