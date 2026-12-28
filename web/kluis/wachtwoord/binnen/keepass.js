/**
 * KeePass-bestanden openen: .kdbx (3.1, 4 en 4.1, ook van KeePassXC en KeePassDX) en de oude .kdb. Met een wachtwoord, een sleutelbestand of
 * allebei. We lezen alleen; het bestand zelf verandert nooit. Bijlagen gaan niet mee, eerdere versies wel.
 */
import { uitKeePass } from "../totp.js";
import { mapPad } from "../login.js";
import { chacha20, salsa20, twofishOpen } from "../cijfers.js";
import { aesOpen, argon, fout, FOUT_WACHTWOORD, gelijk, hex, hmac, kind, leesXml, pakUit, plak, sha256, sha512, tekstVan, utf8, vanB64, vanHex } from "./basis.js";

const KAPOT = () => fout("Dit KeePass-bestand is beschadigd"), KDBX = 0xb54bfb67, KDB = 0xb54bfb65, MAX_RONDES = 500_000_000;
const lezer = (b, p = 0) => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), op = (n) => { if (n < 0 || p + n > b.length) throw KAPOT(); const q = p; p += n; return q; };
  return { u8: () => v.getUint8(op(1)), u16: () => v.getUint16(op(2), true), u32: () => v.getUint32(op(4), true), u64: () => Number(v.getBigUint64(op(8), true)), bytes: (n) => { const q = op(n); return b.subarray(q, q + n); }, get plek() { return p; }, get over() { return b.length - p; } };
};
const getal = (b) => { const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return b.length === 8 ? Number(v.getBigUint64(0, true)) : b.length === 4 ? v.getUint32(0, true) : NaN; };
export const isKeePass = (b) => b.length > 12 && new DataView(b.buffer, b.byteOffset).getUint32(0, true) === 0x9aa2d903;

/**
 * Tientallen miljoenen keer hetzelfde blok versleutelen. Met CBC over een rij nullen is elk volgend blok precies de versleuteling van het vorige,
 * en dat rekent de browser zelf uit.
 */
async function aesKdf(sleutel, zaad, rondes) {
  if (!(rondes > 0 && rondes <= MAX_RONDES)) throw fout("Dit KeePass-bestand is zo zwaar beveiligd dat het hier niet te openen is");
  const k = await crypto.subtle.importKey("raw", zaad, "AES-CBC", false, ["encrypt"]), PER = 1 << 17;
  const half = async (blok) => {
    for (let over = rondes; over > 0; over -= PER) { const n = Math.min(PER, over), data = new Uint8Array(n * 16); data.set(blok); blok = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: new Uint8Array(16) }, k, data)).slice((n - 1) * 16, n * 16); }
    return blok;
  };
  return sha256(...await Promise.all([half(sleutel.subarray(0, 16)), half(sleutel.subarray(16, 32))]));
}

/** Wat er in een sleutelbestand zit: 32 bytes, 64 hextekens, XML (versie 1 en 2), en anders de SHA-256 van het hele bestand. */
async function uitSleutelbestand(b, oud) {
  if (!b.length) throw fout("Dit sleutelbestand is leeg", "sleutelbestand");
  if (b.length === 32) return b;
  if (b.length === 64 && /^[0-9a-f]{64}$/i.test(tekstVan(b))) return vanHex(tekstVan(b));
  if (!oud && b.length < 65536 && /^\s*(<\?xml|<KeyFile)/.test(tekstVan(b).replace(/^\ufeff/, ""))) {
    let x; try { x = leesXml(tekstVan(b).replace(/^\ufeff/, "")); } catch { x = null; }
    const data = kind(x, "KeyFile", "Key", "Data"), versie = kind(x, "KeyFile", "Meta", "Version")?.tekst ?? "";
    if (data) {
      const s = data.tekst.replace(/\s/g, ""), sleutel = versie.startsWith("2") ? (/^([0-9a-f]{2})+$/i.test(s) ? vanHex(s) : null) : vanB64(s);
      if (!sleutel?.length || (data.attr.Hash && hex((await sha256(sleutel)).subarray(0, 4)) !== data.attr.Hash.toLowerCase())) throw fout("Dit sleutelbestand is beschadigd", "sleutelbestand");
      return sleutel;
    }
  }
  return sha256(b);
}

/** { bron, items, nietMee, ... } uit een KeePass-bestand. Zonder goed wachtwoord een fout met reden "wachtwoord". */
export async function leesKeePass(b, { wachtwoord = "", sleutelbestand = null } = {}) {
  const soort = new DataView(b.buffer, b.byteOffset).getUint32(4, true);
  if (![KDBX, KDB].includes(soort)) throw fout("Dit soort KeePass-bestand is hier niet te openen");
  if (!wachtwoord && !sleutelbestand) throw fout("", "wachtwoord");
  const uit = soort === KDB ? await leesKdb(b, wachtwoord, sleutelbestand && await uitSleutelbestand(sleutelbestand, true)) : await leesKdbx(b, wachtwoord, sleutelbestand && await uitSleutelbestand(sleutelbestand));
  return { bron: "keepass", naam: "KeePass", overgeslagen: 0, ...uit };
}

