/**
 * De storing van 26 december 2026 naspelen: een grote mailbox, een lopende import, en dan valt de hoofdserver om en moet hij zijn hele database
 * uit de opslag terughalen. Met echte processen, het echte tempo van de servers en een echte Caddy voor elke dataserver. Meet hoe lang een
 * bezoeker geen antwoord krijgt, aan de deur van elke server. Alles in een eigen tijdelijke map; er is geen echte cloud bij betrokken.
 *
 *   CADDY=/pad/naar/caddy npx tsx scripts/proef-storing.ts [mails=20000] [map van de te proeven code=.]
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const WEG_MS = 30_000, mails = Number(process.argv[2] ?? 20_000), code = path.resolve(process.argv[3] ?? "."), CADDY = process.env.CADDY ?? "caddy";
process.env.EIGEN_ECHT_TEMPO = "1";
const van = <T>(p: string) => import(pathToFileURL(path.join(code, p)).href) as Promise<T>;
const { startFirstNode, waitFor, api, killAll, readDb, nodeDirs, servers, zetWachtwoord, freePort } = await van<typeof import("../test/helpers/cluster.js")>("test/helpers/cluster.ts");
const { schrijfMbox } = await van<typeof import("../test/helpers/archief.js")>("test/helpers/archief.ts");
const { caddyfile } = await van<typeof import("../src/cluster/cloudinit.js")>("src/cluster/cloudinit.ts");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "proef-storing-")), PW = "proef-wachtwoord", caddys: ChildProcess[] = [];
const even = (ms: number) => new Promise((r) => setTimeout(r, ms)), sec = (ms: number) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
const h = await startFirstNode(base, { autoReplaceAfterMin: 60, minDataNodes: 2, witnesses: 1 });
const dirA = path.join(h.first.dir, "data");

/** De eigen certificaatmakers van de twee Caddy's, zodat de bezoeker het certificaat echt nakijkt. */
let ca: string[] = [];

/** Een bezoeker die vier keer per seconde zijn inbox opvraagt aan de deur van één server. */
class Bezoeker {
  sinds: number | null = null; langst = 0; weg = 0; fouten = new Map<string, number>(); goed = 0; stop = false; traagst = 0;
  klaar: Promise<void>;
  constructor(readonly naam: string, readonly poort: number, token: string) { this.klaar = this.loop(token); }
  private een(token: string) {
    return new Promise<string>((res) => {
      const r = https.request({ host: "127.0.0.1", port: this.poort, servername: "cloud.test.nl", path: "/api/mail/messages?folder=inbox", ca, agent: false, timeout: 15_000,
        headers: { host: "cloud.test.nl", authorization: `Bearer ${token}` } }, (a) => { a.resume(); a.on("end", () => res(String(a.statusCode))); a.on("error", (e) => res((e as any).code ?? e.message)); });
      r.on("timeout", () => r.destroy(new Error("geen antwoord"))); r.on("error", (e) => res((e as any).code ?? e.message)); r.end();
    });
  }
  private async loop(token: string) {
    while (!this.stop) {
      const t = Date.now(), uit = await this.een(token), nu = Date.now();
      if (uit === "200") { this.goed++; this.traagst = Math.max(this.traagst, nu - t); if (this.sinds) { this.weg += t - this.sinds; this.langst = Math.max(this.langst, t - this.sinds); this.sinds = null; } }
      else { this.sinds ??= t; this.fouten.set(uit, (this.fouten.get(uit) ?? 0) + 1); }
      await even(Math.max(0, 250 - (nu - t)));
    }
    if (this.sinds) { this.weg += Date.now() - this.sinds; this.langst = Math.max(this.langst, Date.now() - this.sinds); }
  }
  uitkomst() { return `  Deur van ${this.naam}: langst zonder antwoord ${sec(this.langst)}, samen ${sec(this.weg)}; ${this.goed} keer goed, traagste antwoord ${sec(this.traagst)}${this.fouten.size ? `; fouten ${[...this.fouten].map(([k, n]) => `${k} (${n}×)`).join(", ")}` : ""}`; }
}

