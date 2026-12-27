/**
 * Een zipbestand met een wachtwoord erop, gemaakt terwijl het verstuurd wordt: er komt niets extra's op de schijf. De vorm is die van WinZip (AE-2,
 * AES-256, winzip.com/en/support/aes-encryption); 7-Zip, WinZip, WinRAR en Keka openen hem. Er zit precies één bestand in, zoals een ander
 * zipbestand: zo zijn ook de namen en aantallen daarbinnen niet te lezen.
 *
 * De vorm schrijft 1000 rondes PBKDF2 voor. Dat is weinig, dus het wachtwoord zelf moet sterk zijn: MIN_WACHTWOORD, en de app stelt er een voor.
 * Elke keer een nieuw zout: hetzelfde wachtwoord geeft nooit twee keer dezelfde sleutel.
 */
import crypto from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";

export const MIN_WACHTWOORD = 14;
/** Gewone tekens: over letters met een accent zijn de programma's het niet eens. */
export const WACHTWOORD = `^[\\x21-\\x7e][\\x20-\\x7e]{${MIN_WACHTWOORD - 2},198}[\\x21-\\x7e]$`;

const BLOK = 16, KOPPEN = 1 << 0 | 1 << 3, METHODE = 99, VERSIE = 51, VOL = 0xffffffff;
const AES = Buffer.from([0x01, 0x99, 7, 0, 2, 0, 0x41, 0x45, 3, 0, 0]); // AE-2, AES-256, binnenin niet ingepakt

/** AES-256 in tellerstand zoals WinZip hem telt: van laag naar hoog, vanaf 1. De teller van Node loopt andersom. */
class Teller {
  private ecb: crypto.Cipheriv;
  private n = 1n;
  private rest = Buffer.alloc(0);
  constructor(sleutel: Buffer) { this.ecb = crypto.createCipheriv("aes-256-ecb", sleutel, null).setAutoPadding(false); }
  door(stuk: Buffer) {
    const nieuw = Math.max(0, Math.ceil((stuk.length - this.rest.length) / BLOK)), tellers = Buffer.alloc(nieuw * BLOK);
    for (let i = 0; i < nieuw; i++) tellers.writeBigUInt64LE(this.n++, i * BLOK);
    const stroom = Buffer.concat([this.rest, this.ecb.update(tellers)]), uit = Buffer.allocUnsafe(stuk.length);
    for (let i = 0; i < stuk.length; i++) uit[i] = stuk[i] ^ stroom[i];
    this.rest = stroom.subarray(stuk.length);
    return uit;
  }
}

export class SlotZip extends Transform {
  private teller: Teller;
  private hmac: crypto.Hmac;
  private vooraf: Buffer;
  private begonnen = false;
  private bytes = 0;
  private kop: Buffer;
  constructor(private naam: string, wachtwoord: string, nu = new Date()) {
    super();
    const zout = crypto.randomBytes(16), k = crypto.pbkdf2Sync(Buffer.from(wachtwoord, "utf8"), zout, 1000, 66, "sha1");
    this.teller = new Teller(k.subarray(0, 32)); this.hmac = crypto.createHmac("sha1", k.subarray(32, 64)); this.vooraf = Buffer.concat([zout, k.subarray(64)]);
    // Versie, vlaggen (versleuteld, maten staan erachter), methode, tijd, datum, controlegetal (bij AE-2 altijd 0).
    this.kop = Buffer.alloc(14); this.kop.writeUInt16LE(VERSIE, 0); this.kop.writeUInt16LE(KOPPEN, 2); this.kop.writeUInt16LE(METHODE, 4);
    this.kop.writeUInt16LE(nu.getHours() << 11 | nu.getMinutes() << 5 | nu.getSeconds() >> 1, 6);
    this.kop.writeUInt16LE(nu.getFullYear() - 1980 << 9 | nu.getMonth() + 1 << 5 | nu.getDate(), 8);
  }
  /** De maten als 64-bits getallen: het kan groter worden dan 4 GB, en vooraf weten we dat niet. */
  private maten(uit: number, inpak: number) {
    const b = Buffer.alloc(20); b.writeUInt16LE(1, 0); b.writeUInt16LE(16, 2); b.writeBigUInt64LE(BigInt(uit), 4); b.writeBigUInt64LE(BigInt(inpak), 12); return b;
  }
  /** Maten (die staan in het extra deel), lengte van de naam en van het extra deel. */
  private lengtes(extra: number) { const b = Buffer.alloc(12); b.writeUInt32LE(VOL, 0); b.writeUInt32LE(VOL, 4); b.writeUInt16LE(Buffer.byteLength(this.naam), 8); b.writeUInt16LE(extra, 10); return b; }
  private begin() {
    this.begonnen = true;
    const extra = Buffer.concat([this.maten(0, 0), AES]);
    this.push(Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), this.kop, this.lengtes(extra.length), Buffer.from(this.naam), extra, this.vooraf]));
  }
  override _transform(stuk: Buffer, _enc: BufferEncoding, klaar: TransformCallback) {
    if (!this.begonnen) this.begin();
    const dicht = this.teller.door(stuk); this.hmac.update(dicht); this.bytes += stuk.length; klaar(null, dicht);
  }
  override _flush(klaar: TransformCallback) {
    if (!this.begonnen) this.begin();
    const binnen = this.bytes, inpak = binnen + this.vooraf.length + 10, naam = Buffer.from(this.naam);
    const achter = Buffer.alloc(24); achter.write("PK\x07\x08", 0, "latin1"); achter.writeBigUInt64LE(BigInt(inpak), 8); achter.writeBigUInt64LE(BigInt(binnen), 16);
    const extra = Buffer.concat([this.maten(binnen, inpak), AES]), los = Buffer.alloc(14); // opmerking, schijf, kenmerken en plek: allemaal 0
    const lijst = Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), Buffer.from([VERSIE, 0]), this.kop, this.lengtes(extra.length), los, naam, extra]);
    const plek = 30 + naam.length + 31 + inpak + achter.length; // zo lang is alles hiervoor
    const eind64 = Buffer.alloc(56); eind64.write("PK\x06\x06", 0, "latin1"); eind64.writeBigUInt64LE(44n, 4); eind64.writeUInt16LE(VERSIE, 12); eind64.writeUInt16LE(VERSIE, 14);
    eind64.writeBigUInt64LE(1n, 24); eind64.writeBigUInt64LE(1n, 32); eind64.writeBigUInt64LE(BigInt(lijst.length), 40); eind64.writeBigUInt64LE(BigInt(plek), 48);
    const wijzer = Buffer.alloc(20); wijzer.write("PK\x06\x07", 0, "latin1"); wijzer.writeBigUInt64LE(BigInt(plek + lijst.length), 8); wijzer.writeUInt32LE(1, 16);
    const eind = Buffer.alloc(22); eind.write("PK\x05\x06", 0, "latin1"); eind.writeUInt16LE(1, 8); eind.writeUInt16LE(1, 10); eind.writeUInt32LE(lijst.length, 12); eind.writeUInt32LE(VOL, 16);
    klaar(null, Buffer.concat([this.hmac.digest().subarray(0, 10), achter, lijst, eind64, wijzer, eind]));
  }
}