// ───────── .kdbx ─────────

const CIJFER = { "31c1f2e6bf714350be5805216afc5aff": aesOpen, ad68f29f576f4bb9a36ad47af965346c: async (k, iv, d) => twofishOpen(k, iv, d), d6038a2b8b6f4cb5a524339a31dbb59a: async (k, iv, d) => chacha20(k, iv)(d) };
const KDF = { "c9d9f39a628a4460bf740d08c18a4fea": "aes", "7c02bb8279a74ac0927d114a00648238": "aes", ef636ddf8c29444b91f7a9a403e30a0c: "argon2d", "9e298b1956db4773b23dfc3ec6f0a1e6": "argon2id" };

function woordenboek(b) {
  const r = lezer(b), uit = {}; if (r.u16() >> 8 !== 1) throw KAPOT();
  for (let t; (t = r.u8());) { const naam = tekstVan(r.bytes(r.u32())), w = r.bytes(r.u32()); uit[naam] = [0x04, 0x05, 0x0c, 0x0d].includes(t) ? getal(w) : w; }
  return uit;
}
async function afgeleid(kop, samen) {
  if (kop.versie === 3) return aesKdf(samen, kop[5], getal(kop[6]));
  const d = woordenboek(kop[11]), soort = KDF[hex(d.$UUID ?? [])], zwaar = () => fout("Dit KeePass-bestand gebruikt een beveiliging die hier niet te openen is");
  if (soort === "aes") return aesKdf(samen, d.S, d.R);
  if (!soort || d.V !== 0x13 || d.K || d.A || !(d.M <= 1024 ** 3) || !(d.I <= 100) || !(d.P <= 64) || d.M * d.I > 16 * 1024 ** 3) throw zwaar();
  return argon({ soort, password: samen, salt: d.S, parallelism: d.P, iterations: d.I, memorySize: d.M / 1024 });
}

async function leesKdbx(b, wachtwoord, bestand) {
  const r = lezer(b, 8); r.u16(); const versie = r.u16(), kop = { versie };
  if (![3, 4].includes(versie)) throw fout("Deze versie van KeePass is hier niet te openen");
  for (;;) { const id = r.u8(), w = r.bytes(versie === 3 ? r.u16() : r.u32()); if (!id) break; kop[id] = w; }
  const eind = r.plek, cijfer = CIJFER[hex(kop[2] ?? [])];
  if (!cijfer || !kop[4] || !kop[7] || !(versie === 3 ? kop[5] && kop[6] && kop[8] && kop[9] : kop[11])) throw KAPOT();
  if (versie === 4 && !gelijk(await sha256(b.subarray(0, eind)), r.bytes(32))) throw KAPOT();
  const samen = await sha256(...[wachtwoord ? await sha256(utf8(wachtwoord)) : null, bestand].filter(Boolean)), af = await afgeleid(kop, samen), sleutel = await sha256(kop[4], af);
  let xml, stroom, delen = [];
  if (versie === 3) {
    const open = await cijfer(sleutel, kop[7], r.bytes(r.over));
    if (!open || !gelijk(open.subarray(0, 32), kop[9])) throw FOUT_WACHTWOORD();
    const q = lezer(open, 32); for (;;) { q.u32(); const som = q.bytes(32), d = q.bytes(q.u32()); if (!d.length) break; if (!gelijk(await sha256(d), som)) throw KAPOT(); delen.push(d); }
    xml = plak(...delen); if (getal(kop[3]) === 1) xml = await pakUit(xml);
    stroom = getal(kop[10]) === 2 ? salsa20(await sha256(kop[8]), vanHex("e830094b97205d2a")) : null;
  } else {
    const basis = await sha512(kop[4], af, Uint8Array.of(1)), nummer = (n) => { const x = new Uint8Array(8); if (n < 0) x.fill(255); else new DataView(x.buffer).setBigUint64(0, BigInt(n), true); return x; }, mac = async (n, ...d) => hmac(await sha512(nummer(n), basis), ...d);
    if (!gelijk(await mac(-1, b.subarray(0, eind)), r.bytes(32))) throw FOUT_WACHTWOORD();
    for (let n = 0; ; n++) { const som = r.bytes(32), lang = r.bytes(4), d = r.bytes(getal(lang)); if (!gelijk(await mac(n, nummer(n), lang, d), som)) throw KAPOT(); if (!d.length) break; delen.push(d); }
    let open = await cijfer(sleutel, kop[7], plak(...delen)); if (!open) throw KAPOT(); if (getal(kop[3]) === 1) open = await pakUit(open);
    const q = lezer(open); let soort = 0, geheim = null; for (;;) { const id = q.u8(), w = q.bytes(q.u32()); if (!id) break; if (id === 1) soort = getal(w); if (id === 2) geheim = w; }
    if (geheim && soort === 3) { const h = await sha512(geheim); stroom = chacha20(h.subarray(0, 32), h.subarray(32, 44)); } else if (geheim && soort === 2) stroom = salsa20(await sha256(geheim), vanHex("e830094b97205d2a"));
    xml = q.bytes(q.over);
  }
  delen = [];
  // Beveiligde velden zijn nog een keer versleuteld met één doorlopende stroom: alles moet dus op volgorde langs, ook wat we niet gebruiken.
  const boom = leesXml(tekstVan(xml).replace(/^\ufeff/, ""), (k) => { if (/^true$/i.test(k.attr.Protected ?? "")) { const c = vanB64(k.tekst); if (!stroom || !c) throw KAPOT(); k.tekst = tekstVan(stroom(c)); } });
  return uitBoom(boom, versie);
}

