// taal: niet vertalen (de cloud leest deze foutmeldingen, geen mens)
/**
 * Back-up op een eigen machine: een kleine opslagserver die dezelfde taal spreekt als de opslag bij een aanbieder (S3), voor één cloud.
 * Zo werkt al het bestaande ermee: back-ups, tijdmachine, hersteltest, nieuwe servers en servers met een oudere versie.
 *
 * De server is er alleen om te bewaren. Weggooien kan niet over het netwerk, ook niet met de juiste sleutel, en van een bestand dat
 * overschreven wordt blijft de vorige inhoud OUD_DAGEN staan. Wie de cloud overneemt kan de back-up dus niet wissen. Oude volledige back-ups
 * ruimt deze machine zelf op (main.ts).
 *
 * Op schijf staat alles onder zijn eigen naam, zoals in de kopie thuis. Terughalen kan daarom ook zonder deze server (zekerheid/terughalen.ts).
 * De inhoud is al versleuteld als hij binnenkomt; de lijn zelf is gewoon http, met een handtekening (AWS Signature V4) onder elk verzoek.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface OpslagOpties { dir: string; bucket: string; accessKey: string; secretKey: string; versie?: string; /** Zo lang blijven oude back-ups staan; alleen om te laten zien. */ dagen?: number; /** Zoveel bytes blijven altijd vrij. */ reserve?: number; ruimte?: () => { vrij: number; totaal: number } }

export const STAND = ".stand";
export const OUD = ".oud", OUD_DAGEN = 30;
const MET_MERK = 64 * 1024;
const BEZIG = ".bezig", SPELING_MS = 15 * 60_000, PER_KEER = 1000;

class Nee extends Error { constructor(readonly status: number, readonly code: string, bericht: string) { super(bericht); } }

