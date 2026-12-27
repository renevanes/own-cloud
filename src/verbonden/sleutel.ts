/**
 * De sleutel van deze cloud, en de handtekening onder elk verzoek aan een andere cloud (RFC 9421, zoals Open Cloud Mesh het vraagt).
 *
 * De andere cloud legt onze openbare sleutel vast bij het kennismaken. Zo is een verzoek daarna alleen van ons als het met deze sleutel
 * ondertekend is, ook als iemand anders ooit ons adres overneemt.
 */
import crypto from "node:crypto";
import { config } from "../config.js";
import { getSetting, setSetting } from "../db.js";
import { openJson, sealJson } from "../cluster/crypto.js";

const SLEUTEL = "verbonden_sleutel", slot = () => crypto.createHash("sha256").update(`verbonden:${config.sessionSecret}`).digest();
/** Klokken lopen niet precies gelijk. */
export const GELDIG_MS = 5 * 60_000;

interface Bewaard { x: string; dicht: string }
const lees = (): Bewaard | null => { try { return JSON.parse(getSetting(SLEUTEL) ?? "") as Bewaard; } catch { return null; } };
export const openbareSleutel = () => lees()?.x ?? null;
/** Maakt de sleutel als hij er nog niet is. Alleen op de leider aanroepen. */
export function zorgSleutel(): string {
  const er = openbareSleutel(); if (er) return er;
  const { privateKey } = crypto.generateKeyPairSync("ed25519"), jwk = privateKey.export({ format: "jwk" }) as { x: string; d: string };
  setSetting(SLEUTEL, JSON.stringify({ x: jwk.x, dicht: sealJson(slot(), { d: jwk.d }, SLEUTEL).toString("base64") }));
  return jwk.x;
}
export const kidVan = (host: string, x: string) => `${host}#${crypto.createHash("sha256").update(x).digest("base64url").slice(0, 12)}`;

export const digest = (inhoud: Uint8Array | string) => `sha-256=:${crypto.createHash("sha256").update(inhoud).digest("base64")}:`;
const regels = (velden: string[], waarde: (veld: string) => string | null, params: string): string | null => {
  const uit: string[] = [];
  for (const v of velden) { const w = waarde(v); if (w === null) return null; uit.push(`"${v}": ${w}`); }
  return [...uit, `"@signature-params": ${params}`].join("\n");
};

/** De koppen voor een ondertekend verzoek. `host` = het adres waaronder de ander ons kent. */
export function onderteken(host: string, methode: string, url: string, inhoud: string, nu = Date.now()): Record<string, string> {
  const s = lees(); if (!s) throw new Error("Deze cloud heeft nog geen sleutel om mee te delen");
  const { d } = openJson<{ d: string }>(slot(), Buffer.from(s.dicht, "base64"), SLEUTEL), sleutel = crypto.createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", x: s.x, d }, format: "jwk" });
  const velden = ["@method", "@target-uri", "content-digest", "content-length"], som = digest(inhoud), lengte = String(Buffer.byteLength(inhoud));
  const params = `(${velden.map((v) => `"${v}"`).join(" ")});created=${Math.floor(nu / 1000)};keyid="${kidVan(host, s.x)}";alg="ed25519";tag="ocm"`;
  const basis = regels(velden, (v) => ({ "@method": methode, "@target-uri": url, "content-digest": som, "content-length": lengte })[v] ?? null, params)!;
  return { "Content-Digest": som, "Signature-Input": `ocm=${params}`, Signature: `ocm=:${crypto.sign(null, Buffer.from(basis), sleutel).toString("base64")}:` };
}

/** Klopt de handtekening onder een verzoek? `adressen` = de volledige adressen waarop dit verzoek bij ons bedoeld kan zijn. */
export function klopt(v: { methode: string; adressen: string[]; inhoud: Uint8Array; koppen: Record<string, string | string[] | undefined>; sleutel: string }, nu = Date.now()): boolean {
  const kop = (n: string) => { const w = v.koppen[n]; return typeof w === "string" ? w : null; };
  const invoer = kop("signature-input"), hand = kop("signature"); if (!invoer || !hand || invoer.length > 2000 || hand.length > 2000) return false;
  const m = /(?:^|,\s*)([a-z*][a-z0-9_.*-]*)=(\(((?:"[^"\\]*"(?: |(?=\))))*)\)((?:;[a-z]+=(?:"[^"\\]*"|\d+))*;tag="ocm"(?:;[a-z]+=(?:"[^"\\]*"|\d+))*))/.exec(invoer); if (!m) return false;
  const [, naam, params, lijst, rest] = m, velden = [...lijst.matchAll(/"([^"]*)"/g)].map((x) => x[1]);
  const teken = [...hand.matchAll(/(?:^|,\s*)([a-z*][a-z0-9_.*-]*)=:([A-Za-z0-9+/=]+):/g)].find((x) => x[1] === naam)?.[2]; if (!teken) return false;
  // Alles waar het om gaat moet onder de handtekening vallen, anders kan iemand onderweg het verzoek veranderen.
  if (!["@method", "@target-uri", "content-digest"].every((x) => velden.includes(x)) || new Set(velden).size !== velden.length) return false;
  const created = Number(/;created=(\d+)/.exec(rest)?.[1]) * 1000; if (!(Math.abs(nu - created) <= GELDIG_MS)) return false;
  if (kop("content-digest") !== digest(v.inhoud)) return false;
  let sleutel: crypto.KeyObject; try { sleutel = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: v.sleutel }, format: "jwk" }); } catch { return false; }
  return v.adressen.some((adres) => {
    const basis = regels(velden, (x) => (x === "@method" ? v.methode : x === "@target-uri" ? adres : x === "content-length" ? String(v.inhoud.byteLength) : x.startsWith("@") ? null : kop(x)), params);
    return basis !== null && crypto.verify(null, Buffer.from(basis), sleutel, Buffer.from(teken, "base64"));
  });
}
