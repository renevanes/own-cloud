/**
 * Exportbestanden in JSON: Bitwarden (gewoon of met een eigen wachtwoord; Vaultwarden is hetzelfde), Proton Pass, en de authenticators Aegis,
 * 2FAS en Ente. Bankkaarten, identiteiten en sleutels voor servers slaan we over: daarvoor zijn Stamgegevens en de rest van je kluis.
 */
import { bewaarvorm, leesSleutel, metNaam, leesQr } from "../totp.js";
import { mapPad } from "../login.js";
import { aesOpen, argon, fout, FOUT_WACHTWOORD, gelijk, hmac, pbkdf2, sha256, tekstVan, utf8, vanB64, vanHex } from "./basis.js";

const s = (x) => (typeof x === "string" ? x : ""), lijst = (x) => (Array.isArray(x) ? x : []), ms = (x) => { const t = typeof x === "number" ? x * (x < 1e11 ? 1000 : 1) : Date.parse(x ?? ""); return t > 0 && t <= Date.now() ? t : 0; };
/** Een inlogcode zoals hij in een veld van een ander programma staat: een adres of losse tekens. */
export const totpVan = (x) => bewaarvorm(leesSleutel(s(x)));

/** Herkent het bestand aan zijn vorm; null = iets anders. */
export async function leesJson(j, { wachtwoord = "" } = {}) {
  if (j?.encrypted === true) return bitwardenDicht(j, wachtwoord);
  if (Array.isArray(j?.items) && !j.vaults) return bitwarden(j);
  if (j?.vaults && typeof j.vaults === "object") return proton(j);
  if (j?.header && "db" in j) return aegis(j, wachtwoord);
  if (Array.isArray(j?.services)) return tweefas(j);
  return null;
}

// ───────── Bitwarden ─────────

function bitwarden(j) {
  const mappen = new Map(lijst(j.folders).concat(lijst(j.collections)).map((f) => [f.id, mapPad(f.name)])), items = []; let overgeslagen = 0, passkeys = 0;
  for (const i of j.items) {
    if (![1, 2].includes(i?.type) || i.deletedDate) { overgeslagen++; continue; }
    const l = i.type === 1 ? i.login ?? {} : {}, extra = lijst(i.fields).filter((f) => s(f.name) && s(f.value) && f.type !== 3).map((f) => `${f.name}: ${f.value}`), totp = totpVan(l.totp); passkeys += lijst(l.fido2Credentials).length;
    if (l.totp && !totp) extra.push(`2FA: ${l.totp}`); // bijvoorbeeld Steam: daar maken we geen code van, maar kwijt mag het niet
    const nu = ms(l.passwordRevisionDate) || ms(i.creationDate), versies = lijst(i.passwordHistory).map((h) => ({ wachtwoord: s(h.password), tot: ms(h.lastUsedDate) })).filter((h) => h.wachtwoord).sort((a, b) => b.tot - a.tot);
    const v = { naam: s(i.name), gebruiker: s(l.username), wachtwoord: s(l.password), sites: lijst(l.uris).map((u) => s(u?.uri)).filter(Boolean), notitie: [s(i.notes), extra.join("\n")].filter(Boolean).join("\n\n"), totp, codes: "" };
    items.push({ ...v, favoriet: !!i.favorite, map: mappen.get(i.folderId) ?? mappen.get(lijst(i.collectionIds)[0]) ?? "", ...(nu && v.wachtwoord ? { wwSinds: nu } : {}), ...(ms(i.creationDate) ? { gemaakt: ms(i.creationDate) } : {}), versies: versies.map((h) => ({ ...v, wachtwoord: h.wachtwoord, van: 0, tot: h.tot, door: "Bitwarden" })), id: s(i.id).toLowerCase() });
  }
  return { bron: "bitwarden", naam: "Bitwarden", items, overgeslagen, passkeys };
}
/** Bitwarden: "2.iv|gegevens|controle" met een sleutel van 64 bytes (versleutelen en controleren apart). */
async function bwOpen(t, sleutel) {
  const d = /^2\.([^|]+)\|([^|]+)\|([^|]+)$/.exec(s(t))?.slice(1).map(vanB64); if (!d || d.some((x) => !x)) throw fout("Dit bestand van Bitwarden is beschadigd");
  if (!gelijk(await hmac(sleutel.subarray(32), d[0], d[1]), d[2])) throw FOUT_WACHTWOORD();
  const open = await aesOpen(sleutel.subarray(0, 32), d[0], d[1]); if (!open) throw FOUT_WACHTWOORD(); return tekstVan(open);
}
async function bitwardenDicht(j, wachtwoord) {
  if (!j.passwordProtected) throw fout("Deze export van Bitwarden gaat alleen open met je Bitwarden-account. Maak in Bitwarden een nieuwe export en kies daar voor json, of voor json met een eigen wachtwoord.");
  if (!wachtwoord) throw fout("", "wachtwoord");
  const rondes = j.kdfIterations, w = utf8(wachtwoord), argon2 = j.kdfType === 1;
  if (argon2 ? !(rondes <= 100 && j.kdfMemory <= 1024 && j.kdfParallelism <= 16) : j.kdfType !== 0 || !(rondes > 0 && rondes <= 10_000_000)) throw fout("Dit bestand gebruikt een beveiliging die hier niet te openen is");
  const hoofd = argon2 ? await argon({ soort: "argon2id", password: w, salt: await sha256(utf8(j.salt)), parallelism: j.kdfParallelism, iterations: rondes, memorySize: j.kdfMemory * 1024 }) : await pbkdf2(w, utf8(j.salt), rondes);
  const stuk = (naam) => hmac(hoofd, utf8(naam), Uint8Array.of(1)), sleutel = new Uint8Array(64); sleutel.set(await stuk("enc")); sleutel.set(await stuk("mac"), 32);
  await bwOpen(j.encKeyValidation_DO_NOT_EDIT, sleutel);
  return bitwarden(JSON.parse(await bwOpen(j.data, sleutel)));
}

