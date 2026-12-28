/**
 * Elk bestand met wachtwoorden of inlogcodes dat we kennen, herkend aan de inhoud en niet aan de naam. Geeft
 * { bron, naam, items, overgeslagen, bijlagen?, passkeys? }, of een fout. Bij een fout met `reden` is er nog iets nodig: "wachtwoord",
 * "herstelcode" of "sleutelbestand".
 */
import { Zip } from "../../../shared/zip.js";
import { mapPad } from "../login.js";
import { fout, tekstVan } from "./basis.js";
import { leesCsv } from "./csv.js";
import { leesAdressen, leesJson, totpVan } from "./json.js";
import { isKeePass, leesKeePass } from "./keepass.js";
import { isRtb, leesHerstel, leesRtb } from "./tools.js";

const MAX = 64e6, ONBEKEND = "Dit bestand herkennen we niet. Kies een export of een kluisbestand van je wachtwoordprogramma of browser.";
/** `bron` = { naam, grootte, stuk(van, tot) }: zie vanBestand. */
export async function lees(bron, sleutel = {}) {
  const begin = await bron.stuk(0, Math.min(bron.grootte, 64));
  if (isRtb(begin)) return leesRtb(bron, sleutel);
  if (bron.grootte > MAX) throw fout(ONBEKEND);
  const b = await bron.stuk(0, bron.grootte);
  if (isKeePass(b)) return leesKeePass(b, sleutel);
  if (b[0] === 0x50 && b[1] === 0x4b) return uitZip(b, sleutel);
  return uitTekst(tekstVan(b[0] === 0xff && b[1] === 0xfe ? new TextEncoder().encode(new TextDecoder("utf-16le").decode(b)) : b), sleutel);
}
export const vanBestand = (f) => ({ naam: f.name, grootte: f.size, stuk: async (van, tot) => new Uint8Array(await f.slice(van, tot).arrayBuffer()) });

async function uitTekst(tekst, sleutel) {
  const t = tekst.replace(/^\ufeff/, "").trim(); if (!t) throw fout("Dit bestand is leeg");
  if (t[0] === "{" || t[0] === "[") { let j; try { j = JSON.parse(t); } catch { throw fout(ONBEKEND); } const uit = await leesJson(j, sleutel); if (!uit) throw fout(ONBEKEND); return uit; }
  const uit = await leesHerstel(t, sleutel) ?? leesAdressen(t) ?? (t[0] === "<" ? null : leesCsv(t)); if (!uit) throw fout(ONBEKEND); return uit;
}
/** 1Password (.1pux) en Proton Pass geven een zip; ook een csv die in een zip zit gaat goed. */
async function uitZip(b, sleutel) {
  const zip = Zip.lees(b), namen = [...zip.delen.keys()], zoek = (re) => namen.find((n) => re.test(n)), pak = async (n) => tekstVan(await zip.bytes(n));
  if (zoek(/^export\.data$/)) return onepassword(JSON.parse(await pak("export.data")));
  const in_ = zoek(/(^|\/)data\.json$/) ?? zoek(/\.(json|csv|txt)$/i); if (!in_) throw fout(ONBEKEND);
  return uitTekst(await pak(in_), sleutel);
}
function onepassword(j) {
  const items = [], s = (x) => (typeof x === "string" ? x : ""), kluizen = (j.accounts ?? []).flatMap((a) => a.vaults ?? []); let overgeslagen = 0, passkeys = 0;
  for (const kluis of kluizen) for (const i of kluis.items ?? []) {
    const d = i.details ?? {}, o = i.overview ?? {}, veld = (wat) => s(d.loginFields?.find((f) => f.designation === wat)?.value), extra = []; let totp = "";
    if (!["001", "003", "005", "112", "110"].includes(i.categoryUuid)) { overgeslagen++; continue; }
    if (d.passkey) passkeys++;
    let gebruiker = veld("username"), wachtwoord = veld("password") || s(d.password);
    for (const x of (d.sections ?? []).flatMap((y) => y.fields ?? [])) {
      const [soort, w] = Object.entries(x.value ?? {})[0] ?? [], t = typeof w === "string" ? w : s(w?.email_address); if (!t) continue;
      if (soort === "totp" && !totp) { totp = totpVan(t); if (totp) continue; }
      if (!gebruiker && x.id === "username") gebruiker = t; else if (!wachtwoord && ["password", "credential"].includes(x.id)) wachtwoord = t; else extra.push(`${x.title || x.id}: ${t}`);
    }
    const oud = (d.passwordHistory ?? []).filter((h) => h.value).sort((a, c) => c.time - a.time), v = { naam: s(o.title), gebruiker, wachtwoord, sites: [...new Set([s(o.url), ...(o.urls ?? []).map((u) => s(u.url))])].filter(Boolean), notitie: [s(d.notesPlain), extra.join("\n")].filter(Boolean).join("\n\n"), totp, codes: "" };
    items.push({ ...v, favoriet: !!i.favIndex, map: kluizen.length > 1 ? mapPad(kluis.attrs?.name) : "", ...(i.createdAt ? { gemaakt: i.createdAt * 1000 } : {}), ...(wachtwoord && (oud[0]?.time || i.createdAt) ? { wwSinds: (oud[0]?.time || i.createdAt) * 1000 } : {}), versies: oud.map((h) => ({ ...v, wachtwoord: h.value, van: 0, tot: h.time * 1000, door: "1Password" })), id: s(i.uuid) });
  }
  return { bron: "1password", naam: "1Password", items, overgeslagen, passkeys };
}