const JAAR1 = 62135596800; // seconden van het jaar 1 tot 1970
function tijd(k, naam) {
  const t = kind(k, "Times", naam)?.tekst.trim(); if (!t) return 0;
  const b = /^\d{4}-/.test(t) ? null : vanB64(t), ms = b?.length === 8 ? (getal(b) - JAAR1) * 1000 : Date.parse(t); return ms > 0 && ms <= Date.now() ? ms : 0;
}
const EIGEN = /^(otp|TimeOtp-.*|HmacOtp-.*|TOTP (Seed|Settings))$/, ADRES = /^(KP2A_URL.*|AndroidApp.*|URL_?\d+)$/i, VAST = ["Title", "UserName", "Password", "URL", "Notes"];
function login(e) {
  const v = Object.fromEntries(e.kind.filter((x) => x.naam === "String").map((x) => [kind(x, "Key")?.tekst ?? "", kind(x, "Value")?.tekst ?? ""]));
  const sites = [v.URL, ...Object.keys(v).filter((n) => ADRES.test(n)).map((n) => (/^AndroidApp/i.test(n) && !v[n].includes("://") ? `androidapp://${v[n]}` : v[n]))].filter(Boolean);
  // Eigen velden, zoals een klantnummer, komen onder de notitie te staan: anders waren ze ongemerkt weg.
  const extra = Object.entries(v).filter(([n, w]) => w && !VAST.includes(n) && !EIGEN.test(n) && !ADRES.test(n) && !n.startsWith("_etm_") && n !== "KPEX_PASSKEY_PRIVATE_KEY_PEM").map(([n, w]) => `${n}: ${w}`);
  return { naam: v.Title ?? "", gebruiker: v.UserName ?? "", wachtwoord: v.Password ?? "", sites, notitie: [v.Notes, extra.join("\n")].filter(Boolean).join("\n\n"), totp: uitKeePass(v), sinds: tijd(e, "LastModificationTime"), gemaakt: tijd(e, "CreationTime") };
}
function uitBoom(boom, versie) {
  const wortel = kind(boom, "KeePassFile", "Root", "Group"); if (!wortel) throw KAPOT();
  const bak = /^false$/i.test(kind(boom, "KeePassFile", "Meta", "RecycleBinEnabled")?.tekst ?? "") ? "" : kind(boom, "KeePassFile", "Meta", "RecycleBinUUID")?.tekst.trim(), items = []; let bijlagen = 0;
  const groep = (g, pad) => {
    for (const x of g.kind) {
      if (x.naam === "Group") { if (kind(x, "UUID")?.tekst.trim() === bak) continue; groep(x, mapPad(`${pad}/${(kind(x, "Name")?.tekst ?? "").replaceAll("/", "-") || "-"}`)); }
      if (x.naam !== "Entry") continue;
      const { sinds, gemaakt, ...nu } = login(x), eerder = (kind(x, "History")?.kind ?? []).filter((h) => h.naam === "Entry").map(login).sort((a, c) => a.sinds - c.sinds);
      bijlagen += x.kind.filter((y) => y.naam === "Binary").length;
      let wwSinds = sinds; for (const h of [...eerder].reverse()) { if (h.wachtwoord !== nu.wachtwoord) break; wwSinds = h.sinds || wwSinds; }
      const rij = [...eerder, { ...nu, sinds }], versies = eerder.map((h, n) => ({ naam: h.naam, gebruiker: h.gebruiker, wachtwoord: h.wachtwoord, sites: h.sites, notitie: h.notitie, totp: h.totp, codes: "", van: h.sinds, tot: rij[n + 1].sinds, door: "KeePass" })).reverse();
      items.push({ ...nu, map: pad, ...(wwSinds && nu.wachtwoord ? { wwSinds } : {}), ...(gemaakt ? { gemaakt } : {}), versies, id: hex(vanB64(kind(x, "UUID")?.tekst ?? "") ?? []) });
    }
  };
  groep(wortel, "");
  return { items, bijlagen, versie: `KeePass ${versie}` };
}