// ───────── Proton Pass ─────────

function proton(j) {
  if (j.encrypted) throw fout("Deze export van Proton Pass is versleuteld. Kies in Proton Pass voor een export zonder versleuteling.");
  const items = [], kluizen = Object.values(j.vaults); let overgeslagen = 0, passkeys = 0;
  for (const kluis of kluizen) for (const i of lijst(kluis?.items)) {
    const d = i?.data ?? {}, c = d.content ?? {}, m = d.metadata ?? {}; if (!["login", "note"].includes(d.type) || i.state === 2) { overgeslagen++; continue; }
    const extra = lijst(d.extraFields).filter((f) => s(f.fieldName) && s(f.data?.content ?? f.data?.totpUri)).map((f) => `${f.fieldName}: ${f.data.content ?? f.data.totpUri}`), email = s(c.itemEmail), gebruiker = s(c.itemUsername) || email || s(c.username); passkeys += lijst(c.passkeys).length;
    if (email && email !== gebruiker) extra.unshift(`E-mail: ${email}`);
    items.push({ naam: s(m.name), gebruiker, wachtwoord: s(c.password), sites: lijst(c.urls).map(s).filter(Boolean), notitie: [s(m.note), extra.join("\n")].filter(Boolean).join("\n\n"), totp: totpVan(c.totpUri), codes: "", favoriet: !!i.pinned, map: kluizen.length > 1 ? mapPad(kluis.name) : "", ...(ms(i.createTime) ? { gemaakt: ms(i.createTime) } : {}), id: s(i.itemId) });
  }
  return { bron: "proton", naam: "Proton Pass", items, overgeslagen, passkeys };
}

// ───────── Authenticators ─────────

