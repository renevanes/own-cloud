/**
 * Wachtwoorden en inlogcodes uit René Tools: uit zijn versleutelde back-up (.rtb) of uit het herstelbestand van de authenticator. In Tools verandert
 * er niets. Een back-up kan heel groot zijn; we openen alleen de stukjes die nodig zijn, en daar alleen het bestand met de wachtwoorden uit.
 */
import { mapPad } from "../login.js";
import { bewaarvorm, leesSleutel } from "../totp.js";
import { fout, FOUT_WACHTWOORD, pakUit, pbkdf2, sha256, tekstVan, utf8, vanB64 } from "./basis.js";

const KOP = 33, BLOK = 65536, VOL = 4 + BLOK + 16, PAD = "Appgegevens/geheim/wachtwoorden.json", KAPOT = () => fout("Deze back-up van René Tools is beschadigd of niet compleet");
export const isRtb = (b) => tekstVan(b.subarray(0, 4)) === "RTB1";

/** `bron` = { grootte, stuk(van, tot) }: een bestand op dit apparaat of een back-up die al in je cloud staat. */
export async function leesRtb(bron, { wachtwoord = "" } = {}) {
  if (!wachtwoord) throw fout("", "wachtwoord");
  const kop = await bron.stuk(0, KOP), v = new DataView(kop.buffer, kop.byteOffset), rondes = v.getUint32(5), dicht = bron.grootte - KOP; if (![1, 2].includes(kop[4]) || rondes < 1000 || rondes > 10_000_000) throw KAPOT();
  const laatste = Math.floor(dicht / VOL), staart = dicht - laatste * VOL; if (staart < 20) throw KAPOT(); // na de volle blokken komt altijd nog een kleiner slotblok
  const key = await crypto.subtle.importKey("raw", await pbkdf2(utf8(wachtwoord), kop.slice(9, 25), rondes, kop[4] === 1 ? "SHA-256" : "SHA-1"), "AES-GCM", false, ["decrypt"]), klaar = new Map();
  const blok = async (n) => {
    if (klaar.has(n)) return klaar.get(n);
    const b = await bron.stuk(KOP + n * VOL, KOP + Math.min(dicht, (n + 1) * VOL)), iv = new Uint8Array(12), bij = new Uint8Array(KOP + 1); iv.set(kop.subarray(25)); new DataView(iv.buffer).setUint32(8, n); bij.set(kop); bij[KOP] = n === laatste ? 1 : 0;
    if (new DataView(b.buffer, b.byteOffset).getUint32(0) !== b.length - 4) throw KAPOT();
    let open; try { open = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: bij }, key, b.subarray(4))); } catch { throw klaar.size ? KAPOT() : FOUT_WACHTWOORD(); }
    klaar.set(n, open); return open;
  };
  await blok(0); // een verkeerd wachtwoord blijkt hier al
  const lang = laatste * BLOK + staart - 20;
  const lees = async (van, n) => { if (van < 0 || n < 0 || van + n > lang || n > 60e6) throw KAPOT(); const uit = new Uint8Array(n); for (let p = 0; p < n;) { const nr = Math.floor((van + p) / BLOK), b = (await blok(nr)).subarray((van + p) % BLOK, (van + p) % BLOK + n - p); uit.set(b, p); p += b.length; if (klaar.size > 40) klaar.delete([...klaar.keys()][1]); } return uit; };
  const json = await uitZip(lees, lang); if (!json) throw fout("In deze back-up van René Tools zitten geen wachtwoorden. Staan ze daar wel in de Wachtwoordkluis, maak dan eerst een nieuwe back-up.");
  return uitTools(JSON.parse(tekstVan(json)));
}
/** Eén bestand uit een zip, zonder de rest te lezen. Kan ook tegen een back-up van meer dan 4 GB (zip64). */
async function uitZip(lees, lang) {
  const staart = await lees(Math.max(0, lang - 66_000), Math.min(lang, 66_000)), t = new DataView(staart.buffer), basis = lang - staart.length; let e = staart.length - 22; while (e >= 0 && t.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw KAPOT();
  let aantal = t.getUint16(e + 10, true), groot = t.getUint32(e + 12, true), begin = t.getUint32(e + 16, true);
  if ((aantal === 0xffff || begin === 0xffffffff || groot === 0xffffffff) && e >= 20 && t.getUint32(e - 20, true) === 0x07064b50) { const z = new DataView((await lees(Number(t.getBigUint64(e - 12, true)), 56)).buffer); aantal = Number(z.getBigUint64(32, true)); groot = Number(z.getBigUint64(40, true)); begin = Number(z.getBigUint64(48, true)); }
  if (basis + e < begin + groot) throw KAPOT();
  const lijst = await lees(begin, groot), l = new DataView(lijst.buffer);
  for (let p = 0, n = 0; n < aantal && p + 46 <= lijst.length; n++) {
    if (l.getUint32(p, true) !== 0x02014b50) throw KAPOT();
    const naamLang = l.getUint16(p + 28, true), extraLang = l.getUint16(p + 30, true), eind = p + 46 + naamLang + extraLang + l.getUint16(p + 32, true);
    if (tekstVan(lijst.subarray(p + 46, p + 46 + naamLang)) === PAD) {
      let ingepakt = l.getUint32(p + 20, true), waar = l.getUint32(p + 42, true); const uitgepakt = l.getUint32(p + 24, true);
      for (let x = p + 46 + naamLang; x + 4 <= p + 46 + naamLang + extraLang; x += 4 + l.getUint16(x + 2, true)) if (l.getUint16(x, true) === 1) { let q = x + 4; if (uitgepakt === 0xffffffff) q += 8; if (ingepakt === 0xffffffff) { ingepakt = Number(l.getBigUint64(q, true)); q += 8; } if (waar === 0xffffffff) waar = Number(l.getBigUint64(q, true)); }
      const k = new DataView((await lees(waar, 30)).buffer), data = await lees(waar + 30 + k.getUint16(26, true) + k.getUint16(28, true), ingepakt); return l.getUint16(p + 10, true) === 8 ? pakUit(data, "deflate-raw") : data;
    }
    p = eind;
  }
  return null;
}

const s = (x) => (typeof x === "string" ? x : ""), lijst = (x) => (Array.isArray(x) ? x : []), getal = (x) => (Number(x) > 0 ? Number(x) : 0), HERKOMST = { keepass: "KeePass", bitwarden: "Bitwarden" };
/** Zoals WachtwoordKluis van Tools het opschrijft. Wat daar uit KeePass of Bitwarden kwam houdt zijn eigen nummer: haal je dat bestand hier later ook binnen, dan komt er niets dubbel. */
function uitTools(j) {
  if (j?.format !== 1 || !Array.isArray(j.items)) throw fout("Deze back-up komt uit een nieuwere versie van René Tools dan Eigen Cloud kent");
  const velden = (i) => ({ naam: s(i.titel), gebruiker: s(i.gebruiker), wachtwoord: s(i.wachtwoord), sites: lijst(i.websites).map(s).filter(Boolean), notitie: s(i.notitie), totp: bewaarvorm(leesSleutel(s(i.totp))), codes: s(i.codes) });
  const items = j.items.map((i) => {
    const v = velden(i), bron = HERKOMST[i.bron?.s] ? { s: i.bron.s, id: i.bron.s === "keepass" ? s(i.bron.id).replaceAll("-", "").toLowerCase() : s(i.bron.id).toLowerCase() } : null; if (i.totp && !v.totp) v.notitie = [v.notitie, `2FA: ${s(i.totp)}`].filter(Boolean).join("\n\n");
    const versies = lijst(i.versies).map((x) => ({ ...velden(x), van: getal(x.van), tot: getal(x.tot), door: HERKOMST[x.door] ?? "" })); if (i.conflict) versies.unshift({ ...velden(i.conflict), van: 0, tot: getal(i.gewijzigd), door: HERKOMST[i.bron?.s] ?? "" });
    return { ...v, favoriet: !!i.favoriet, map: mapPad(i.map), ...(getal(i.wwSinds) || (v.wachtwoord && getal(i.gewijzigd)) ? { wwSinds: getal(i.wwSinds) || getal(i.gewijzigd) } : {}), ...(getal(i.gemaakt) ? { gemaakt: getal(i.gemaakt) } : {}), versies, id: s(i.id), ...(bron?.id ? { anders: bron } : {}) };
  });
  return { bron: "tools", naam: "René Tools", items, overgeslagen: 0 };
}

// ───────── Het herstelbestand van de authenticator ─────────

const CODE = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** null = geen herstelbestand. De code heeft 24 tekens; het laatste controleert de rest, zodat een tikfout meteen opvalt. */
export async function leesHerstel(tekst, { wachtwoord = "" } = {}) {
  const m = /<script type="application\/json" id="herstel-data">([\s\S]*?)<\/script>/.exec(tekst); if (!m) return null;
  let d; try { d = JSON.parse(m[1]); } catch { d = null; } if (!d?.codes?.length) throw fout("Dit herstelbestand is leeg of beschadigd"); if (d.v !== 1) throw fout("Dit herstelbestand komt uit een nieuwere versie van René Tools dan Eigen Cloud kent");
  if (!wachtwoord) throw fout("", "herstelcode");
  const c = wachtwoord.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (c.length !== 24 || CODE[(await sha256(utf8(`rt-herstel-check:${c.slice(0, 23)}`)))[0] & 31] !== c[23]) throw fout("Er zit een tikfout in deze herstelcode", "herstelcode");
  const open = async (raw, x, bij) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: vanB64(x.iv), additionalData: utf8(bij) }, await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]), vanB64(x.ct)));
  const af = await pbkdf2(utf8(c), vanB64(d.zout), d.iter); let sleutel = null; for (const x of d.codes) if (!sleutel) try { sleutel = await open(af, x, "rt-herstel-sleutel-1"); } catch { /* een andere code */ }
  if (!sleutel) throw fout("Deze herstelcode past niet bij dit bestand", "herstelcode");
  const j = JSON.parse(tekstVan(await open(sleutel, d.inhoud, "rt-herstel-inhoud-1")));
  return { bron: "tools-herstel", naam: "Herstelbestand van René Tools", overgeslagen: 0, items: lijst(j.items).map((i) => ({ naam: s(i.naam), gebruiker: s(i.gebruiker), wachtwoord: "", sites: lijst(i.sites).map(s).filter(Boolean), notitie: i.ruw ? `2FA: ${s(i.ruw)}` : "", totp: bewaarvorm(leesSleutel(s(i.otp))), codes: s(i.codes) })) };
}