// ───────── .kdb (KeePass 1) ─────────

/** KeePass 1 nam de tekens van Windows voor het wachtwoord; andere programma's soms UTF-8. */
function schrijfwijzen(w) {
  const win = new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 256 }, (_, i) => i)), een = (zoek) => Uint8Array.from([...w], (c) => { const i = zoek(c); return i < 0 ? 63 : i; });
  const alle = [een((c) => win.indexOf(c)), een((c) => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : -1)), utf8(w)]; return alle.filter((a, i) => !alle.slice(0, i).some((b) => gelijk(a, b)));
}
async function leesKdb(b, wachtwoord, bestand) {
  const r = lezer(b, 8), vlaggen = r.u32(), versie = r.u32(); if (versie >>> 8 !== 0x00030002 >>> 8) throw fout("Deze versie van KeePass is hier niet te openen");
  const zaad = r.bytes(16), iv = r.bytes(16), groepen = r.u32(), regels = r.u32(), som = r.bytes(32), zaad2 = r.bytes(32), rondes = r.u32(), dicht = r.bytes(r.over);
  if (!(vlaggen & 10)) throw fout("Dit KeePass-bestand gebruikt een versleuteling die hier niet te openen is");
  let open = null;
  for (const w of wachtwoord ? schrijfwijzen(wachtwoord) : [null]) {
    const samen = !w ? bestand : bestand ? await sha256(await sha256(w), bestand) : await sha256(w), sleutel = await sha256(zaad, await aesKdf(samen, zaad2, rondes));
    const d = vlaggen & 2 ? await aesOpen(sleutel, iv, dicht) : twofishOpen(sleutel, iv, dicht); if (d && gelijk(await sha256(d), som)) { open = d; break; }
  }
  if (!open) throw FOUT_WACHTWOORD();
  const q = lezer(open), veld = () => { const soort = q.u16(); return [soort, q.bytes(q.u32())]; }, tekst = (w) => { const n = w.indexOf(0); return tekstVan(n < 0 ? w : w.subarray(0, n)); };
  const paden = new Map(), stapel = [], weg = new Set(), items = []; let inBak = false, bijlagen = 0;
  for (let g = 0; g < groepen; g++) {
    let id = null, naam = "", diep = 0; for (let [s, w] = veld(); s !== 0xffff; [s, w] = veld()) { if (s === 1) id = getal(w); else if (s === 2) naam = tekst(w); else if (s === 8) diep = w[0] | (w[1] << 8); }
    if (id === null) throw KAPOT();
    if (!diep) inBak = naam === "Backup"; if (inBak) weg.add(id); // de prullenbak van KeePass 1
    stapel.length = Math.min(diep, stapel.length); stapel.push(mapPad(`${stapel.at(-1) ?? ""}/${naam.replaceAll("/", "-") || "-"}`)); paden.set(id, stapel.at(-1));
  }
  const moment = (w) => { const ms = Date.UTC((w[0] << 6) | (w[1] >> 2), (((w[1] & 3) << 2) | (w[2] >> 6)) - 1, (w[2] >> 1) & 31, ((w[2] & 1) << 4) | (w[3] >> 4), ((w[3] & 15) << 2) | (w[4] >> 6), w[4] & 63); return ms > 0 && ms <= Date.now() ? ms : 0; };
  for (let n = 0; n < regels; n++) {
    const v = {}; for (let [s, w] = veld(); s !== 0xffff; [s, w] = veld()) v[s] = w;
    if (v[1]?.length !== 16 || !v[2]) throw KAPOT();
    const [naam, site, gebruiker, wachtwoordNu, notitie, bijlage] = [4, 5, 6, 7, 8, 13].map((s) => (v[s] ? tekst(v[s]) : "")), groep = getal(v[2]);
    if ((naam === "Meta-Info" && gebruiker === "SYSTEM" && site === "$") || weg.has(groep)) continue; // instellingen van KeePass zelf
    if (bijlage) bijlagen++;
    const wwSinds = v[10] ? moment(v[10]) : 0, gemaakt = v[9] ? moment(v[9]) : 0;
    items.push({ naam, gebruiker, wachtwoord: wachtwoordNu, sites: site ? [site] : [], notitie, totp: "", map: paden.get(groep) ?? "", ...(wwSinds && wachtwoordNu ? { wwSinds } : {}), ...(gemaakt ? { gemaakt } : {}), id: hex(v[1]) });
  }
  return { items, bijlagen, versie: "KeePass 1" };
}