const kaal = (naam, gebruiker, totp, meer = {}) => ({ naam: naam || gebruiker, gebruiker: naam ? gebruiker : "", wachtwoord: "", sites: [], notitie: "", totp, codes: "", ...meer });
const adres = (geheim, { cijfers = 6, periode = 30, alg = "SHA1" }) => totpVan(`otpauth://totp/?secret=${encodeURIComponent(s(geheim))}&digits=${cijfers}&period=${periode}&algorithm=${alg}`);
async function aegis(j, wachtwoord) {
  let db = j.db;
  if (typeof db === "string") {
    if (!wachtwoord) throw fout("", "wachtwoord");
    const sloten = lijst(j.header.slots).filter((x) => x.type === 1), { scrypt } = await import("../../hulp/argon.mjs"); let hoofd = null;
    const gcm = async (sleutel, p, data) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: vanHex(p.nonce) }, await crypto.subtle.importKey("raw", sleutel, "AES-GCM", false, ["decrypt"]), new Uint8Array([...data, ...vanHex(p.tag)])));
    for (const x of sloten) { if (hoofd || !(x.n <= 1 << 20 && x.r <= 32 && x.p <= 16)) continue; try { hoofd = await gcm(await scrypt({ password: utf8(wachtwoord), salt: vanHex(x.salt), costFactor: x.n, blockSize: x.r, parallelism: x.p, hashLength: 32, outputType: "binary" }), x.key_params, vanHex(x.key)); } catch { /* een ander slot */ } }
    if (!hoofd) throw FOUT_WACHTWOORD(); db = JSON.parse(tekstVan(await gcm(hoofd, j.header.params, vanB64(db))));
  }
  const groepen = new Map(lijst(db.groups).map((g) => [g.uuid, mapPad(g.name)])), items = []; let overgeslagen = 0;
  for (const e of lijst(db.entries)) {
    const i = e.info ?? {}, totp = e.type === "totp" ? adres(i.secret, { cijfers: i.digits, periode: i.period, alg: i.algo }) : ""; if (!totp) { overgeslagen++; continue; }
    items.push(kaal(s(e.issuer), s(e.name), totp, { notitie: s(e.note), favoriet: !!e.favorite, map: groepen.get(lijst(e.groups)[0]) ?? mapPad(e.group), id: s(e.uuid) }));
  }
  return { bron: "aegis", naam: "Aegis", items, overgeslagen };
}
function tweefas(j) {
  if (j.servicesEncrypted) throw fout("Deze back-up van 2FAS heeft een wachtwoord. Maak in 2FAS een back-up zonder wachtwoord en kies die hier.");
  const groepen = new Map(lijst(j.groups).map((g) => [g.id, mapPad(g.name)])), items = []; let overgeslagen = 0;
  for (const x of j.services) {
    const o = x.otp ?? {}, totp = (o.tokenType ?? "TOTP") === "TOTP" ? adres(x.secret, { cijfers: o.digits, periode: o.period, alg: o.algorithm }) : ""; if (!totp) { overgeslagen++; continue; }
    items.push(kaal(s(o.issuer) || s(x.name), s(o.account) || s(o.label), totp, { map: groepen.get(x.groupId) ?? "" }));
  }
  return { bron: "2fas", naam: "2FAS", items, overgeslagen };
}
/** Een tekstbestand met één otpauth-adres per regel, zoals Ente, Aegis en andere authenticators maken. null = iets anders. */
export function leesAdressen(tekst) {
  const regels = tekst.split(/\r?\n/).map((r) => r.trim()).filter(Boolean); if (!regels.length || !regels.every((r) => /^otpauth(-migration)?:\/\//i.test(r))) return null;
  const items = []; let overgeslagen = 0; for (const r of regels) { const g = leesQr(r); overgeslagen += g ? g.kanNiet : 1; for (const a of g?.accounts ?? []) items.push(kaal(a.naam, a.gebruiker, a.totp)); }
  return { bron: "authenticator", naam: "Authenticator", items, overgeslagen };
}
/** Voor wie weg wil: al je inlogcodes als adressen, één per regel. */
export const alsAdressen = (items) => items.map((i) => metNaam(i.naam, i.gebruiker, i.totp)).filter(Boolean).join("\n");
