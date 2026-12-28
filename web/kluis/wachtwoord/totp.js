/**
 * Inlogcodes die elke halve minuut veranderen (TOTP, RFC 6238), en wat er in de QR-code van een website of een andere authenticator staat.
 * Alles gebeurt op het apparaat. In de kluis staat een sleutel altijd als `otpauth://totp/?secret=…`, zonder naam: die staat al in de login.
 */
const TEKENS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", MAX_ACCOUNTS = 500, MAX_DELEN = 50;

/** Base32 zoals websites het laten zien: spaties, streepjes en kleine letters mogen. null = geen base32. */
export function vanBase32(s) {
  const uit = []; let buf = 0, n = 0, tekens = 0;
  for (const c of String(s ?? "").toUpperCase()) {
    if (" -=\t\r\n".includes(c)) continue;
    const v = TEKENS.indexOf(c); if (v < 0) return null;
    buf = ((buf << 5) | v) & 0xffff; n += 5; tekens++;
    if (n >= 8) { n -= 8; uit.push((buf >> n) & 255); }
  }
  return tekens ? new Uint8Array(uit) : null;
}
export function naarBase32(bytes) {
  let uit = "", buf = 0, n = 0;
  for (const x of bytes) { buf = ((buf << 8) | x) & 0xffff; n += 8; while (n >= 5) { n -= 5; uit += TEKENS[(buf >> n) & 31]; } }
  return n ? uit + TEKENS[(buf << (5 - n)) & 31] : uit;
}

/** Een sleutel, als adres of als losse tekens: { geheim, cijfers, periode, alg }, of null als er geen code mee te maken is. */
export function leesSleutel(tekst) {
  const t = String(tekst ?? "").trim(); if (!t || t.length > 4000) return null;
  let geheim = t, cijfers = 6, periode = 30, alg = "SHA1";
  if (/^otpauth:/i.test(t)) {
    if (!/^otpauth:\/\/totp\/[^?]*\?/i.test(t)) return null;
    const p = new Map([...new URLSearchParams(t.slice(t.indexOf("?") + 1))].map(([k, v]) => [k.toLowerCase(), v]));
    geheim = p.get("secret");
    if (p.has("digits")) cijfers = Number(p.get("digits"));
    if (p.has("period")) periode = Number(p.get("period"));
    if (p.has("algorithm")) alg = p.get("algorithm").toUpperCase().replace(/HMAC|-/g, "");
  }
  return sleutel(vanBase32(geheim), cijfers, periode, alg);
}
function sleutel(geheim, cijfers, periode, alg) {
  const goed = geheim && geheim.length >= 5 && geheim.length <= 128 && [6, 7, 8].includes(cijfers) && Number.isInteger(periode) && periode >= 10 && periode <= 300 && ["SHA1", "SHA256", "SHA512"].includes(alg);
  return goed ? { geheim, cijfers, periode, alg } : null;
}
/** Zo staat een sleutel in de kluis; "" als er geen code mee te maken is. */
export const bewaarvorm = (s) => (s && sleutel(s.geheim, s.cijfers, s.periode, s.alg) ? `otpauth://totp/?secret=${naarBase32(s.geheim)}&digits=${s.cijfers}&period=${s.periode}&algorithm=${s.alg}` : "");
export const zelfdeSleutel = (a, b) => { const x = bewaarvorm(leesSleutel(a)); return !!x && x === bewaarvorm(leesSleutel(b)); };