const hmac = (k: Buffer | string, d: string) => crypto.createHmac("sha256", k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const xmlTekst = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const gelijk = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** "20261226T220000Z" in ms, of NaN. */
const tijd = (s: string) => { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(s); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN; };

/** Klopt de handtekening? Gooit `Nee` als dat niet zo is. Zowel de variant in de headers als die in het adres (tijdelijke links). */
export function controleer(o: Pick<OpslagOpties, "accessKey" | "secretKey">, req: Pick<IncomingMessage, "method" | "url" | "headers">, nu = Date.now()) {
  const weiger = () => new Nee(403, "SignatureDoesNotMatch", "De handtekening klopt niet");
  const [pad, vraag = ""] = (req.url ?? "/").split("?", 2), q = new URLSearchParams(vraag), h = req.headers;
  const header = /^AWS4-HMAC-SHA256 Credential=([^,]+), ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/.exec(h.authorization ?? "");
  const cred = header?.[1] ?? q.get("X-Amz-Credential") ?? "", namen = (header?.[2] ?? q.get("X-Amz-SignedHeaders") ?? "").split(";"), sig = header?.[3] ?? q.get("X-Amz-Signature") ?? "";
  const datum = header ? String(h["x-amz-date"] ?? "") : q.get("X-Amz-Date") ?? "", at = tijd(datum), scope = cred.split("/").slice(1);
  if (!cred || !sig) throw new Nee(403, "AccessDenied", "Alleen met een handtekening");
  if (!gelijk(cred.split("/")[0], o.accessKey) || scope.length !== 4 || scope[0] !== datum.slice(0, 8) || scope[2] !== "s3" || scope[3] !== "aws4_request" || !namen.includes("host")) throw weiger();
  // Alles wat de betekenis van het verzoek verandert, hoort onder de handtekening te vallen.
  if (Object.keys(h).some((n) => n.startsWith("x-amz-") && !namen.includes(n))) throw weiger();
  const geldig = header ? SPELING_MS : Math.min(Number(q.get("X-Amz-Expires")) || 0, 7 * 86400) * 1000;
  if (!Number.isFinite(at) || nu > at + geldig || at > nu + SPELING_MS) throw new Nee(403, "RequestTimeTooSkewed", "Het verzoek is verlopen, of de klok van een van beide machines loopt niet goed");
  const inhoud = header ? String(h["x-amz-content-sha256"] ?? "") : "UNSIGNED-PAYLOAD";
  if (inhoud !== "UNSIGNED-PAYLOAD" && !/^[0-9a-f]{64}$/.test(inhoud)) throw weiger();
  const paren = [...q].filter(([k]) => k !== "X-Amz-Signature").map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join("&");
  const canon = [req.method, pad, paren, namen.map((n) => `${n}:${String(h[n] ?? "").trim()}\n`).join(""), namen.join(";"), inhoud].join("\n");
  const sleutel = hmac(hmac(hmac(hmac("AWS4" + o.secretKey, scope[0]), scope[1]), "s3"), "aws4_request");
  const goed = crypto.createHmac("sha256", sleutel).update(["AWS4-HMAC-SHA256", datum, scope.join("/"), crypto.createHash("sha256").update(canon).digest("hex")].join("\n")).digest("hex");
  if (!gelijk(sig, goed)) throw weiger();
  return { sha256: inhoud === "UNSIGNED-PAYLOAD" ? null : inhoud };
}

/** Pas "bewaard" zeggen als het echt op de schijf staat. */
async function naarSchijf(p: string) { const f = await fs.promises.open(p, "r"); try { await f.sync(); } finally { await f.close(); } }

/** Een sleutel als pad onder `dir`. Namen die met een punt beginnen en LEESMIJ.txt zijn van deze machine zelf: daar kan de cloud niet bij. */
export function padVoor(dir: string, key: string): string {
  const delen = key.split("/");
  if (!key || key === "LEESMIJ.txt" || key.length > 1000 || /[\x00-\x1f\\]/.test(key) || delen.some((d) => !d || d.startsWith(".") || Buffer.byteLength(d) > 200)) throw new Nee(400, "InvalidArgument", "Deze naam kan niet");
  return path.join(dir, ...delen);
}

/** Alle sleutels onder `prefix`, op volgorde van S3 (bytes). */
async function sleutels(dir: string, prefix: string): Promise<string[]> {
  const uit: string[] = [], begin = prefix.split("/").slice(0, -1);
  if (begin.some((d) => !d || d.startsWith("."))) return [];
  const loop = async (map: string, voor: string) => {
    const rij = await fs.promises.readdir(map, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT" || e.code === "ENOTDIR") return []; throw e; });
    for (const e of rij) {
      if (e.name.startsWith(".") || e.name.startsWith("@")) continue; // "@eaDir" en dergelijke zijn van de NAS
      const key = voor + e.name;
      if (e.isDirectory()) { if (`${key}/`.startsWith(prefix) || prefix.startsWith(`${key}/`)) await loop(path.join(map, e.name), `${key}/`); }
      else if (key.startsWith(prefix)) uit.push(key);
    }
  };
  await loop(path.join(dir, ...begin), begin.length ? `${begin.join("/")}/` : "");
  return uit.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function maakOpslag(o: OpslagOpties): http.Server {
  const dir = path.resolve(o.dir), basis = `/${o.bucket}`, reserve = o.reserve ?? 2e9;
  fs.mkdirSync(path.join(dir, BEZIG), { recursive: true, mode: 0o700 });
  // Wat bij een vorige start half binnen was.
  for (const f of fs.readdirSync(path.join(dir, BEZIG))) fs.rmSync(path.join(dir, BEZIG, f), { force: true });
  const ruimte = o.ruimte ?? (() => { const s = fs.statfsSync(dir); return { vrij: s.bavail * s.bsize, totaal: s.blocks * s.bsize }; });
  const lijsten = new Map<string, { at: number; l: string[] }>();

  const xml = (res: ServerResponse, status: number, body: string) => res.writeHead(status, { "content-type": "application/xml" }).end(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`);

  async function lijst(res: ServerResponse, q: URLSearchParams) {
    const prefix = q.get("prefix") ?? "", token = q.get("continuation-token"), na = token ? Buffer.from(token, "base64url").toString() : q.get("start-after") ?? "";
    const max = Math.min(PER_KEER, Math.max(1, Number(q.get("max-keys")) || PER_KEER));
    // Een lange lijst komt in stukken; de vervolgstukken komen uit dezelfde telling.
    let b = token ? lijsten.get(prefix) : undefined;
    if (!b || Date.now() - b.at > 5 * 60_000) { b = { at: Date.now(), l: await sleutels(dir, prefix) }; lijsten.clear(); lijsten.set(prefix, b); }
    let i = 0;
    if (na) { let lo = 0, hi = b.l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (b.l[m] > na) hi = m; else lo = m + 1; } i = lo; }
    const deel = b.l.slice(i, i + max), meer = i + max < b.l.length;
    const stats = await Promise.all(deel.map((k) => fs.promises.stat(path.join(dir, k)).catch(() => null)));
    if (!meer) lijsten.delete(prefix);
    xml(res, 200, `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${xmlTekst(o.bucket)}</Name><Prefix>${xmlTekst(prefix)}</Prefix><KeyCount>${deel.length}</KeyCount><MaxKeys>${max}</MaxKeys><IsTruncated>${meer}</IsTruncated>${meer ? `<NextContinuationToken>${Buffer.from(deel[deel.length - 1]).toString("base64url")}</NextContinuationToken>` : ""}${deel.map((k, n) => (stats[n] ? `<Contents><Key>${xmlTekst(k)}</Key><LastModified>${stats[n]!.mtime.toISOString()}</LastModified><Size>${stats[n]!.size}</Size><StorageClass>STANDARD</StorageClass></Contents>` : "")).join("")}</ListBucketResult>`);
  }

  async function bewaar(req: IncomingMessage, res: ServerResponse, key: string, sha256: string | null) {
    const doel = padVoor(dir, key), groot = Number(req.headers["content-length"]);
    if (!Number.isInteger(groot) || groot < 0) throw new Nee(411, "MissingContentLength", "De grootte ontbreekt");
    if (req.headers["x-amz-copy-source"]) throw new Nee(501, "NotImplemented", "Kopiëren kan hier niet");
    if (ruimte().vrij - groot < reserve) throw new Nee(507, "InsufficientStorage", "De schijf van deze machine is vol");
    const tmp = path.join(dir, BEZIG, crypto.randomBytes(8).toString("hex")), md5 = crypto.createHash("md5"), sha = crypto.createHash("sha256");
    let n = 0;
    try {
      const tel = new Transform({ transform(c: Buffer, _e, klaar) { n += c.length; md5.update(c); if (sha256) sha.update(c); klaar(null, c); } });
      await pipeline(req, tel, fs.createWriteStream(tmp, { flags: "wx", mode: 0o600 }));
      const som = md5.digest();
      if (n !== groot) throw new Nee(400, "IncompleteBody", "Niet alles is aangekomen");
      if ((req.headers["content-md5"] && req.headers["content-md5"] !== som.toString("base64")) || (sha256 && sha.digest("hex") !== sha256)) throw new Nee(400, "BadDigest", "De inhoud is onderweg veranderd");
      await naarSchijf(tmp);
      await omDeBeurt(key, async () => {
        await alsHetKlopt(req, doel);
        await fs.promises.mkdir(path.dirname(doel), { recursive: true, mode: 0o700 });
        await vorigeBewaren(key, doel);
        await fs.promises.rename(tmp, doel);
        await naarSchijf(path.dirname(doel));
      });
      res.writeHead(200, { etag: `"${som.toString("hex")}"` }).end();
    } finally { await fs.promises.rm(tmp, { force: true }); }
  }
  /** Per bestand één tegelijk: tussen kijken wat er staat en het vervangen mag er niets anders bij komen. */
  const beurten = new Map<string, Promise<unknown>>();
  async function omDeBeurt(key: string, f: () => Promise<void>) {
    const p = (beurten.get(key) ?? Promise.resolve()).then(f, f), stil = p.catch(() => {}); beurten.set(key, stil);
    try { await p; } finally { if (beurten.get(key) === stil) beurten.delete(key); }
  }
  /** "Alleen als er nog staat wat ik las", of "alleen als er nog niets staat". Daarmee kan deze machine meebeslissen (cluster/opslagstem). */
  async function alsHetKlopt(req: IncomingMessage, doel: string) {
    const als = req.headers["if-match"], nieuw = req.headers["if-none-match"], nee = () => new Nee(412, "PreconditionFailed", "Er staat intussen iets anders");
    if (nieuw !== undefined && nieuw !== "*") throw new Nee(501, "NotImplemented", "Dit kan hier niet");
    if (nieuw && fs.existsSync(doel)) throw nee();
    if (als !== undefined && (!fs.existsSync(doel) || (await merk(doel)) !== als.replace(/^"|"$/g, ""))) throw nee();
  }
  /** Alleen van kleine bestanden, zoals dat van de stem: van een video zou het minuten rekenen zijn. */
  async function merk(f: string) { const { size } = await fs.promises.stat(f); return size > MET_MERK ? null : crypto.createHash("md5").update(await fs.promises.readFile(f)).digest("hex"); }
  /** Van elke dag blijft de eerste vorige inhoud staan; die kan niemand daarna nog vervangen. */
  async function vorigeBewaren(key: string, doel: string) {
    if (!fs.existsSync(doel)) return;
    const oud = path.join(dir, OUD, new Date().toISOString().slice(0, 10), key);
    if (fs.existsSync(oud)) return;
    await fs.promises.mkdir(path.dirname(oud), { recursive: true, mode: 0o700 });
    // Een tweede naam voor hetzelfde bestand kost geen ruimte; op een schijf die dat niet kan (exFAT) wordt het een kopie.
    await fs.promises.link(doel, oud).catch(() => fs.promises.copyFile(doel, oud));
  }

  async function doe(req: IncomingMessage, res: ServerResponse) {
    const { sha256 } = controleer(o, req), [pad, vraag = ""] = req.url!.split("?", 2), q = new URLSearchParams(vraag), m = req.method;
    if (pad === "/" && m === "GET") return xml(res, 200, `<ListAllMyBucketsResult><Buckets><Bucket><Name>${xmlTekst(o.bucket)}</Name></Bucket></Buckets></ListAllMyBucketsResult>`);
    if (pad !== basis && !pad.startsWith(`${basis}/`)) throw new Nee(404, "NoSuchBucket", "Deze opslag bestaat niet");
    let key: string;
    try { key = decodeURIComponent(pad.slice(basis.length + 1)); } catch { throw new Nee(400, "InvalidURI", "Dit adres kan niet"); }
    if (!key) {
      if (m === "HEAD") return void res.writeHead(200).end();
      if (m === "GET" && q.has("versioning")) return xml(res, 200, "<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>");
      if (m === "GET" && q.get("list-type") === "2") return lijst(res, q);
      // Niets weggooien is hier geen instelling maar de regel; de vraag om het aan te zetten klopt dus altijd.
      if (m === "PUT" && (q.has("versioning") || q.has("object-lock"))) { req.resume(); return void res.writeHead(200).end(); }
      throw new Nee(501, "NotImplemented", "Dit kan hier niet");
    }
    if (key === STAND && m === "GET") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...ruimte(), versie: o.versie ?? "", dagen: o.dagen }));
    if (m === "PUT") return bewaar(req, res, key, sha256);
    if (m === "DELETE") throw new Nee(403, "AccessDenied", "Deze opslag gooit niets weg");
    if (m !== "GET" && m !== "HEAD") throw new Nee(405, "MethodNotAllowed", "Dit kan hier niet");
    const f = await fs.promises.open(padVoor(dir, key), "r").catch(() => null), st = await f?.stat();
    if (!f || !st?.isFile()) { await f?.close(); throw new Nee(404, "NoSuchKey", "Dit bestand is er niet"); }
    const kop = { "content-length": st.size, "content-type": "application/octet-stream", "last-modified": st.mtime.toUTCString() };
    if (st.size <= MET_MERK) {
      // De inhoud en het merk uit dezelfde lezing: ook als het bestand net vervangen wordt horen ze bij elkaar.
      const inhoud = await f.readFile().finally(() => f.close());
      return void res.writeHead(200, { ...kop, "content-length": inhoud.length, etag: `"${crypto.createHash("md5").update(inhoud).digest("hex")}"` }).end(m === "HEAD" ? undefined : inhoud);
    }
    res.writeHead(200, kop);
    if (m === "HEAD") { await f.close(); return void res.end(); }
    // Valt het lezen halverwege stil, dan breekt de verbinding: nooit een half bestand dat er heel uitziet.
    await pipeline(f.createReadStream(), res).catch(() => { res.destroy(); });
  }

  const server = http.createServer((req, res) => {
    doe(req, res).catch((e: Error) => {
      if (!(e instanceof Nee)) console.error("[opslag]", e.message);
      if (res.headersSent || res.destroyed) return void res.destroy();
      const n = e instanceof Nee ? e : new Nee(500, "InternalError", "Er ging iets mis op deze machine");
      // Er komt misschien nog een heel bestand aan dat niemand wil: verbinding dicht na het antwoord.
      res.setHeader("connection", "close");
      if (req.method === "HEAD") return void res.writeHead(n.status).end();
      xml(res, n.status, `<Error><Code>${n.code}</Code><Message>${xmlTekst(n.message)}</Message></Error>`);
    });
  });
  server.requestTimeout = 6 * 3600e3; server.headersTimeout = 30_000; server.timeout = 5 * 60_000; server.maxConnections = 100;
  return server;
}
