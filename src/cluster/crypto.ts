import crypto from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";
import zlib from "node:zlib";

/** Leidt een subsleutel af van de hoofdsleutel (HKDF-SHA256). */
export function deriveKey(master: Buffer, purpose: string, len = 32): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", master, Buffer.from("eigen-cloud"), purpose, len));
}

export function parseKey(hex: string): Buffer {
  const k = Buffer.from(hex.trim(), "hex");
  if (k.length !== 32) throw new Error("Sleutel moet 32 bytes (64 hex-tekens) zijn");
  return k;
}

export function randomKeyHex() {
  return crypto.randomBytes(32).toString("hex");
}

// ───────── Kleine berichten (AES-256-GCM) ─────────
// Formaat: [0x01][nonce 12][ciphertext][tag 16]

export function seal(key: Buffer, data: Buffer | string, aad?: string): Buffer {
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce);
  if (aad) c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(typeof data === "string" ? Buffer.from(data) : data), c.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, ct, c.getAuthTag()]);
}

/** Sleutels van eerder: wat met een ervan op slot ging, gaat met deze sleutel ook nog open (slotsleutel.ts). */
const eerder = new WeakMap<Buffer, Buffer[]>();
export const ookMet = (key: Buffer, vorige: Buffer[]) => { if (vorige.length) eerder.set(key, vorige); };

export function open(key: Buffer, buf: Buffer, aad?: string): Buffer {
  const vorige = eerder.get(key);
  if (!vorige) return openMet(key, buf, aad);
  try { return openMet(key, buf, aad); } catch (e) {
    for (const v of vorige) try { return openMet(v, buf, aad); } catch { /* de volgende */ }
    throw e;
  }
}
function openMet(key: Buffer, buf: Buffer, aad?: string): Buffer {
  if (buf.length < 29 || buf[0] !== 1) throw new Error("Ongeldig versleuteld bericht");
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(1, 13));
  if (aad) d.setAAD(Buffer.from(aad));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(13, buf.length - 16)), d.final()]);
}

export const sealJson = (key: Buffer, obj: unknown, aad?: string) => seal(key, JSON.stringify(obj), aad);
export const openJson = <T>(key: Buffer, buf: Buffer, aad?: string): T => JSON.parse(open(key, buf, aad).toString("utf8"));

// ───────── Grote bestanden (stream, in blokken) ─────────
// Formaat: "EC1\n" + basis-nonce(8) + blokken van [lengte u32 (hoogste bit = laatste blok)][ciphertext][tag 16].
// Elk blok heeft nonce = basis || teller, zodat blokken niet verwisseld, weggelaten of afgekapt kunnen worden.

// "EC2\n" is hetzelfde, met de inhoud vooraf ingepakt (gzip, klein.ts). Uitpakken gaat vanzelf bij het ontsleutelen.

const MAGIC = Buffer.from("EC1\n"), MAGIC_KLEIN = Buffer.from("EC2\n");
export const CHUNK = 1024 * 1024;
const FINAL = 0x80000000;

function chunkNonce(base: Buffer, i: number) {
  const n = Buffer.alloc(12);
  base.copy(n, 0);
  n.writeUInt32BE(i, 8);
  return n;
}

export function encryptedSize(plainSize: number) {
  const chunks = plainSize === 0 ? 1 : Math.ceil(plainSize / CHUNK);
  return MAGIC.length + 8 + chunks * 20 + plainSize;
}

