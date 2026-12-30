import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { grens } from "../grens.js";
import { metBron } from "../stroom.js";
import { request } from "../verkeer.js";
import { geldig, inGat, vergeleken, type Gat } from "./gat.js";

export interface StoreConfig {
  name: string;
  type: "s3" | "fs";
  /** replica = werkopslag (mag opruimen), backup = alleen toevoegen, en alleen uitdunnen als de eigenaar dat kiest (uitdunnen.ts). Zet versiebeheer/object-lock aan bij de aanbieder. */
  purpose: "replica" | "backup";
  country?: string;
  // s3
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKey?: string;
  secretKey?: string;
  pathStyle?: boolean;
  prefix?: string;
  /** Naam van een eigen machine met een back-up (eigenopslag.ts). De lijn is dan http: er gaat alleen versleutelde inhoud over, en een kopie van het programma met zijn bewijs van echtheid erbij (programma.ts). */
  eigen?: string;
  /** Gekoppeld in de app (aanbiederroutes.ts). De beheerconsole kent hem niet; stuurt die zijn lijst, dan blijft hij staan. */
  uitApp?: boolean;
  /** De sleutel van je cloud kan hier lezen en toevoegen, en niets wissen (opslagmaken.ts). Oude back-ups weghalen kan dan alleen de eigenaar. */
  alleenToevoegen?: boolean;
  /** Wat er in deze tijden in de opslag kwam telt niet mee: je cloud ging terug naar een moment van ervoor (gat.ts). */
  over?: Gat[];
  /** Bestanden in deze back-up komen meteen in de goedkopere soort opslag, als de aanbieder die heeft (lagen.ts). Zo rekende de Dienst je pakket. */
  zuinig?: boolean;
  // fs (NAS, USB-schijf, tests)
  dir?: string;
}

/** Waar een opslag echt is. Een andere bucket met dezelfde naam is een andere opslag: wat over de oude bekend was, geldt daar niet. */
export const kenmerk = ({ name, endpoint, bucket, prefix, dir }: Pick<StoreConfig, "name" | "endpoint" | "bucket" | "prefix" | "dir">) => crypto.createHash("sha256").update(JSON.stringify([name, endpoint, bucket, prefix, dir])).digest("hex").slice(0, 16);

/** Het object bestaat, maar staat in het archief en is nu niet te lezen. */
export class InArchief extends Error {}

/** Tot wanneer een object op slot gaat; `voorNiemand`: ook de eigenaar en de aanbieder kunnen het dan niet eerder openen. */
export type Slot = number | { tot: number; voorNiemand: true };

export interface ObjectStore {
  readonly name: string;
  readonly purpose: "replica" | "backup";
  readonly config: StoreConfig;
  /** `klasse`: de opslagklasse bij de aanbieder (lagen.ts); leeg = de gewone. */
  put(key: string, body: Buffer | Readable, size?: number, klasse?: string, /** Tot dan kan niemand dit object wissen, ook deze cloud niet (object-lock). */ slotTot?: Slot): Promise<void>;
  get(key: string): Promise<Readable | null>;
  getBuffer(key: string): Promise<Buffer | null>;
  head(key: string): Promise<boolean>;
  /** `na`: alleen sleutels die in de volgorde na deze komen. */
  list(prefix: string, na?: string): Promise<{ key: string; size: number; klasse?: string; at?: number }[]>;
  delete(key: string): Promise<void>;
  /** Een object dat er al staat in een andere klasse zetten. Niet in een opslag met versiebeheer: daar blijft de oude versie staan. */
  zetKlasse?(key: string, klasse: string): Promise<void>;
  /** Bij de aanbieder zelf kopiëren, zonder de inhoud op te halen. */
  kopieer?(van: string, naar: string, klasse?: string, slotTot?: Slot): Promise<void>;
  /** Tot wanneer dit object op slot staat, voor zover de aanbieder dat zegt. */
  slotVan?(key: string): Promise<number | null>;
  /** Zoveel dagen staat alles hier na het toevoegen op slot; 0 = niet. */
  slotDagen?(): Promise<number>;
  /** Wat er al staat tot die dag op slot, zonder dat iemand het nog kan openen (langslot.ts). "later": er zit nog een ander slot op. "niet": dit bestand is er niet, of deze opslag kan het niet. */
  zetVast?(key: string, tot: number): Promise<"vast" | "later" | "niet">;
  /** Tot wanneer niemand dit object kan wissen; null = zo'n slot zit er niet op, of de aanbieder zegt het niet. */
  vastTot?(key: string): Promise<number | null>;
  versiebeheer?(): Promise<boolean>;
  oudeVersies?(): Promise<{ klasse?: string; size: number }[]>;
  /** Alles in een map echt weg, ook de oude versies, of alleen de bestanden in `alleen`. Wat op slot staat blijft tot het slot eraf is; false = dat kan nu nog niet. */
  wisVersies?(prefix: string, alleen?: Set<string>): Promise<boolean>;
  /** Hoe laat het bij de opslag zelf is (ms). */
  klok?(): Promise<number>;
  /** Een object uit het archief laten halen; het is na een paar uur weer te lezen. */
  uitArchief?(key: string, dagen: number): Promise<void>;
  /** De inhoud met het merk van deze versie (`etag`, zonder aanhalingstekens), of null als het object er niet is. */
  leesMet?(key: string, maxMs: number): Promise<{ inhoud: Buffer; etag: string } | null>;
  /**
   * Alleen schrijven als er nog precies die versie staat, of met `als: null` alleen als er nog niets staat. Geeft het nieuwe merk, of null als er
   * intussen iets anders staat. Een fout zegt niets: dan kan het wel of niet geschreven zijn. `kaal`: het merk zonder aanhalingstekens meesturen.
   * Of een aanbieder dit echt doet moet eerst blijken (opslagstem/proef.ts); wie de vraag niet kent, schrijft gewoon altijd.
   */
  zetAls?(key: string, inhoud: Buffer, als: { etag: string; kaal?: boolean } | null, maxMs: number): Promise<string | null>;
  /** Tijdelijke download-URL zonder inloggegevens (voor het opstarten van nieuwe nodes). */
  presignGet(key: string, seconds: number): string;
  /** Tijdelijke upload-URL (PUT), of null als deze opslag dat niet kan. */
  presignPut?(key: string, seconds: number): string | null;
}