const sleutels = new Map(); // geopende sleutels, want elke seconde opnieuw inlezen is zonde
export const vergeetSleutels = () => sleutels.clear();
async function open(tekst) {
  let s = sleutels.get(tekst);
  if (!s) {
    const k = leesSleutel(tekst); if (!k) return null;
    s = { ...k, key: await crypto.subtle.importKey("raw", k.geheim, { name: "HMAC", hash: k.alg.replace("SHA", "SHA-") }, false, ["sign"]) }; delete s.geheim;
    sleutels.set(tekst, s);
  }
  return s;
}
/** De code op tijdstip `ms`: { code, over (seconden), periode }, of null. `verder` = 1 geeft de volgende. */
export async function codeVan(tekst, ms = Date.now(), verder = 0) {
  const s = await open(tekst); if (!s) return null;
  const nu = Math.floor(ms / 1000), b = new DataView(new ArrayBuffer(8)); b.setBigUint64(0, BigInt(Math.floor(nu / s.periode) + verder));
  const h = new DataView(await crypto.subtle.sign("HMAC", s.key, b.buffer)), n = h.getUint32(h.getUint8(h.byteLength - 1) & 15) & 0x7fffffff;
  return { code: String(n % 10 ** s.cijfers).padStart(s.cijfers, "0"), over: s.periode - (nu % s.periode), periode: s.periode };
}
/** In twee helften, om over te typen. */
export const leesbaar = (code) => `${code.slice(0, code.length >> 1)} ${code.slice(code.length >> 1)}`;

/** De sleutel uit de velden van een KeePass-item: KeePassXC (otp), KeePass zelf (TimeOtp-…) en de oude uitbreidingen (TOTP Seed). */
export function uitKeePass(v) {
  if (v.otp && leesSleutel(v.otp)) return bewaarvorm(leesSleutel(v.otp));
  const hex = String(v["TimeOtp-Secret-Hex"] ?? "").replace(/\s/g, "");
  const geheim = v["TimeOtp-Secret-Base32"] ? vanBase32(v["TimeOtp-Secret-Base32"]) : /^([0-9a-f]{2})+$/i.test(hex) ? Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16)) : v["TimeOtp-Secret"] ? new TextEncoder().encode(v["TimeOtp-Secret"]) : null;
  if (geheim) return bewaarvorm({ geheim, cijfers: Number(v["TimeOtp-Length"]) || 6, periode: Number(v["TimeOtp-Period"]) || 30, alg: String(v["TimeOtp-Algorithm"] || "SHA1").toUpperCase().replace(/HMAC|-/g, "") });
  const [periode, cijfers] = String(v["TOTP Settings"] ?? "").split(";").map(Number);
  return v["TOTP Seed"] ? bewaarvorm({ geheim: vanBase32(v["TOTP Seed"]), cijfers: cijfers || 6, periode: periode || 30, alg: "SHA1" }) : "";
}

// ───────── De tekst van een QR-code ─────────