export class EncryptStream extends Transform {
  private buf: Buffer[] = [];
  private len = 0;
  private i = 0;
  private base = crypto.randomBytes(8);
  /** `klein`: wat erin gaat is al ingepakt. */
  constructor(private key: Buffer, private klein = false) {
    super();
    this.push(Buffer.concat([klein ? MAGIC_KLEIN : MAGIC, this.base]));
  }
  private emit1(plain: Buffer, final: boolean) {
    const c = crypto.createCipheriv("aes-256-gcm", this.key, chunkNonce(this.base, this.i++));
    c.setAAD(Buffer.from([(final ? 1 : 0) + (this.klein ? 2 : 0)]));
    const ct = Buffer.concat([c.update(plain), c.final()]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE((plain.length | (final ? FINAL : 0)) >>> 0);
    this.push(Buffer.concat([head, ct, c.getAuthTag()]));
  }
  _transform(chunk: Buffer, _e: BufferEncoding, cb: TransformCallback) {
    this.buf.push(chunk);
    this.len += chunk.length;
    // Houd altijd iets achter zodat het laatste blok als "laatste" gemarkeerd kan worden.
    while (this.len > CHUNK) {
      const all = Buffer.concat(this.buf);
      this.emit1(all.subarray(0, CHUNK), false);
      const rest = all.subarray(CHUNK);
      this.buf = [rest];
      this.len = rest.length;
    }
    cb();
  }
  _flush(cb: TransformCallback) {
    this.emit1(Buffer.concat(this.buf), true);
    cb();
  }
}

export class DecryptStream extends Transform {
  private buf: Buffer = Buffer.alloc(0);
  private base: Buffer | null = null;
  private i = 0;
  private done = false;
  /** Alleen bij ingepakte inhoud. */
  private pak: zlib.Gunzip | null = null;
  constructor(private key: Buffer) {
    super();
  }
  _transform(chunk: Buffer, _e: BufferEncoding, cb: TransformCallback) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const uit: Buffer[] = [];
    try { this.drain(uit); } catch (e) { return cb(e as Error); }
    if (!uit.length) return cb();
    if (!this.pak) { for (const b of uit) this.push(b); return cb(); }
    // Pas verder als dit stuk is uitgepakt: zo loopt het geheugen niet vol.
    this.pak.write(uit.length === 1 ? uit[0] : Buffer.concat(uit), (e) => cb(e ?? null));
  }
  private drain(uit: Buffer[]) {
    if (!this.base) {
      if (this.buf.length < 12) return;
      if (this.buf.subarray(0, 4).equals(MAGIC_KLEIN)) {
        this.pak = zlib.createGunzip();
        this.pak.on("data", (b: Buffer) => this.push(b)).on("error", (e) => this.destroy(e));
      } else if (!this.buf.subarray(0, 4).equals(MAGIC)) throw new Error("Geen versleuteld Eigen Cloud-bestand");
      this.base = Buffer.from(this.buf.subarray(4, 12));
      this.buf = this.buf.subarray(12);
    }
    while (this.buf.length >= 4) {
      if (this.done) throw new Error("Extra data na laatste blok");
      const head = this.buf.readUInt32BE(0);
      const final = (head & FINAL) !== 0;
      const len = head & ~FINAL;
      if (len > CHUNK) throw new Error("Ongeldige bloklengte");
      if (this.buf.length < 4 + len + 16) return;
      const d = crypto.createDecipheriv("aes-256-gcm", this.key, chunkNonce(this.base, this.i++));
      d.setAAD(Buffer.from([(final ? 1 : 0) + (this.pak ? 2 : 0)]));
      d.setAuthTag(this.buf.subarray(4 + len, 4 + len + 16));
      uit.push(Buffer.concat([d.update(this.buf.subarray(4, 4 + len)), d.final()]));
      this.buf = this.buf.subarray(4 + len + 16);
      if (final) this.done = true;
    }
  }
  _flush(cb: TransformCallback) {
    if (!this.done || this.buf.length) return cb(new Error("Versleuteld bestand is afgekapt of beschadigd"));
    if (!this.pak) return cb();
    this.pak.once("end", () => cb()).end();
  }
}

/** Zoveel van het begin is genoeg voor `beginKlopt`. */
export const BEGIN = MAGIC.length + 8 + 4 + CHUNK + 16;
/** Is dit het begin van een bestand dat met deze sleutel op slot ging, en is het niet beschadigd? Het eerste blok zegt dat al, dus de rest hoef je er niet voor op te halen. */
export function beginKlopt(key: Buffer, buf: Buffer): boolean {
  const klein = buf.subarray(0, 4).equals(MAGIC_KLEIN), len = buf.length > 16 ? buf.readUInt32BE(12) & ~FINAL : -1;
  if ((!klein && !buf.subarray(0, 4).equals(MAGIC)) || len < 0 || len > CHUNK || buf.length < 32 + len) return false;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key, chunkNonce(Buffer.from(buf.subarray(4, 12)), 0));
    d.setAAD(Buffer.from([((buf.readUInt32BE(12) & FINAL) !== 0 ? 1 : 0) + (klein ? 2 : 0)])); d.setAuthTag(buf.subarray(16 + len, 32 + len));
    d.update(buf.subarray(16, 16 + len)); d.final(); return true;
  } catch { return false; }
}

export function encryptBuffer(key: Buffer, plain: Buffer): Promise<Buffer> {
  return collect(plain, new EncryptStream(key));
}
export function decryptBuffer(key: Buffer, enc: Buffer): Promise<Buffer> {
  return collect(enc, new DecryptStream(key));
}
function collect(input: Buffer, t: Transform): Promise<Buffer> {
  return new Promise((res, rej) => {
    const out: Buffer[] = [];
    t.on("data", (c: Buffer) => out.push(c));
    t.on("end", () => res(Buffer.concat(out)));
    t.on("error", rej);
    t.end(input);
  });
}
