/**
 * Alles kwijt, en dan terug met alleen de herstelsleutel. Hier staat het decor voor test/herstel.test.ts (de console) en
 * scripts/android-herstel.ts (de app op een andere telefoon): een echte cloud met van alles erin, die daarna helemaal verdwijnt,
 * een nagebootste Hetzner die een echte nieuwe server start, en de controle dat elke regel en elk bestand terug is.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import sharp from "sharp";
import type { ClusterConfig } from "../../src/cluster/config.js";
import type { StoreConfig } from "../../src/cluster/stores.js";
import { saveAdminCopy } from "../../src/cluster/admin.js";
import { LocalProvider, freePort } from "../../src/cluster/adapters/local.js";
import { api, killAll, readDb, startFirstNode, waitFor, zetWachtwoord, type Harness } from "./cluster.js";

export const WW = "het-oude-wachtwoord", ANNA = "anna-haar-wachtwoord", KLUIS = "paarse-olifant-fietst-42";
type Inhoud = { tabellen: Record<string, string[]>; bestanden: Record<string, string> };
export interface Verloren { cfg: ClusterConfig; voor: Inhoud; geheim: string; foto: { id: number; sha: string }; kluis: { id: string; tekst: string } }

/** Wat elke server voor zichzelf bijhoudt, of wat vanzelf opnieuw ontstaat. De rest moet regel voor regel terug zijn. */
const EIGEN = /^(_|sqlite_|nodes$|cluster_|settings$|media_jobs$|blob_|api_operations$|auth_sessions$|face_scans$|security_events$|imap_uids$|telefoon_sleutels$|app_errors$|prijslijsten$|aanbieder_rekening$|netverkeer$|aanbieder_wijzigingen$|onderdelen$|onderdeel_log$)|_(fts|data|idx|content|docsize|config)$/;
const INSTELLING = /^(password_hash|mail_from|storage_limit|storage_limit:\d+|alert_email)$/;
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

function lees(data: string): Inhoud {
  const tabellen = readDb(data, (db) => {
    const uit: Record<string, string[]> = {};
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").pluck().all() as string[]) if (!EIGEN.test(t))
      uit[t] = (db.prepare(`SELECT * FROM "${t}"`).all() as object[]).map((r) => JSON.stringify(r)).sort();
    uit.settings = (db.prepare("SELECT key,value FROM settings").all() as { key: string; value: string }[]).filter((s) => INSTELLING.test(s.key)).map((s) => JSON.stringify(s)).sort();
    return uit;
  }) ?? {};
  const bestanden: Record<string, string> = {};
  for (const map of ["mail", "photos", "files", "kluis"]) for (const f of fs.existsSync(path.join(data, map)) ? fs.readdirSync(path.join(data, map), { recursive: true }) as string[] : []) {
    const p = path.join(data, map, f); if (fs.statSync(p).isFile()) bestanden[`${map}/${f}`] = sha(fs.readFileSync(p));
  }
  return { tabellen, bestanden };
}

