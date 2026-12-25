/**
 * De techniek achter inloggen bij een ander (OpenID Connect): opzoeken waar een aanbieder zijn deuren heeft, een code inwisselen en
 * het bewijs (id_token) controleren. Zonder externe bibliotheek; alles gaat via `haalOp`, dus nooit naar het eigen netwerk.
 */
import crypto from "node:crypto";
import { haalOp, veiligAdres } from "../veiligophalen.js";

export interface Deuren { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; token_endpoint_auth_methods_supported?: string[] }
type Jwk = JsonWebKey & { kid?: string; use?: string; alg?: string };
export type Bewijs = { iss: string; sub: string; aud: string | string[]; exp: number; iat?: number; nonce?: string; azp?: string } & Record<string, unknown>;
const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
const UUR = 3600e3, MARGE = 120; // seconden verschil tussen klokken
const deuren = new Map<string, { d: Deuren; tot: number }>(), sleutels = new Map<string, { k: Jwk[]; at: number }>();
export const vergeet = () => { deuren.clear(); sleutels.clear(); };

const json = async <T>(adres: string): Promise<T> => {
  const r = await haalOp(adres, { accept: "application/json", max: 512 * 1024, tijd: 10_000, doorverwijzen: 0 });
  if (r.status !== 200) throw fout("De aanbieder van je bedrijfsaccount geeft geen antwoord. Controleer het adres.");
  try { return JSON.parse(r.tekst) as T; } catch { throw fout("Op dit adres kun je niet inloggen. Controleer het adres."); }
};

/** `verwacht`: het adres dat al bekend is; zonder is dit de eerste keer en geeft de aanbieder zelf zijn vaste naam (bij Microsoft een nummer). */
export async function zoekDeuren(adres: string, verwacht?: string, nu = Date.now()): Promise<Deuren> {
  const had = deuren.get(adres);
  if (had && had.tot > nu && (!verwacht || had.d.issuer === verwacht)) return had.d;
  let kaal = adres; while (kaal.endsWith("/")) kaal = kaal.slice(0, -1);
  const d = await json<Deuren>(`${kaal}/.well-known/openid-configuration`);
  if (typeof d?.issuer !== "string" || /[{}]/.test(d.issuer) || (verwacht && d.issuer !== verwacht)) throw fout("Dit adres hoort niet bij één bedrijf of klopt niet meer. Controleer het bij je aanbieder.");
  for (const k of ["authorization_endpoint", "token_endpoint", "jwks_uri"] as const) { if (typeof d[k] !== "string") throw fout("Op dit adres kun je niet inloggen. Controleer het adres."); d[k] = veiligAdres(d[k]).href; }
  deuren.set(adres, { d, tot: nu + UUR });
  return d;
}

export async function wisselIn(d: Deuren, o: { client: string; geheim: string; code: string; terug: string; bewijs: string }): Promise<string> {
  const kan = d.token_endpoint_auth_methods_supported, basic = kan ? !kan.includes("client_secret_post") : false;
  const f = new URLSearchParams({ grant_type: "authorization_code", code: o.code, redirect_uri: o.terug, code_verifier: o.bewijs, ...(basic ? {} : { client_id: o.client, client_secret: o.geheim }) });
  const r = await haalOp(d.token_endpoint, { accept: "application/json", max: 512 * 1024, tijd: 15_000, doorverwijzen: 0, formulier: f.toString(),
    ...(basic ? { inlog: `${encodeURIComponent(o.client)}:${encodeURIComponent(o.geheim)}` } : {}) });
  let t: { id_token?: unknown; error?: unknown } = {}; try { t = JSON.parse(r.tekst); } catch { /* hieronder */ }
  if (r.status !== 200 || typeof t.id_token !== "string") throw fout(t.error === "invalid_client" ? "Het geheim van je bedrijfsaccount klopt niet of is verlopen. De eigenaar van de cloud kan een nieuw geheim invullen." : "Inloggen met je bedrijfsaccount lukte niet. Probeer het opnieuw.");
  return t.id_token;
}

const HASH: Record<string, string> = { RS256: "sha256", RS384: "sha384", RS512: "sha512", ES256: "sha256", ES384: "sha384" };
function klopt(alg: string, jwk: Jwk, data: Buffer, sig: Buffer): boolean {
  const soort = alg.startsWith("RS") ? "RSA" : alg.startsWith("ES") ? "EC" : alg === "EdDSA" ? "OKP" : "";
  if (!soort || jwk.kty !== soort || (alg !== "EdDSA" && !HASH[alg])) return false;
  const key = crypto.createPublicKey({ key: jwk as crypto.webcrypto.JsonWebKey, format: "jwk" });
  if (soort === "RSA" && (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return false;
  return crypto.verify(alg === "EdDSA" ? null : HASH[alg], data, soort === "EC" ? { key, dsaEncoding: "ieee-p1363" } : key, sig);
}

/** Alleen een bewijs van deze aanbieder, voor deze cloud, voor deze poging en van nu. */
export async function lees(d: Deuren, token: string, o: { client: string; nonce: string }, nu = Date.now()): Promise<Bewijs> {
  const mis = () => fout("Het antwoord van je bedrijfsaccount klopt niet. Probeer het opnieuw.", 401), delen = token.split(".");
  let kop: { alg?: string; kid?: string }, b: Bewijs;
  try { if (delen.length !== 3 || token.length > 32_768) throw 0; kop = JSON.parse(Buffer.from(delen[0], "base64url").toString()); b = JSON.parse(Buffer.from(delen[1], "base64url").toString()); } catch { throw mis(); }
  const haal = async (vers: boolean) => {
    const had = sleutels.get(d.jwks_uri);
    // Een onbekende sleutel is een reden om opnieuw te kijken, maar niet vaker dan eens per minuut.
    if (had && nu - had.at < (vers ? 60_000 : UUR)) return had.k;
    const { keys } = await json<{ keys?: Jwk[] }>(d.jwks_uri), k = Array.isArray(keys) ? keys.filter((x) => !x.use || x.use === "sig") : [];
    sleutels.set(d.jwks_uri, { k, at: nu }); return k;
  };
  const past = (k: Jwk[]) => k.filter((x) => !kop.kid || x.kid === kop.kid);
  let k = past(await haal(false)); if (!k.length) k = past(await haal(true));
  const data = Buffer.from(`${delen[0]}.${delen[1]}`), sig = Buffer.from(delen[2], "base64url");
  if (!k.some((x) => { try { return klopt(String(kop.alg), x, data, sig); } catch { return false; } })) throw mis();
  const s = nu / 1000, voor = Array.isArray(b.aud) ? b.aud : [b.aud];
  if (b.iss !== d.issuer || !voor.includes(o.client) || (voor.length > 1 && b.azp !== o.client) || (b.azp !== undefined && b.azp !== o.client)) throw mis();
  if (typeof b.exp !== "number" || b.exp + MARGE < s || (typeof b.iat === "number" && b.iat - MARGE > s) || b.nonce !== o.nonce || typeof b.sub !== "string" || !b.sub || b.sub.length > 255) throw mis();
  return b;
}