export async function toBuffer(r: Readable): Promise<Buffer> {
  const out: Buffer[] = [];
  for await (const c of r) out.push(c as Buffer);
  return Buffer.concat(out);
}

// ───────── Bestandssysteem ─────────

export class FsStore implements ObjectStore {
  readonly name: string;
  readonly purpose: "replica" | "backup";
  private dir: string;
  constructor(readonly config: StoreConfig) {
    this.name = config.name;
    this.purpose = config.purpose;
    this.dir = path.resolve(config.dir!);
  }
  /** Pas bij gebruik, niet bij het maken: doet één opslag het niet, dan start de server gewoon op en werken de andere door. */
  private map() { fs.mkdirSync(this.dir, { recursive: true }); return this.dir; }
  private p(key: string) {
    const full = path.resolve(this.map(), key);
    if (!full.startsWith(this.dir + path.sep)) throw new Error("Ongeldige sleutel");
    return full;
  }
  async put(key: string, body: Buffer | Readable) {
    const { f, tmp } = await metBron(body, async () => {
      const f = this.p(key), tmp = `${f}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      fs.mkdirSync(path.dirname(f), { recursive: true });
      if (Buffer.isBuffer(body)) fs.writeFileSync(tmp, body);
      else await pipeline(body, fs.createWriteStream(tmp));
      return { f, tmp };
    });
    const fd = fs.openSync(tmp, "r");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, f);
    const dirfd = fs.openSync(path.dirname(f), "r");
    try { fs.fsyncSync(dirfd); } finally { fs.closeSync(dirfd); }
  }
  /** Een gewone map heeft geen oude versies: wat in een gat kwam is er dan gewoon niet. */
  private telt(key: string, at: number) { return vergeleken(key) || !inGat(this.config.over, at); }
  private er(key: string) { const f = this.p(key); return fs.existsSync(f) && (!this.config.over || this.telt(key, fs.statSync(f).mtimeMs)); }
  async get(key: string) {
    return this.er(key) ? fs.createReadStream(this.p(key)) : null;
  }
  async getBuffer(key: string) {
    return this.er(key) ? fs.readFileSync(this.p(key)) : null;
  }
  async head(key: string) {
    return this.er(key);
  }
  async list(prefix: string, na?: string) {
    const base = path.join(this.map(), prefix);
    const start = fs.existsSync(base) && fs.statSync(base).isDirectory() ? base : path.dirname(base);
    const out: { key: string; size: number; at?: number }[] = [];
    const walk = (d: string) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else if (!e.name.endsWith(".tmp")) {
          const key = path.relative(this.dir, full).split(path.sep).join("/");
          if (key.startsWith(prefix) && (!na || key > na)) { const st = fs.statSync(full); if (this.telt(key, st.mtimeMs)) out.push({ key, size: st.size, at: st.mtimeMs }); }
        }
      }
    };
    walk(start);
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }
  async delete(key: string) {
    fs.rmSync(this.p(key), { force: true });
  }
  async kopieer(van: string, naar: string) {
    await this.put(naar, fs.createReadStream(this.p(van)));
  }
  presignGet(key: string) {
    return "file://" + this.p(key);
  }
  presignPut(key: string) {
    fs.mkdirSync(path.dirname(this.p(key)), { recursive: true });
    return "file://" + this.p(key);
  }
}

// ───────── S3-compatibel (Hetzner, Scaleway, UpCloud, OVH, Exoscale, MinIO …) ─────────

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encKey = (k: string) => k.split("/").map(enc).join("/");
const sha256hex = (d: string | Buffer) => crypto.createHash("sha256").update(d).digest("hex");
const hmac = (k: Buffer | string, d: string) => crypto.createHmac("sha256", k).update(d).digest();

/** Op slot tot die dag. GOVERNANCE: alleen de eigenaar kan het bij de aanbieder zelf nog openbreken. COMPLIANCE (`voorNiemand`): helemaal niemand, ook de aanbieder niet. */
const opSlot = (slot?: Slot): Record<string, string> => { const { tot, voorNiemand } = typeof slot === "object" ? slot : { tot: slot, voorNiemand: false }; return tot ? { "x-amz-object-lock-mode": voorNiemand ? "COMPLIANCE" : "GOVERNANCE", "x-amz-object-lock-retain-until-date": new Date(tot).toISOString() } : {}; };
interface Versie { key: string; id: string; /** Een merkteken dat het bestand gewist is, zonder inhoud. */ weg: boolean; /** De versie die nu geldt. */ nu: boolean; size: number; klasse?: string; /** Wanneer hij erin kwam, volgens de opslag. */ at?: number }
/** Eén bestand zoals het in de opslag staat, voor wie van buiten kijkt (../console/nakijken.ts). `at` komt van de aanbieder. */
export interface Staat {
  key: string; size: number; at?: number;
  /** De versie die geldt, als dat niet de nieuwste is (gat.ts). */ id?: string;
  /** Zoveel eerdere versies staan er nog onder. */ eerder: number;
  /** Er staat alleen nog dat het gewist is. */ weg?: boolean;
}
/** Deze opslag bewaart geen oude versies, of laat ze niet zien. */
class GeenVersies extends Error {}
const tijd = (ms: number) => grens(Math.max(1, Math.round(ms)));
/** Het merk van een versie zonder aanhalingstekens: bij lezen en schrijven zet niet elke aanbieder ze er op dezelfde manier omheen. */
const kaalMerk = (h: string | string[] | undefined) => String(h ?? "").replace(/^W\//, "").replace(/^"|"$/g, "");
const ontsnap = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tijdIn = (xml: string) => Date.parse(/<LastModified>([^<]+)<\/LastModified>/.exec(xml)?.[1] ?? "") || undefined;
/** Het antwoord op ListObjectVersions, met de volledige sleutels. */
const versiesIn = (xml: string): Versie[] => [...xml.matchAll(/<(Version|DeleteMarker)>([\s\S]*?)<\/\1>/g)].map((m) => ({ key: ontsnap(/<Key>([\s\S]*?)<\/Key>/.exec(m[2])?.[1] ?? ""), id: /<VersionId>([\s\S]*?)<\/VersionId>/.exec(m[2])?.[1] ?? "", weg: m[1] === "DeleteMarker", nu: /<IsLatest>true</.test(m[2]), size: Number(/<Size>(\d+)<\/Size>/.exec(m[2])?.[1] ?? 0), klasse: /<StorageClass>([^<]+)</.exec(m[2])?.[1], at: tijdIn(m[2]) }));

export class S3Store implements ObjectStore {
  readonly name: string;
  readonly purpose: "replica" | "backup";
  private endpoint: URL;
  /** Het voorvoegsel in de bucket waar alles van deze opslag onder staat, met een streep erachter, of niets. */
  private voor: string;
  constructor(readonly config: StoreConfig) {
    this.name = config.name;
    this.purpose = config.purpose;
    this.voor = config.prefix ? config.prefix.replace(/\/$/, "") + "/" : "";
    this.endpoint = new URL(config.endpoint!);
  }

  private url(key: string, query: Record<string, string> = {}) {
    // Lege sleutel = bucket-niveau (list, bucket aanmaken/instellen): daar hoort het voorvoegsel niet in het pad.
    const k = key && this.voor + key;
    const pathStyle = this.config.pathStyle !== false;
    const host = pathStyle ? this.endpoint.host : `${this.config.bucket}.${this.endpoint.host}`;
    const p = (pathStyle ? `/${this.config.bucket}` : "") + (k ? "/" + encKey(k) : pathStyle ? "" : "/");
    const qs = Object.keys(query).sort().map((q) => `${enc(q)}=${enc(query[q])}`).join("&");
    return { host, path: p || "/", qs, href: `${this.endpoint.protocol}//${host}${p || "/"}${qs ? "?" + qs : ""}` };
  }

  private signingKey(date: string) {
    const region = this.config.region ?? "us-east-1";
    const k = hmac(hmac(hmac(hmac("AWS4" + this.config.secretKey, date), region), "s3"), "aws4_request");
    return { k, scope: `${date}/${region}/s3/aws4_request` };
  }

  /** AWS Signature V4 (header-variant) met UNSIGNED-PAYLOAD. De app verstuurt grote bestanden zelf, met deze handtekening. */
  sign(method: string, key: string, query: Record<string, string>, extra: Record<string, string> = {}) {
    const u = this.url(key, query);
    const amzDate = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const headers: Record<string, string> = { host: u.host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-date": amzDate, ...extra };
    const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
    const canon = [method, u.path, u.qs, names.map((h) => `${h}:${String(headers[h]).trim()}\n`).join(""), names.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
    const { k, scope } = this.signingKey(amzDate.slice(0, 8));
    const sts = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canon)].join("\n");
    const sig = crypto.createHmac("sha256", k).update(sts).digest("hex");
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.config.accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}`;
    return { url: u.href, headers };
  }

  private async req(method: "GET" | "PUT" | "HEAD" | "DELETE" | "POST", key: string, query: Record<string, string> = {}, body?: Buffer | Readable, size?: number, extraHeaders: Record<string, string> = {}, signal?: AbortSignal) {
    const extra: Record<string, string> = { ...extraHeaders };
    if (method === "PUT" || method === "POST") extra["content-length"] = String(Buffer.isBuffer(body) ? body.length : size ?? 0);
    const { url, headers } = this.sign(method, key, query, extra);
    return request(url, { method, headers, body, headersTimeout: 60_000, bodyTimeout: 300_000, signal });
  }

  put(key: string, body: Buffer | Readable, size?: number, klasse?: string, slotTot?: Slot) { return metBron(body, () => this.breng(key, body, size, klasse, slotTot)); }
  private async breng(key: string, body: Buffer | Readable, size?: number, klasse?: string, slotTot?: Slot) {
    // Buckets met object-lock (back-upopslag) eisen Content-MD5; daarvoor moet de inhoud in het geheugen.
    // Grote bestanden (video's) gaan daarvoor eerst naar de schijf, anders raakt het geheugen van een kleine server vol.
    let tmp: string | null = null, md5: string | null = null;
    try {
      if (!Buffer.isBuffer(body) && this.purpose === "backup" && size !== undefined && size > 8 * 1024 * 1024) {
        const dir = path.join(process.env.DATA_DIR ?? os.tmpdir(), "tmp");
        fs.mkdirSync(dir, { recursive: true });
        tmp = path.join(dir, `put-${crypto.randomBytes(6).toString("hex")}`);
        const hash = crypto.createHash("md5");
        await pipeline(body, async function* (src) { for await (const c of src) { hash.update(c as Buffer); yield c; } }, fs.createWriteStream(tmp));
        md5 = hash.digest("base64");
        body = fs.createReadStream(tmp);
      } else if (!Buffer.isBuffer(body) && (size === undefined || this.purpose === "backup")) body = await toBuffer(body);
      if (Buffer.isBuffer(body)) md5 = crypto.createHash("md5").update(body).digest("base64");
      await metBron(body, async () => {
        const r = await this.req("PUT", key, {}, body, size, { ...(md5 ? { "content-md5": md5 } : {}), ...(klasse ? { "x-amz-storage-class": klasse } : {}), ...opSlot(slotTot) });
        const text = await r.body.text();
        if (r.statusCode >= 300) throw new Error(`${this.name}: PUT ${key} → ${r.statusCode} ${text.slice(0, 200)}`);
      });
    } finally { if (tmp) fs.rmSync(tmp, { force: true }); }
  }
  async get(key: string) {
    let r = await this.req("GET", key);
    if (this.over && this.twijfel(r)) {
      await r.body.dump();
      const v = await this.versieVan(key);
      if (!v) return null;
      r = await this.req("GET", key, v.id ? { versionId: v.id } : {});
    }
    if (r.statusCode === 404) { await r.body.dump(); return null; }
    if (r.statusCode >= 300) {
      const text = await r.body.text();
      if (/InvalidObjectState/.test(text)) throw new InArchief(`${this.name}: ${key} staat in het archief`);
      throw new Error(`${this.name}: GET ${key} → ${r.statusCode} ${text.slice(0, 200)}`);
    }
    return Readable.from(r.body);
  }
  async getBuffer(key: string) {
    const s = await this.get(key);
    return s ? toBuffer(s) : null;
  }
  async leesMet(key: string, maxMs: number) {
    const r = await this.req("GET", key, {}, undefined, undefined, {}, tijd(maxMs));
    if (r.statusCode === 404) { await r.body.dump(); return null; }
    const inhoud = Buffer.from(await r.body.arrayBuffer()), etag = kaalMerk(r.headers.etag);
    if (r.statusCode >= 300) throw new Error(`${this.name}: GET ${key} → ${r.statusCode} ${inhoud.toString("utf8", 0, 200)}`);
    if (!etag) throw new Error(`${this.name}: ${key} heeft geen merk`);
    return { inhoud, etag };
  }
  async zetAls(key: string, inhoud: Buffer, als: { etag: string; kaal?: boolean } | null, maxMs: number) {
    const voorwaarde: Record<string, string> = als ? { "if-match": als.kaal ? als.etag : `"${als.etag}"` } : { "if-none-match": "*" };
    const r = await this.req("PUT", key, {}, inhoud, undefined, { "content-md5": crypto.createHash("md5").update(inhoud).digest("base64"), ...voorwaarde }, tijd(maxMs)), text = await r.body.text();
    // 412: er staat iets anders. 409: een ander was tegelijk bezig. 404: er staat niets meer. Bij alle drie is er niets geschreven.
    if (r.statusCode === 412 || r.statusCode === 409 || (als && r.statusCode === 404)) return null;
    if (r.statusCode >= 300) throw new Error(`${this.name}: PUT ${key} → ${r.statusCode} ${text.slice(0, 200)}`);
    const etag = kaalMerk(r.headers.etag);
    if (!etag) throw new Error(`${this.name}: ${key} kreeg geen merk`);
    return etag;
  }
  async head(key: string) {
    const r = await this.req("HEAD", key);
    await r.body.dump();
    if (this.over && this.twijfel(r)) return !!(await this.versieVan(key));
    if (r.statusCode === 404) return false;
    if (r.statusCode >= 300) throw new Error(`${this.name}: HEAD ${key} → ${r.statusCode}`);
    return true;
  }
  /** Alleen als deze opslag een tijd heeft die niet meetelt (gat.ts). */
  private get over() { return this.config.over?.length ? this.config.over : undefined; }
  /** Is dit antwoord van na het moment waar je naar terugging, of is het bestand weg, dan kan er een oudere versie zijn die geldt. */
  private twijfel(r: { statusCode: number; headers: Record<string, string | string[] | undefined> }) {
    return r.statusCode === 404 || (r.statusCode < 300 && inGat(this.over, Date.parse(String(r.headers["last-modified"] ?? ""))));
  }
  /** De versie van één bestand die geldt. Zonder nummer: de opslag bewaart geen versies, en dan is het wat er nu staat. */
  private async versieVan(key: string): Promise<{ id: string; nu: boolean } | null> {
    const heel = this.voor + key, l: Versie[] = [];
    try { for await (const v of this.versies(heel)) { if (v.key === heel) l.push(v); else if (v.key > heel) break; } }
    catch (e) { if (!(e instanceof GeenVersies)) throw e; return vergeleken(key) && (await this.req("HEAD", key).then(async (r) => { await r.body.dump(); return r.statusCode < 300; })) ? { id: "", nu: true } : null; }
    return geldig(l, this.over, key);
  }
  async klok() {
    const r = await this.req("HEAD", ""); await r.body.dump();
    const at = Date.parse(String(r.headers.date ?? ""));
    if (!at) throw new Error(`${this.name}: zegt niet hoe laat het is`);
    return at;
  }
  /** Als `list`, maar zoals het was: van elk bestand de versie die geldt. */
  private async lijstToen(prefix: string, na?: string) {
    const out: { key: string; size: number; klasse?: string; at?: number }[] = [], heel = this.voor + prefix;
    let rij: Versie[] = [];
    const klaar = () => { const v = rij.length ? geldig(rij, this.over, rij[0].key.slice(this.voor.length)) : null; if (v) out.push({ key: v.key.slice(this.voor.length), size: v.size, klasse: v.klasse, at: v.at }); rij = []; };
    for await (const v of this.versies(heel, na && this.voor + na)) { if (rij.length && rij[0].key !== v.key) klaar(); rij.push(v); }
    klaar();
    return out;
  }
  async list(prefix: string, na?: string) {
    if (!this.over) return this.lijst(prefix, na);
    try { return await this.lijstToen(prefix, na); }
    catch (e) { if (!(e instanceof GeenVersies)) throw e; }
    return (await this.lijst(prefix, na)).filter((o) => vergeleken(o.key) || !inGat(this.over, o.at));
  }
  /** Een stukje van de lijst: ongeveer `hoeveel` bestanden, vanaf net na `na`, met of er iets overheen ging. Laat de opslag geen oude versies zien, dan is `eerder` 0. */
  async blad(prefix: string, na = "", hoeveel = 1000): Promise<Staat[]> {
    const uit: Staat[] = [], key = (v: Versie) => v.key.slice(this.voor.length); let rij: Versie[] = [], n = 0;
    const klaar = () => {
      const tel = rij.filter((v) => !inGat(this.over, v.at)), v = rij.length ? geldig(rij, this.over, key(rij[0])) : null, laatst = tel[0]; rij = [];
      if (v) uit.push({ key: key(v), size: v.size, at: v.at, ...(v.nu ? {} : { id: v.id }), eerder: tel.filter((x) => !x.weg && x !== v).length });
      else if (laatst?.weg) uit.push({ key: key(laatst), size: 0, at: laatst.at, eerder: tel.length - 1, weg: true });
    };
    try {
      for await (const v of this.versies(this.voor + prefix, na && this.voor + na, hoeveel)) {
        if (rij.length && rij[0].key !== v.key) klaar();
        rij.push(v);
        // Van het laatste bestand zagen we misschien nog niet elke versie: dat telt alleen mee als er niets anders is.
        if (++n >= hoeveel) { if (!uit.length) klaar(); return uit; }
      }
      klaar(); return uit;
    } catch (e) { if (!(e instanceof GeenVersies)) throw e; }
    return (await this.lijst(prefix, na, hoeveel)).filter((o) => vergeleken(o.key) || !inGat(this.over, o.at)).map((o) => ({ key: o.key, size: o.size, at: o.at, eerder: 0 }));
  }
  /** Het begin van een bestand, hooguit `max` bytes. Null: het is er niet. */
  async begin(o: Pick<Staat, "key" | "id">, max: number): Promise<Buffer | null> {
    const r = await this.req("GET", o.key, o.id ? { versionId: o.id } : {}, undefined, undefined, { range: `bytes=0-${max - 1}` }), inhoud = Buffer.from(await r.body.arrayBuffer());
    if (r.statusCode === 404) return null;
    if (r.statusCode >= 300) { const t = inhoud.toString("utf8", 0, 200); throw /InvalidObjectState/.test(t) ? new InArchief(`${this.name}: ${o.key} staat in het archief`) : new Error(`${this.name}: GET ${o.key} → ${r.statusCode} ${t}`); }
    return inhoud;
  }
  /** `hoeveel`: na zoveel is het genoeg; anders alles. */
  private async lijst(prefix: string, na?: string, hoeveel?: number) {
    const out: { key: string; size: number; klasse?: string; at?: number }[] = [];
    let token: string | undefined;
    do {
      const q: Record<string, string> = { "list-type": "2", prefix: this.voor + prefix, ...(hoeveel ? { "max-keys": String(hoeveel) } : {}) };
      if (na) q["start-after"] = this.voor + na;
      if (token) q["continuation-token"] = token;
      const r = await this.req("GET", "", q);
      const xml = await r.body.text();
      if (r.statusCode >= 300) throw new Error(`${this.name}: LIST → ${r.statusCode} ${xml.slice(0, 200)}`);
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const k = /<Key>([\s\S]*?)<\/Key>/.exec(m[1])?.[1] ?? "";
        const size = Number(/<Size>(\d+)<\/Size>/.exec(m[1])?.[1] ?? 0);
        out.push({ key: ontsnap(k).slice(this.voor.length), size,
          klasse: /<StorageClass>([^<]+)<\/StorageClass>/.exec(m[1])?.[1], at: tijdIn(m[1]) });
      }
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined;
    } while (token && !(hoeveel && out.length >= hoeveel));
    return out;
  }
  async delete(key: string) {
    const r = await this.req("DELETE", key);
    await r.body.dump();
    if (r.statusCode >= 300 && r.statusCode !== 404) throw new Error(`${this.name}: DELETE ${key} → ${r.statusCode}`);
  }

  /** Bij de aanbieder zelf overzetten, zonder de inhoud op te halen: een kopie over zichzelf heen in de nieuwe klasse. */
  zetKlasse(key: string, klasse: string) { return this.kopieer(key, key, klasse); }
  async kopieer(van: string, naar: string, klasse?: string, slotTot?: Slot) {
    const v = this.over ? await this.versieVan(van) : null;
    if (this.over && !v) throw new Error(`${this.name}: ${van} was er toen niet`);
    const bron = `/${this.config.bucket}/${encKey(this.voor + van)}${v?.id && !v.nu ? `?versionId=${enc(v.id)}` : ""}`;
    const r = await this.req("PUT", naar, {}, Buffer.alloc(0), undefined, { "x-amz-copy-source": bron, "x-amz-metadata-directive": "COPY", ...(klasse ? { "x-amz-storage-class": klasse } : {}), ...opSlot(slotTot) });
    const text = await r.body.text();
    if (/InvalidObjectState|ObjectNotInActiveTier/.test(text)) throw new InArchief(`${this.name}: ${van} staat in het archief`);
    // S3 kan halverwege een kopie nog een fout geven, met status 200.
    if (r.statusCode >= 300 || /<Error>/.test(text)) throw new Error(`${this.name}: kopie naar ${klasse ?? "gewoon"} → ${r.statusCode} ${/<Code>([^<]+)/.exec(text)?.[1] ?? ""}`);
  }
  async slotVan(key: string) {
    const r = await this.req("HEAD", key); await r.body.dump();
    return r.statusCode < 300 ? Date.parse(String(r.headers["x-amz-object-lock-retain-until-date"] ?? "")) || null : null;
  }
  async zetVast(key: string, tot: number) {
    const body = Buffer.from(`<Retention xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Mode>COMPLIANCE</Mode><RetainUntilDate>${new Date(tot).toISOString()}</RetainUntilDate></Retention>`);
    const r = await this.req("PUT", key, { retention: "" }, body, undefined, { "content-type": "application/xml", "content-md5": crypto.createHash("md5").update(body).digest("base64") }), text = await r.body.text();
    if (r.statusCode < 300) return "vast" as const;
    if (r.statusCode === 403) return "later" as const;
    if ([400, 404, 405, 501].includes(r.statusCode)) return "niet" as const;
    throw new Error(`${this.name}: op slot zetten → ${r.statusCode} ${/<Code>([^<]+)/.exec(text)?.[1] ?? ""}`);
  }
  async vastTot(key: string) {
    const r = await this.req("HEAD", key); await r.body.dump();
    return r.statusCode < 300 && r.headers["x-amz-object-lock-mode"] === "COMPLIANCE" ? Date.parse(String(r.headers["x-amz-object-lock-retain-until-date"] ?? "")) || null : null;
  }
  async slotDagen() {
    const r = await this.req("GET", "", { "object-lock": "" }), xml = await r.body.text();
    if ([404, 405, 501].includes(r.statusCode) || /ObjectLockConfigurationNotFound|NotImplemented|MethodNotAllowed/.test(xml)) return 0; // niet ingesteld, of deze aanbieder kent het niet
    if (r.statusCode >= 300) throw new Error(`${this.name}: slot opvragen → ${r.statusCode}`);
    return Number(/<Days>(\d+)<\/Days>/.exec(xml)?.[1] ?? 0) || Number(/<Years>(\d+)<\/Years>/.exec(xml)?.[1] ?? 0) * 366;
  }
  /** Bewaart deze bucket oude versies? Weten we het niet, dan gaan we daar wel van uit. */
  async versiebeheer() {
    const r = await this.req("GET", "", { versioning: "" });
    const text = await r.body.text();
    return r.statusCode >= 300 || /<Status>/.test(text);
  }
  /** Alle versies onder een volledig pad, ook de oude; per bestand de nieuwste eerst. `na`: alleen wat in de volgorde daarna komt. `per`: zoveel per keer. */
  private async *versies(heel: string, na?: string, per?: number): AsyncGenerator<Versie> {
    const maat: Record<string, string> = per ? { "max-keys": String(per) } : {};
    for (let q: Record<string, string> | null = { versions: "", prefix: heel, ...maat, ...(na ? { "key-marker": na } : {}) }; q;) {
      const r = await this.req("GET", "", q), xml = await r.body.text(), deel = (naam: string) => ontsnap(new RegExp(`<${naam}>([\\s\\S]*?)</${naam}>`).exec(xml)?.[1] ?? "");
      if ([400, 403, 405, 501].includes(r.statusCode)) throw new GeenVersies(`${this.name}: kent geen versies`);
      if (r.statusCode >= 300) throw new Error(`${this.name}: versies opvragen → ${r.statusCode}`);
      yield* versiesIn(xml);
      const sleutel = deel("IsTruncated") === "true" && deel("NextKeyMarker"), versie = deel("NextVersionIdMarker");
      q = sleutel ? { versions: "", prefix: heel, ...maat, "key-marker": sleutel, ...(versie ? { "version-id-marker": versie } : {}) } : null;
    }
  }
  /** Hoeveel ruimte oude en gewiste versies innemen, per klasse. Een aanbieder rekent die gewoon mee. Mag de sleutel het niet zien, dan een fout. */
  async oudeVersies() {
    if (!(await this.versiebeheer())) return [];
    const per = new Map<string | undefined, number>();
    for await (const v of this.versies(this.voor)) if (!v.weg && !v.nu) per.set(v.klasse, (per.get(v.klasse) ?? 0) + v.size);
    return [...per].map(([klasse, size]) => ({ klasse, size }));
  }
  async wisVersies(prefix: string, alleen?: Set<string>): Promise<boolean> {
    if (!/^[^/]+\/./.test(prefix)) throw new Error("Kies een map");
    const voor = this.voor, heel = voor + prefix, per = new Map<string, Versie[]>();
    for await (const v of this.versies(heel)) if (v.key.startsWith(heel) && v.id && (!alleen || alleen.has(v.key.slice(voor.length)))) per.set(v.key, [...(per.get(v.key) ?? []), v]);
    let dicht = false;
    // Zonder het slot te omzeilen. Staat er één op slot, dan de rest ook: ze zijn van dezelfde dag.
    const wis = async (v: Versie) => {
      if (dicht) return;
      const r = await this.req("DELETE", v.key.slice(voor.length), { versionId: v.id }); await r.body.dump();
      if (r.statusCode >= 300 && r.statusCode !== 404) dicht = true;
    };
    const rij = [...per.values()];
    // Het merkteken "gewist" gaat als laatste, anders is het bestand ineens terug.
    await Promise.all(Array.from({ length: 8 }, async () => { for (let l; !dicht && (l = rij.pop());) for (const v of [...l.filter((x) => !x.weg), ...l.filter((x) => x.weg)]) await wis(v); }));
    return !dicht;
  }
  /** Laat deze opslag met deze sleutel zien wat er eerder stond? */
  async zietVersies(): Promise<boolean> {
    try { for await (const _ of this.versies(this.voor, undefined, 1)) break; return true; } catch (e) { if (e instanceof GeenVersies) return false; throw e; }
  }
  /**
   * Alleen voor de hackoefening (hackoefening.ts), en alleen in haar eigen tijdelijke map: probeert elke versie voorgoed te wissen, eerst langs het slot en dan
   * gewoon. Geeft hoeveel er echt weg ging; bij een back-up waar een server niets kan wissen is dat nul.
   */
  async wisMetGeweld(): Promise<number> {
    if (!/(^|\/)oefening\/[0-9a-f]{10}\/$/.test(this.voor)) throw new Error("Dit mag alleen in een tijdelijke map");
    const alles: Versie[] = []; let weg = 0;
    for await (const v of this.versies(this.voor)) if (v.key.startsWith(this.voor) && v.id && !v.weg) alles.push(v);
    for (const v of alles) for (const kop of [{ "x-amz-bypass-governance-retention": "true" }, {}] as Record<string, string>[]) {
      const r = await this.req("DELETE", v.key.slice(this.voor.length), { versionId: v.id }, undefined, undefined, kop); await r.body.dump();
      if (r.statusCode < 300) { weg++; break; }
      if (r.statusCode >= 500) throw new Error(`${this.name}: wissen → ${r.statusCode}`); // een storing bewijst niets
    }
    return weg;
  }
  async uitArchief(key: string, dagen: number) {
    const body = Buffer.from(`<RestoreRequest xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Days>${dagen}</Days><GlacierJobParameters><Tier>Standard</Tier></GlacierJobParameters></RestoreRequest>`);
    const r = await this.req("POST", key, { restore: "" }, body, undefined, { "content-type": "application/xml", "content-md5": crypto.createHash("md5").update(body).digest("base64") });
    const text = await r.body.text();
    if (r.statusCode >= 300 && !/RestoreAlreadyInProgress/.test(text)) throw new Error(`${this.name}: uit het archief halen → ${r.statusCode}`);
  }

  // ───────── Bucket-beheer (voor de installatie-assistent) ─────────

  /** Alle buckets van deze sleutel (S3 ListBuckets), om bij herstellen de juiste te vinden. */
  async listBuckets(): Promise<string[]> {
    const svc = new S3Store({ ...this.config, bucket: "", pathStyle: true, prefix: undefined });
    const r = await svc.req("GET", "");
    const xml = await r.body.text();
    if (r.statusCode >= 300) throw new Error(r.statusCode === 403 ? "De sleutel geeft geen toegang" : `Buckets opvragen mislukt: ${r.statusCode}`);
    return [...xml.matchAll(/<Bucket>[\s\S]*?<Name>([^<]+)<\/Name>/g)].map((m) => m[1]);
  }

  /**
   * Alleen lezen, voor "Sleutels controleren": status, S3-foutcode en aantal van ListBuckets ("buckets"),
   * HeadBucket ("bucket") of ListObjectsV2 met één sleutel ("objects").
   */
  async probe(kind: "buckets" | "bucket" | "objects"): Promise<{ status: number; code: string; count: number }> {
    const s = kind === "buckets" ? new S3Store({ ...this.config, bucket: "", pathStyle: true, prefix: undefined }) : this;
    const r = await s.req(kind === "bucket" ? "HEAD" : "GET", "", kind === "objects" ? { "list-type": "2", "max-keys": "1" } : {});
    const text = await r.body.text();
    return { status: r.statusCode, code: /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? "", count: (text.match(kind === "buckets" ? /<Bucket>/g : /<Contents>/g) ?? []).length };
  }

  async bucketExists(): Promise<boolean> {
    const r = await this.req("HEAD", "");
    await r.body.dump();
    if (r.statusCode === 404) return false;
    if (r.statusCode === 403) throw new Error("Geen toegang tot deze bucket (bestaat hij al bij iemand anders, of klopt de sleutel niet?)");
    if (r.statusCode >= 300) throw new Error(`Bucket controleren mislukt: ${r.statusCode}`);
    return true;
  }

  async createBucket(objectLock: boolean) {
    const region = this.config.region ?? "us-east-1";
    const body = region === "us-east-1" ? Buffer.alloc(0) : Buffer.from(`<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${region}</LocationConstraint></CreateBucketConfiguration>`);
    const slot: Record<string, string> = objectLock ? { "x-amz-bucket-object-lock-enabled": "true" } : {};
    let r = await this.req("PUT", "", {}, body, undefined, slot), text = await r.body.text();
    // Niet elke aanbieder kent zijn eigen regio als plek voor een bucket. Zonder die regel kiest hij hem zelf.
    if (r.statusCode === 400 && body.length && /LocationConstraint/.test(text)) { r = await this.req("PUT", "", {}, Buffer.alloc(0), undefined, slot); text = await r.body.text(); }
    if (r.statusCode >= 300 && !/BucketAlreadyOwnedByYou/.test(text)) throw new Error(`Bucket aanmaken mislukt: ${r.statusCode} ${text.slice(0, 200)}`);
  }

  /**
   * Bucket helemaal weghalen (bij opnieuw beginnen vóór de start): alle versies wissen, ook die onder
   * object-lock in GOVERNANCE-modus, en dan de bucket zelf. Geeft een uitleg terug als het niet kan.
   */
  async destroyBucket(): Promise<string | null> {
    for (let round = 0; round < 50; round++) {
      const r = await this.req("GET", "", { versions: "" });
      const xml = await r.body.text();
      if (r.statusCode === 404) return null;
      if (r.statusCode >= 300) return `Inhoud opvragen mislukt (${r.statusCode})`;
      const items = versiesIn(xml);
      if (!items.length) break;
      for (const it of items) {
        // req() zet het voorvoegsel er zelf voor; de lijst geeft volledige sleutels.
        const k = it.key.startsWith(this.voor) ? it.key.slice(this.voor.length) : it.key;
        const d = await this.req("DELETE", k, it.id && it.id !== "null" ? { versionId: it.id } : {}, undefined, undefined, { "x-amz-bypass-governance-retention": "true" });
        const t = await d.body.text();
        if (d.statusCode >= 300 && d.statusCode !== 404) return `Bestand ${it.key} kan (nog) niet weg: ${/<Code>([^<]+)/.exec(t)?.[1] ?? d.statusCode}`;
      }
    }
    const r = await this.req("DELETE", "");
    const t = await r.body.text();
    if (r.statusCode >= 300 && r.statusCode !== 404) return `Bucket verwijderen mislukt: ${/<Code>([^<]+)/.exec(t)?.[1] ?? r.statusCode}`;
    return null;
  }

  /** Bucket-instelling (versioning, object-lock, lifecycle). Geeft false als de aanbieder het niet ondersteunt. */
  async putBucketConfig(sub: "versioning" | "object-lock" | "lifecycle", xml: string): Promise<boolean> {
    const body = Buffer.from(xml);
    const md5 = crypto.createHash("md5").update(body).digest("base64");
    const r = await this.req("PUT", "", { [sub]: "" }, body, undefined, { "content-md5": md5, "content-type": "application/xml" });
    await r.body.dump();
    return r.statusCode < 300;
  }

  /** Presigned GET (query-variant van SigV4). */
  presignPut(key: string, seconds: number, now = new Date()) { return this.presign("PUT", key, seconds, now); }
  presignGet(key: string, seconds: number, now = new Date()) { return this.presign("GET", key, seconds, now); }
  private presign(method: "GET" | "PUT", key: string, seconds: number, now: Date) {
    const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const { k, scope } = this.signingKey(amzDate.slice(0, 8));
    const q = {
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.config.accessKey}/${scope}`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(seconds),
      "X-Amz-SignedHeaders": "host",
    };
    const u = this.url(key, q);
    const canon = [method, u.path, u.qs, `host:${u.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
    const sts = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canon)].join("\n");
    return `${u.href}&X-Amz-Signature=${crypto.createHmac("sha256", k).update(sts).digest("hex")}`;
  }
}

export function makeStore(c: StoreConfig): ObjectStore {
  return c.type === "fs" ? new FsStore(c) : new S3Store(c);
}

/** Download via (presigned) URL of file://-pad. */
export async function fetchUrl(url: string): Promise<Buffer | null> {
  if (url.startsWith("file://")) {
    const f = url.slice(7);
    return fs.existsSync(f) ? fs.readFileSync(f) : null;
  }
  const r = await request(url);
  if (r.statusCode === 404 || r.statusCode === 403) { await r.body.dump(); return null; }
  if (r.statusCode >= 300) throw new Error(`Download mislukt: ${r.statusCode}`);
  return Buffer.from(await r.body.arrayBuffer());
}