/** Een cloud met mail, agenda, contacten, foto's, bestanden, een kluis en een tweede persoon; daarna is de server weg. */
export async function maakEnVerlies(base: string, stores: StoreConfig[], extra: Partial<ClusterConfig>): Promise<Verloren> {
  const h: Harness = await startFirstNode(base, { minDataNodes: 1, witnesses: 0, autoHeal: false, ...extra.policy }, stores);
  try {
    const url = h.cfg.advertise.apiUrl!, data = path.join(h.first.dir, "data");
    // Wat de console in de opslag bewaart: de hele beheerconfiguratie, versleuteld met de herstelsleutel.
    const { nodeId: _n, kind: _k, seeds: _s, advertise: _a, selfInfo: _i, bootstrapLeader: _b, ...rest } = h.cfg;
    const cfg = { ...rest, ...extra, policy: h.cfg.policy, console: { step: "klaar", done: true, keyConfirmed: true } } as unknown as ClusterConfig;
    await waitFor("eerste server", async () => (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) }).catch(() => null))?.status !== undefined, 120_000);
    await zetWachtwoord(h, WW);
    let token = "";
    const doe = async (method: string, p: string, body?: unknown, t = token) => {
      const r = await waitFor(`${method} ${p}`, async () => { const x = await api(url, p, { method, token: t || undefined, body }); if (x.status >= 500 || x.json?.uncertain) return null; return x; }, 20_000);
      if (r.status >= 400) throw new Error(`${method} ${p}: ${r.status} ${r.text}`);
      return r.json;
    };
    const stuur = async (p: string, naam: string, type: string, inhoud: Buffer, t = token) => {
      // Zegt de cloud "nog niet bevestigd" (een drukke machine), dan nog eens, zoals een mens dat doet. Een dubbel bestand maakt voor deze proef niet uit.
      return waitFor(`uploaden van ${naam}`, async () => {
        const fd = new FormData(); fd.append("file", new Blob([new Uint8Array(inhoud)], { type }), naam);
        const r = await fetch(url + p, { method: "POST", body: fd, headers: { authorization: `Bearer ${t}` } }), tekst = await r.text();
        if (r.status === 503 && tekst.includes('"uncertain":true')) return null;
        if (!r.ok) throw new Error(`${p}: ${r.status} ${tekst}`); return JSON.parse(tekst);
      }, 60_000) as Promise<any>;
    };
    token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: WW } }); return r.status === 200 && r.json; }, 60_000)).token;

    await doe("POST", "/api/users", { name: "Anna", localpart: "anna", password: ANNA, invite: false });
    const anna = (await doe("POST", "/api/login", { user: "anna", password: ANNA })).token;
    // Mail, met een bijlage, via het importeren van een archief.
    const mbox = Buffer.from(Array.from({ length: 30 }, (_, i) => `From x@y Mon Jan 01 00:00:00 +0000 2024\r\nMessage-ID: <h${i}@x.test>\r\nFrom: Oma <oma@x.test>\r\nTo: rene@test.nl\r\nSubject: Brief ${i}\r\nDate: Mon, 01 Jan 2024 10:${String(i).padStart(2, "0")}:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=g\r\n\r\n--g\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nLieve René, dit is brief ${i}.\r\n--g\r\nContent-Type: application/pdf; name="b${i}.pdf"\r\nContent-Disposition: attachment; filename="b${i}.pdf"\r\n\r\ninhoud ${i}\r\n--g--\r\n\r\n`).join(""));
    const up = await doe("POST", "/api/import/uploads", { name: "Mail.mbox", size: mbox.length });
    const put = await fetch(`${url}/api/import/uploads/${up.id}?offset=0`, { method: "PUT", body: new Uint8Array(mbox), headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" } }); if (!put.ok) throw new Error(await put.text());
    await doe("POST", "/api/import/start", {});
    await waitFor("mail ingelezen", async () => { const s = await doe("GET", "/api/import/status"); if (s.status === "paused") throw new Error(s.error); return s.status === "done"; }, 60_000);
    // Agenda en contacten, ook gedeeld met Anna.
    const agenda = await doe("POST", "/api/calendars", { name: "Gezin", color: "#2f6f8f" }), start = Date.UTC(2026, 11, 28, 9);
    for (let i = 0; i < 5; i++) await doe("POST", "/api/events", { title: `Zwemles ${i}`, start: start + i * 864e5, end: start + i * 864e5 + 36e5, calendar_id: agenda.id, ...(i ? {} : { rrule: "FREQ=WEEKLY" }) });
    await doe("POST", "/api/contacts", { name: "Oma Jansen", email: "oma@x.test", phone: "0612345678" });
    // Foto's in een gedeeld album, en een van Anna.
    const beeld = (r: number) => sharp({ create: { width: 320, height: 200, channels: 3, background: { r, g: 90, b: 60 } } }).jpeg().toBuffer();
    const album = await doe("POST", "/api/albums", { name: "Zomer" }); let foto = { id: 0, sha: "" };
    for (let i = 0; i < 6; i++) { const b = await beeld(40 * i); const r = await stuur(`/api/photos/upload?album=${album.id}`, `zomer${i}.jpg`, "image/jpeg", b); foto = { id: r[0].id, sha: sha(b) }; }
    await stuur("/api/photos/upload", "anna.jpg", "image/jpeg", await beeld(7), anna);
    for (const [kind, resourceId, role] of [["album", album.id, "read"], ["calendar", agenda.id, "write"]] as const) await doe("POST", "/api/sharing", { kind, resourceId, member: "anna@test.nl", role });
    for (const s of await doe("GET", "/api/sharing", undefined, anna)) await doe("POST", `/api/sharing/${s.id}/respond`, { accept: true }, anna);
    // Bestanden, notities en taken, en de kluis (die de server zelf niet kan lezen).
    const map = await doe("POST", "/api/bestanden/map", { naam: "Papieren" }), geheim = crypto.randomBytes(300_000).toString("base64");
    await stuur(`/api/bestanden/upload?map=${map.id}`, "testament.txt", "text/plain", Buffer.from(geheim));
    const G: any = await import(new URL("../../web/kluis/geheim.js", import.meta.url).href), k = await G.maakKluis(KLUIS), item = crypto.randomUUID(), tekst = "de code van de kluis is 4711";
    await doe("POST", "/api/kluis", k.verzoek); const open = await G.openKluis(k.verzoek.id, k.hoofd);
    await doe("PUT", `/api/kluis/items/${item}`, { kop: await open.kop(item, 1, { soort: "notitie", naam: "Code", tekst }), versie: 1, delen: 0 });

    if ((await saveAdminCopy(cfg)) !== cfg.stores.length) throw new Error("de beheerconfiguratie staat niet in elke opslag");
    const stand = () => readDb(data, (db) => ({ rij: db.prepare("SELECT COUNT(*) FROM blob_queue").pluck().get() as number, werk: db.prepare("SELECT COUNT(*) FROM media_jobs WHERE status IN ('queued','running')").pluck().get() as number }));
    await waitFor("alles in de opslag", () => { const s = stand(); return s && !s.rij && !s.werk; }, 60_000);
    // Twee keer hetzelfde gelezen: er loopt niets meer na. Het spamfilter leert in twee rondes met tien tellen ertussen, dus daar kijken we apart naar.
    const leert = () => readDb(data, (db) => db.prepare("SELECT COUNT(*) FROM spam_geleerd WHERE moet IS NOT nu").pluck().get() as number);
    const voor = await waitFor("rust", async () => { const a = lees(data); await new Promise((r) => setTimeout(r, 3000)); return JSON.stringify(a) === JSON.stringify(lees(data)) && leert() === 0 && a; }, 60_000, 100);
    return { cfg, voor, geheim, foto, kluis: { id: item, tekst } };
  } finally {
    // De server brandt af: proces weg, schijf weg. Wat overblijft is de opslag en het blad met de sleutel.
    killAll(h); fs.rmSync(h.first.dir, { recursive: true, force: true });
  }
}