try {
  await waitFor("3 servers klaar", () => (readDb(dirA, (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE status='ready'").pluck().get() as number) ?? 0) === 3, 180_000, 500);
  await zetWachtwoord(h, PW);
  const urlA = `http://127.0.0.1:${h.first.http}`;
  const token = (await waitFor("inloggen", async () => { const r = await api(urlA, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const b = readDb(dirA, (d) => d.prepare("SELECT id, api_url FROM nodes WHERE kind='data' AND id != 'n-first'").get() as { id: string; api_url: string })!, httpB = Number(new URL(b.api_url).port), dirB = nodeDirs(h)[b.id];
  const leider = async () => { for (const u of [`http://127.0.0.1:${httpB}`, urlA]) { const r = await api(u, "/api/cluster/status", { token, timeout: 3000 }).catch(() => null); if (r?.status === 200) return r.json.leader as string; } return null; };

  // Voor elke dataserver een echte Caddy, met het bestand dat de cloud zelf schrijft; alleen de poorten en het certificaat zijn van de proef.
  const [deurA, deurB] = [await freePort(), await freePort()];
  for (const [naam, eigen, ander, http] of [["a", deurA, deurB, h.first.http], ["b", deurB, deurA, httpB]] as const) {
    const map = path.join(base, `caddy-${naam}`); fs.mkdirSync(map);
    let f = caddyfile({ domain: "test.nl", dns: [] } as never, ["127.0.0.1"])!;
    f = f.slice(0, f.indexOf("http://cloud.")) + f.slice(f.indexOf("cloud.test.nl, mail.test.nl {")); // zonder de certificaatvraag op poort 80
    f = f.replace("{\n", `{\n\tadmin off\n\tauto_https disable_redirects\n\tskip_install_trust\n\thttp_port ${await freePort()}\n\thttps_port ${eigen}\n`)
      .replace(/\ttls \{[\s\S]*?\n\t\}\n/, "\ttls internal\n").replaceAll("127.0.0.1:3000", `127.0.0.1:${http}`).replaceAll("https://127.0.0.1:443", `https://127.0.0.1:${ander}`)
      .replaceAll("tls_server_name cloud.test.nl", "tls_server_name cloud.test.nl\n\t\t\t\t\ttls_insecure_skip_verify");
    fs.writeFileSync(path.join(map, "Caddyfile"), f);
    const log = fs.openSync(path.join(map, "log"), "a");
    caddys.push(spawn(CADDY, ["run", "--config", path.join(map, "Caddyfile"), "--adapter", "caddyfile"], { stdio: ["ignore", log, log], env: { ...process.env, XDG_DATA_HOME: map, XDG_CONFIG_HOME: map, HOME: map } }));
  }

  const wortels = ["a", "b"].map((x) => path.join(base, `caddy-${x}`, "caddy/pki/authorities/local/root.crt"));
  await waitFor("certificaten", () => wortels.every((f) => fs.existsSync(f) && fs.statSync(f).size > 0), 30_000, 200);
  ca = wortels.map((f) => fs.readFileSync(f, "utf8"));

  let laatste = 0;
  const inlezen = async (naam: string, aantal: number) => {
    const f = path.join(base, naam); await schrijfMbox(f, aantal); const size = fs.statSync(f).size, fd = fs.openSync(f, "r");
    const u = (await waitFor("importeren mag", async () => { const r = await api(urlA, "/api/import/uploads", { method: "POST", token, body: { name: naam, size } }); return r.status < 300 && r; }, 400_000, 1000)).json;
    for (let o = 0; o < size; ) {
      const deel = Buffer.alloc(Math.min(8 << 20, size - o)); fs.readSync(fd, deel, 0, deel.length, o);
      const r = await fetch(`${urlA}/api/import/uploads/${u.id}?offset=${o}`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", "idempotency-key": `${u.id}-${o}` }, body: new Uint8Array(deel) });
      if (r.ok) o += deel.length; else { const uit = await r.text(); if (r.status < 500 && r.status !== 409) throw new Error(`uploaden: ${r.status} ${uit}`); if (r.status !== laatste) console.log(`  uploaden: ${(laatste = r.status)} ${uit.slice(0, 200)}`); await even(500); }
    }
    fs.closeSync(fd); fs.rmSync(f);
    await api(urlA, "/api/import/start", { method: "POST", token, body: {} });
    return size;
  };
  const stand = () => readDb(dirA, (d) => d.prepare("SELECT status, progress FROM import_jobs ORDER BY created DESC LIMIT 1").get() as { status: string; progress: string })!;
  let t = Date.now(); const groot = await inlezen("eerste.mbox", mails);
  await waitFor("mailbox gevuld", () => stand().status === "done", 1_200_000, 1000);
  console.log(`Mailbox van ${mails} berichten (${Math.round(groot / 1e6)} MB) ingelezen in ${sec(Date.now() - t)}`);

  const meet = async (wat: string, doe: () => Promise<void>) => {
    const bez = [new Bezoeker("de hoofdserver", deurA, token), new Bezoeker("de reserve", deurB, token)];
    await even(3000); await doe(); for (const x of bez) x.stop = true; await Promise.all(bez.map((x) => x.klaar));
    console.log(`${wat}\n${bez.map((x) => x.uitkomst()).join("\n")}`);
  };
  await meet("Gewoon aan het werk", () => even(5000));
  await inlezen("tweede.mbox", mails * 8); // zo loopt hij nog als de server omvalt
  await waitFor("import loopt", () => { const s = stand(); return s.status === "running" && JSON.parse(s.progress).mail.done > 200; }, 60_000, 200);
  await meet("Tijdens een import", () => even(8000));

  await meet("De hoofdserver valt om tijdens de import en haalt zijn hele database terug", async () => {
    const kind = Number(execFileSync("pgrep", ["-P", String(h.first.pid)]).toString().trim().split("\n")[0]);
    fs.writeFileSync(path.join(dirA, "restore-pending"), JSON.stringify({ reason: "proef", ts: Date.now() }));
    // Zoals een proces dat door zijn geheugen heen is. De herstart houden we even tegen: in het echt duurde het terughalen lang.
    const bij = stand(); console.log(`\n  Import op dat moment: ${bij.status}, ${JSON.parse(bij.progress).mail.done} van ${mails * 8} berichten`);
    t = Date.now(); process.kill(h.first.pid!, "SIGSTOP"); process.kill(kind, "SIGABRT");
    setTimeout(() => process.kill(h.first.pid!, "SIGCONT"), WEG_MS);
    let over = 0, terug = 0;
    await waitFor("alles weer heel", async () => {
      if (!over && await leider() === b.id) over = Date.now() - t;
      const contact = over && (await api(`http://127.0.0.1:${httpB}`, "/api/cluster/status", { token, timeout: 3000 }).catch(() => null))?.json?.nodes?.find((n: any) => n.id === "n-first");
      if (contact && contact.lastContact > t + WEG_MS && Date.now() - contact.lastContact < 3000 && (await fetch(`${urlA}/healthz?klaar=1`).catch(() => null))?.ok) terug = Date.now() - t;
      return terug > 0;
    }, 600_000, 250);
    console.log(`\n  De reserve leidt na ${sec(over)}; de hoofdserver doet na ${sec(terug)} weer mee`);
    await even(3000);
  });
  const rem = readDb(dirB, (d) => ({ import: d.prepare("SELECT status || ' ' || progress FROM import_jobs ORDER BY created DESC LIMIT 1").pluck().get(), rem: d.prepare("SELECT value FROM settings WHERE key = 'druk_rem'").pluck().get(), bericht: d.prepare("SELECT titel || ': ' || tekst FROM meldingen WHERE soort IN ('cloud.zwaar','cloud.server') ORDER BY id DESC").pluck().all() }));
  console.log("Daarna op de nieuwe hoofdserver:", JSON.stringify(rem));
} catch (e) { console.error("NIET GOED:", (e as Error).message); process.exitCode = 1; for (const s of Object.values(servers(base))) console.error(fs.readFileSync(path.join(s.dir, "node.log"), "utf8").split("\n").slice(-15).join("\n")); }
finally {
  for (const c of caddys) c.kill("SIGKILL");
  killAll(h); await even(500);
  if (process.env.BEWAAR) console.log("Bewaard in", base); else fs.rmSync(base, { recursive: true, force: true });
}
process.exit();
