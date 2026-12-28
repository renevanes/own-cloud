/** Klein gereedschap voor het binnenhalen: bytes, hashes en XML. */
export const utf8 = (s) => new TextEncoder().encode(s);
export const tekstVan = (b) => new TextDecoder().decode(b);
export function plak(...delen) { const uit = new Uint8Array(delen.reduce((n, d) => n + d.length, 0)); let p = 0; for (const d of delen) { uit.set(d, p); p += d.length; } return uit; }
export const gelijk = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export const vanHex = (s) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
/** null = geen base64. */
export function vanB64(s) { try { return Uint8Array.from(atob(String(s).replace(/\s/g, "")), (c) => c.charCodeAt(0)); } catch { return null; } }
const som = (soort) => async (...delen) => new Uint8Array(await crypto.subtle.digest(soort, plak(...delen)));
export const sha256 = som("SHA-256"), sha512 = som("SHA-512");
export async function hmac(sleutel, ...delen) {
  const k = await crypto.subtle.importKey("raw", sleutel.length ? sleutel : new Uint8Array(1), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, plak(...delen)));
}
/** AES-CBC ontsleutelen; null = de sleutel past niet. */
export async function aesOpen(sleutel, iv, data) {
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, await crypto.subtle.importKey("raw", sleutel, "AES-CBC", false, ["decrypt"]), data)); } catch { return null; }
}
export async function pbkdf2(wachtwoord, zout, rondes, hash = "SHA-256") {
  const k = await crypto.subtle.importKey("raw", wachtwoord, "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash, salt: zout, iterations: rondes }, k, 256));
}
/** Uitpakken, en stoppen zodra het groter wordt dan kan kloppen. */
export async function pakUit(b, soort = "gzip", max = 100e6) {
  const lezer = new Blob([b]).stream().pipeThrough(new DecompressionStream(soort)).getReader(), delen = []; let n = 0;
  for (let r; !(r = await lezer.read()).done;) { n += r.value.length; if (n > max) { lezer.cancel().catch(() => {}); throw new Error("Dit bestand is te groot"); } delen.push(r.value); }
  return plak(...delen);
}

/** Argon2 kost veel geheugen en een paar seconden: in een werker blijft het scherm gewoon reageren. */
export async function argon(vraag) {
  const kapot = () => new Error("Dit apparaat heeft te weinig geheugen om dit bestand te openen. Probeer het op een computer.");
  if (typeof Worker === "undefined") return (await import("../../hulp/argon.mjs"))[vraag.soort]({ ...vraag, hashLength: 32, outputType: "binary" });
  const w = new Worker(new URL("./werker.js", import.meta.url), { type: "module" });
  try { return await new Promise((ja, nee) => { w.onmessage = ({ data }) => (data.uit ? ja(data.uit) : nee(kapot())); w.onerror = () => nee(kapot()); w.postMessage(vraag); }); } finally { w.terminate(); }
}

/** Een fout met een reden: "wachtwoord" = vraag het (opnieuw) aan de gebruiker, "sleutelbestand" = er hoort nog een bestand bij. */
export const fout = (tekst, reden = "") => Object.assign(new Error(tekst), { reden });
export const FOUT_WACHTWOORD = () => fout("Dit wachtwoord past niet bij dit bestand", "wachtwoord");

const TEKEN = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const zonder = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (heel, e) => (e[0] === "#" ? String.fromCodePoint(Math.min(0x10ffff, /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)))) : TEKEN[e] ?? heel));
/**
 * XML lezen zonder iets van buiten (geen DTD's). `blad(knoop)` wordt aangeroepen voor elk element zonder kinderen, op volgorde.
 * Een knoop = { naam, attr, kind: [knopen], tekst }.
 */
export function leesXml(xml, blad) {
  const top = { naam: "", attr: {}, kind: [], tekst: "" }, stapel = [top], re = /<(?:!--[\s\S]*?--|!\[CDATA\[([\s\S]*?)\]\]|\?[\s\S]*?\?|(\/)?([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?)>|([^<]+)|(<)/g;
  let aantal = 0;
  for (let m; (m = re.exec(xml));) {
    const nu = stapel.at(-1), [, cdata, einde, naam, attrs, leeg, tekst, stuk] = m;
    if (stuk) throw fout("Dit bestand is beschadigd");
    if (tekst !== undefined) { nu.tekst += zonder(tekst); continue; }
    if (cdata !== undefined) { nu.tekst += cdata; continue; }
    if (!naam) continue;
    if (!einde) {
      if (++aantal > 2_000_000 || stapel.length > 60) throw fout("Dit bestand is te groot");
      const k = { naam, attr: Object.fromEntries([...attrs.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1], zonder(a[2] ?? a[3])])), kind: [], tekst: "" };
      nu.kind.push(k); if (leeg) blad?.(k); else stapel.push(k);
    } else { if (nu.naam !== naam || stapel.length < 2) throw fout("Dit bestand is beschadigd"); stapel.pop(); if (!nu.kind.length) blad?.(nu); }
  }
  if (stapel.length > 1) throw fout("Dit bestand is beschadigd");
  return top;
}
export const kind = (k, ...pad) => pad.reduce((x, naam) => x?.kind.find((y) => y.naam === naam), k);