/** Is alles terug op de nieuwe server? Geeft in gewone taal wat er niet klopt. */
export async function controleer(v: Verloren, url: string, data: string): Promise<string[]> {
  const fout: string[] = [], zeg = (goed: unknown, wat: string) => { if (!goed) fout.push(wat); };
  const login = async (user: string | undefined, password: string) => (await waitFor(`inloggen ${user ?? "eigenaar"}`, async () => { const r = await api(url, "/api/login", { method: "POST", body: { ...(user ? { user } : {}), password } }); return r.status === 200 && r.json; }, 90_000)).token as string;
  const token = await login(undefined, WW), anna = await login("anna", ANNA);
  const nu = await waitFor("alle bestanden", async () => { const n = lees(data); return Object.keys(v.voor.bestanden).every((f) => n.bestanden[f]) && n; }, 60_000, 1000).catch(() => lees(data));
  for (const [t, rijen] of Object.entries(v.voor.tabellen)) {
    const nieuw = new Set(nu.tabellen[t] ?? []), mist = rijen.filter((r) => !nieuw.has(r));
    zeg(!mist.length, `${t}: ${mist.length} van ${rijen.length} regels anders of weg, zoals ${mist[0]?.slice(0, 200)}`);
  }
  for (const [f, s] of Object.entries(v.voor.bestanden)) zeg(nu.bestanden[f] === s, `bestand ${f} is ${nu.bestanden[f] ? "veranderd" : "weg"}`);
  // En het werkt ook echt, zoals iemand het gebruikt.
  const haal = async (p: string, t = token) => { const r = await fetch(url + p, { headers: { authorization: `Bearer ${t}` } }); return { status: r.status, body: Buffer.from(await r.arrayBuffer()) }; };
  zeg(sha((await haal(`/api/photos/${v.foto.id}/original`)).body) === v.foto.sha, "de foto komt niet gaaf terug");
  zeg((await haal(`/api/photos/${v.foto.id}/thumb`, anna)).status === 200, "Anna ziet het gedeelde album niet");
  const G: any = await import(new URL("../../web/kluis/geheim.js", import.meta.url).href);
  const slot = (await api(url, "/api/kluis", { token })).json, open = await G.openKluis(slot.id, await G.hoofdsleutel(slot, { wachtwoord: KLUIS })), items = (await api(url, "/api/kluis/items", { token })).json.items;
  zeg((await open.lees(v.kluis.id, 1, items[0].kop)).tekst === v.kluis.tekst, "de kluis gaat niet open");
  zeg((await api(url, "/api/events", { method: "POST", token, body: { title: "Na het herstel", start: Date.now(), end: Date.now() + 36e5 } })).status === 200, "er kan niets nieuws bij");
  return fout;
}

