/** Het deel van node:crypto dat de console gebruikt, uitgerekend door de app. Wat hier niet staat, geeft een fout in plaats van iets onveiligs. */
import { Buffer } from "buffer";
import { b64, reken } from "./brug.js";

type Bytes = Uint8Array | string;
const bytes = (d: Bytes) => (typeof d === "string" ? Buffer.from(d, "utf8") : Buffer.from(d));
const SOORTEN = ["sha256", "md5", "sha1"];
const soort = (s: string) => { if (!SOORTEN.includes(s)) throw new Error(`${s} kan niet op de telefoon`); return s; };
const uit = (b: Buffer, vorm?: string) => (vorm ? b.toString(vorm as BufferEncoding) : b);

class Som {
  private delen: Buffer[] = [];
  constructor(private wat: string, private args: Record<string, unknown>) {}
  update(d: Bytes) { this.delen.push(bytes(d)); return this; }
  digest(vorm?: string) { return uit(reken(this.wat, { ...this.args, data: b64(Buffer.concat(this.delen)) }), vorm); }
}

class Gcm {
  private delen: Buffer[] = [];
  private aad = Buffer.alloc(0);
  private tag?: Buffer;
  constructor(private dicht: boolean, private key: Uint8Array, private nonce: Uint8Array) {}
  setAAD(a: Uint8Array) { this.aad = Buffer.from(a); return this; }
  setAuthTag(t: Uint8Array) { this.tag = Buffer.from(t); return this; }
  getAuthTag() { if (!this.tag) throw new Error("Nog niet klaar"); return this.tag; }
  update(d: Bytes) { this.delen.push(bytes(d)); return Buffer.alloc(0); }
  /** Alles in één keer: zo komt er nooit iets naar buiten waarvan de controle nog niet klopt. */
  final() {
    const args = { key: b64(this.key), nonce: b64(this.nonce), aad: b64(this.aad) };
    if (!this.dicht) { if (!this.tag) throw new Error("Zonder controlegetal"); return reken("open", { ...args, data: b64(Buffer.concat([...this.delen, this.tag])) }); }
    const r = reken("seal", { ...args, data: b64(Buffer.concat(this.delen)) });
    this.tag = r.subarray(r.length - 16);
    return r.subarray(0, r.length - 16);
  }
}
const alleenGcm = (a: string) => { if (a !== "aes-256-gcm") throw new Error(`${a} kan niet op de telefoon`); };
const nee = (wat: string) => () => { throw new Error(`${wat} kan niet op de telefoon`); };

export const createHash = (s: string) => new Som("hash", { soort: soort(s) });
export const createHmac = (s: string, key: Bytes) => { if (s !== "sha256") throw new Error(`hmac ${s} kan niet op de telefoon`); return new Som("hmac", { key: b64(bytes(key)) }); };
export const hkdfSync = (s: string, key: Uint8Array, zout: Uint8Array, doel: Bytes, len: number) => { soort(s); return reken("hkdf", { key: b64(key), zout: b64(zout), doel: b64(bytes(doel)), len }); };
export const randomBytes = (n: number) => { const b = Buffer.alloc(n); globalThis.crypto.getRandomValues(b); return b; };
export const randomInt = (van: number, tot: number) => { const n = tot - van, max = Math.floor(2 ** 32 / n) * n; let x: number; do x = randomBytes(4).readUInt32BE(0); while (x >= max); return van + (x % n); };
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => { if (a.length !== b.length) throw new RangeError("Ongelijke lengte"); let v = 0; for (let i = 0; i < a.length; i++) v |= a[i] ^ b[i]; return v === 0; };
export const createCipheriv = (a: string, key: Uint8Array, nonce: Uint8Array) => { alleenGcm(a); return new Gcm(true, key, nonce); };
export const createDecipheriv = (a: string, key: Uint8Array, nonce: Uint8Array) => { alleenGcm(a); return new Gcm(false, key, nonce); };
/** Alleen voor het sleutelbestand van Google. */
export const sign = (s: string, d: Bytes, pem: string) => { if (s !== "RSA-SHA256") throw new Error(`${s} kan niet op de telefoon`); return reken("rsa", { pem, data: b64(bytes(d)) }); };
/** Nakijken of een uitgave echt is (src/cluster/uitgave.ts): RSA met SHA-256, zoals in RFC 8017, 8.2.2. Alleen openbare getallen, dus dit kan hier. */
type Jwk = { kty: string; n: string; e: string };
export const createPublicKey = (o: { key: Jwk; format: "jwk" }) => { if (o.format !== "jwk" || o.key.kty !== "RSA") throw new Error("Deze sleutel kan niet op de telefoon"); return o.key; };
const getal = (b: Uint8Array) => BigInt(`0x${Buffer.from(b).toString("hex") || "0"}`);
const SHA256_KOP = "3031300d060960864801650304020105000420";
export function verify(s: string, d: Bytes, k: Jwk, teken: Uint8Array) {
  if (s !== "sha256" && s !== "RSA-SHA256") throw new Error(`${s} kan niet op de telefoon`);
  const nb = Buffer.from(k.n, "base64url"), n = getal(nb), lang = nb.length, t = getal(teken);
  if (lang < 256 || teken.length !== lang || t >= n) return false;
  let uitkomst = 1n, macht = t % n;
  for (let e = getal(Buffer.from(k.e, "base64url")); e > 0n; e >>= 1n) { if (e & 1n) uitkomst = (uitkomst * macht) % n; macht = (macht * macht) % n; }
  const einde = SHA256_KOP + (createHash("sha256").update(d).digest("hex") as string);
  return uitkomst.toString(16).padStart(lang * 2, "0") === `0001${"ff".repeat(lang - 3 - einde.length / 2)}00${einde}`;
}
/** Voor het inlogwachtwoord van een nieuwe cloud. */
export const scryptSync = (w: Bytes, zout: Uint8Array, len: number, o: { N: number; r: number; p: number }) => reken("scrypt", { w: b64(bytes(w)), zout: b64(zout), len, n: o.N, r: o.r, p: o.p });
export const generateKeyPairSync = nee("Een sleutelpaar maken");
export default { createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual, createCipheriv, createDecipheriv, sign, createPublicKey, verify, generateKeyPairSync, scryptSync };