/** Eén regel zonder stuurtekens of tekens die de leesrichting omdraaien. */
export const net = (s) => String(s ?? "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 200);
/** Naam en gebruikersnaam uit "Naam:iemand@voorbeeld.nl" en de uitgever die er soms apart bij staat. */
function account(uitgever, label, s) {
  const totp = bewaarvorm(s); if (!totp) return null;
  let naam = net(uitgever), gebruiker = net(label); const dp = gebruiker.indexOf(":");
  if (dp >= 0) {
    const voor = gebruiker.slice(0, dp).trim(), na = gebruiker.slice(dp + 1).trim();
    naam ||= voor; gebruiker = !na && voor.toLowerCase() !== naam.toLowerCase() ? voor : na;
  }
  if (!naam) [naam, gebruiker] = [gebruiker, ""];
  return { naam, gebruiker, totp };
}
const los = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * Wat er in een QR-code van een authenticator staat: { accounts, kanNiet, deel, delen, reeks }. null = een andere QR-code.
 * kanNiet = codes met een teller (HOTP) of een onbekende soort. Google verdeelt een grote export over meer QR-codes (deel/delen).
 */
export function leesQr(tekst) {
  const t = String(tekst ?? "").trim();
  if (/^otpauth-migration:\/\//i.test(t)) { try { return vanGoogle(t); } catch { return null; } }
  if (/^otpauth:\/\/hotp\//i.test(t)) return { accounts: [], kanNiet: 1, deel: 0, delen: 1, reeks: 0 };
  const m = /^otpauth:\/\/totp\/([^?]*)\?(.*)$/i.exec(t), s = m && leesSleutel(t); if (!s) return null;
  const a = account(new URLSearchParams(m[2]).get("issuer"), los(m[1]), s);
  return a && { accounts: [a], kanNiet: 0, deel: 0, delen: 1, reeks: 0 };
}

/** Protobuf: geeft per veld [nummer, getal of bytes]. */
function* velden(b) {
  let p = 0;
  const getal = () => { let r = 0, f = 1; for (let i = 0; i < 10; i++) { if (p >= b.length) throw new Error("kort"); const x = b[p++]; r += (x & 127) * f; f *= 128; if (x < 128) return r; } throw new Error("getal"); };
  while (p < b.length) {
    const k = getal(), soort = k % 8, veld = Math.floor(k / 8);
    if (soort === 0) { yield [veld, getal()]; continue; }
    const n = soort === 2 ? getal() : soort === 1 ? 8 : soort === 5 ? 4 : -1; if (n < 0 || p + n > b.length) throw new Error("lengte");
    yield [veld, b.subarray(p, p + n)]; p += n;
  }
}
function vanGoogle(t) {
  // Een + hoort hier bij base64 en is geen spatie.
  const data = /[?&]data=([^&]*)/.exec(t)?.[1]; if (!data) return null;
  const b = Uint8Array.from(atob(los(data).replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "")), (c) => c.charCodeAt(0)), tekst = (x) => new TextDecoder().decode(x);
  const uit = { accounts: [], kanNiet: 0, deel: 0, delen: 1, reeks: 0 };
  for (const [veld, w] of velden(b)) {
    if (veld === 3) uit.delen = w || 1; else if (veld === 4) uit.deel = w; else if (veld === 5) uit.reeks = w;
    if (veld !== 1) continue;
    if (uit.accounts.length + uit.kanNiet >= MAX_ACCOUNTS) return null;
    let geheim = null, label = "", uitgever = "", alg = 1, cijfers = 1, soort = 2;
    for (const [v, x] of velden(w)) { if (v === 1) geheim = x.slice(); else if (v === 2) label = tekst(x); else if (v === 3) uitgever = tekst(x); else if (v === 4) alg = x; else if (v === 5) cijfers = x; else if (v === 6) soort = x; }
    const a = [0, 2].includes(soort) && alg <= 3 && cijfers <= 2 ? account(uitgever, label, { geheim, cijfers: cijfers === 2 ? 8 : 6, periode: 30, alg: ["SHA1", "SHA1", "SHA256", "SHA512"][alg] }) : null;
    if (a) uit.accounts.push(a); else uit.kanNiet++;
  }
  if (uit.delen > MAX_DELEN || uit.deel >= uit.delen || !(uit.accounts.length + uit.kanNiet)) return null;
  return uit;
}

/** De QR-codes van een export die over meer codes verdeeld is. Een deel van een andere export begint opnieuw. */
export function reeks() {
  let delen = new Map(), van = "";
  return {
    /** Geeft of dit deel nieuw was. */
    erbij(g) { const nu = `${g.reeks}/${g.delen}`; if (nu !== van) { van = nu; delen = new Map(); } const nieuw = !delen.has(g.deel); delen.set(g.deel, g); return nieuw; },
    get binnen() { return delen.size; }, get totaal() { return Number(van.split("/")[1] ?? 0); }, get klaar() { return delen.size > 0 && delen.size >= this.totaal; },
    get accounts() { return [...delen.values()].flatMap((g) => g.accounts); }, get kanNiet() { return [...delen.values()].reduce((n, g) => n + g.kanNiet, 0); },
  };
}

/** Het adres voor een QR-code waarmee een andere authenticator dit account overneemt; "" als er geen sleutel is. */
export function metNaam(naam, gebruiker, totp) {
  const kaal = bewaarvorm(leesSleutel(totp)); if (!kaal) return "";
  const n = net(naam).replaceAll(":", " "), g = net(gebruiker).replaceAll(":", " "), code = encodeURIComponent;
  return `otpauth://totp/${[n, g].filter(Boolean).map(code).join(":")}${kaal.slice("otpauth://totp/".length)}${n ? `&issuer=${code(n)}` : ""}`;
}