/** Een nagebootste Hetzner: "een server bestellen" start een echte server op deze computer, met wat de telefoon hem meegaf. */
export async function nepHetzner(baseDir: string, clusterPort: number, sleutel: string) {
  const lokaal = new LocalProvider({ baseDir }), httpPort = await freePort(), gemaakt: { dir: string }[] = [], fouten: string[] = [];
  const server = http.createServer((req, res) => {
    const delen: Buffer[] = []; req.on("data", (d) => delen.push(d)); req.on("end", async () => {
      const send = (s: number, j: unknown) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
      if (req.headers.authorization !== `Bearer ${sleutel}`) return send(401, { error: { code: "unauthorized", message: "unable to authenticate" } });
      if (req.method === "GET") return send(200, { servers: [], server_types: [], meta: { pagination: { next_page: null } } });
      if (req.method === "POST" && req.url === "/servers") {
        const b = JSON.parse(Buffer.concat(delen).toString());
        await lokaal.create({ cluster: "test", nodeId: b.labels.node, kind: "data", region: b.location, size: b.server_type, userData: b.user_data, env: { CLUSTER_PORT: String(clusterPort), HTTP_PORT: String(httpPort) } } as never);
        gemaakt.push({ dir: Object.values(JSON.parse(fs.readFileSync(path.join(baseDir, "servers.json"), "utf8")) as Record<string, { dir: string }>).at(-1)!.dir });
        return send(201, { server: { id: 42, public_net: { ipv4: { ip: "127.0.0.1" }, ipv6: { ip: "::1/64" } }, server_type: { prices: [] } } });
      }
      fouten.push(`${req.method} ${req.url}`); send(201, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, apiUrl: `http://127.0.0.1:${httpPort}`, gemaakt, data: () => path.join(gemaakt.at(-1)!.dir, "data"),
    log: () => { const f = gemaakt.length ? path.join(gemaakt.at(-1)!.dir, "node.log") : ""; return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").slice(-25).join("\n") : "er is geen server besteld"; },
    async stop() { server.close(); for (const id of Object.keys(JSON.parse(fs.existsSync(path.join(baseDir, "servers.json")) ? fs.readFileSync(path.join(baseDir, "servers.json"), "utf8") : "{}"))) await lokaal.destroy(id); } };
}
