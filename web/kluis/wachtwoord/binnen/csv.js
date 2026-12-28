/**
 * Een export als tabel (csv), van een browser of een ander programma: Chrome, Edge, Firefox, Safari en Wachtwoorden van Apple, 1Password,
 * LastPass, Dashlane, NordPass, KeePassXC, RoboForm en andere. We kijken naar de koppen, niet naar het programma: zo gaat ook een andere export goed.
 */
import { mapPad } from "../login.js";
import { totpVan } from "./json.js";
import { fout } from "./basis.js";

/** Een csv in rijen. Aanhalingstekens, regels in een veld, en een komma, puntkomma of tab ertussen. */
export function rijen(tekst) {
  const t = tekst.replace(/^\ufeff/, ""), eerste = t.slice(0, t.search(/\r|\n|$/)), scheiding = [",", ";", "\t"].map((c) => [eerste.split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1];
  const uit = []; let rij = [], veld = "", aan = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aan) { if (c !== '"') veld += c; else if (t[i + 1] === '"') { veld += '"'; i++; } else aan = false; continue; }
    if (c === '"' && !veld) aan = true; else if (c === scheiding) { rij.push(veld); veld = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; rij.push(veld); if (rij.some(Boolean)) uit.push(rij); rij = []; veld = ""; } else veld += c;
  }
  rij.push(veld); if (rij.some(Boolean)) uit.push(rij); return uit;
}
/** Hoe een kolom in de verschillende exports heet, zonder hoofdletters, spaties en streepjes. */
const KOP = {
  naam: ["name", "title", "naam", "titel", "itemname", "account", "accountname", "nickname"], gebruiker: ["username", "login", "user", "loginusername", "gebruikersnaam", "gebruiker", "loginname", "userid", "email", "emailaddress"],
  wachtwoord: ["password", "loginpassword", "wachtwoord", "pwd", "pass"], site: ["url", "website", "loginuri", "uri", "web site", "hostname", "address", "websites", "urls", "matchurl", "websiteaddress"].map((x) => x.replace(" ", "")),
  notitie: ["notes", "note", "extra", "notesplain", "comments", "comment", "notitie", "notities"], totp: ["totp", "otpauth", "otp", "otpurl", "otpsecret", "logintotp", "onetimepassword", "twofactorsecret", "2fa", "authenticatorkey"],
  map: ["folder", "group", "grouping", "category", "map", "groep", "collections", "vault"], favoriet: ["fav", "favorite", "favourite", "favoriet"],
};
const kopVan = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const PROGRAMMA = [["Bitwarden", ["loginuri", "loginusername"]], ["LastPass", ["grouping", "extra"]], ["Firefox", ["httprealm", "formactionorigin"]], ["Wachtwoorden van Apple", ["otpauth", "title"]], ["KeePassXC", ["group", "totp", "icon"]], ["Dashlane", ["otpurl", "username2"]], ["1Password", ["title", "otpauth", "tags"]], ["Google", ["name", "url", "username", "password", "note"]], ["Google", ["name", "url", "username", "password"]]];

/** null = geen tabel met wachtwoorden. */
export function leesCsv(tekst) {
  const alle = rijen(tekst); if (alle.length < 1) return null;
  const kop = alle[0].map(kopVan), plek = Object.fromEntries(Object.entries(KOP).map(([v, namen]) => [v, namen.map((n) => kop.indexOf(n)).filter((n) => n >= 0)]));
  if (!plek.wachtwoord.length && !plek.totp.length) return null;
  if (!plek.gebruiker.length && !plek.site.length && !plek.naam.length) return null;
  if (alle.length > 20_001) throw fout("Dit bestand is te groot");
  const gebruikt = new Set(Object.values(plek).flat()), naam = [...PROGRAMMA].find(([, k]) => k.every((x) => kop.includes(x)))?.[0] ?? "Tabel", items = []; let overgeslagen = 0;
  const NIET = /^(type|id|uuid|guid|icon|httprealm|formactionorigin|timecreated|timelastused|timepasswordchanged|lastmodified|created|reprompt|loginpasswordreprompt|archived|scope|autofill|tags|createtime|modifytime|lastused)$/;
  for (const r of alle.slice(1)) {
    const pak = (v) => { for (const n of plek[v]) if (r[n]?.trim()) return r[n]; return ""; }, soort = r[kop.indexOf("type")]?.toLowerCase() ?? "";
    if (/^(card|identity|creditcard|address|bankaccount|ssh)/.test(soort)) { overgeslagen++; continue; }
    // Kolommen die we niet kennen komen onder de notitie: anders waren ze ongemerkt weg.
    const extra = alle[0].map((k, n) => (!gebruikt.has(n) && r[n]?.trim() && !NIET.test(kop[n]) ? (kop[n] === "fields" ? r[n] : `${k}: ${r[n]}`) : "")).filter(Boolean), code = pak("totp"), totp = totpVan(code); if (code && !totp) extra.push(`2FA: ${code}`);
    const site = pak("site"), sites = site === "http://sn" ? [] : naam === "Bitwarden" || naam === "1Password" ? site.split(/[,\n]/) : site.split("\n"), veranderd = Number(r[kop.indexOf("timepasswordchanged")]);
    const i = { naam: pak("naam"), gebruiker: pak("gebruiker"), wachtwoord: pak("wachtwoord"), sites: sites.map((x) => x.trim()).filter(Boolean), notitie: [pak("notitie"), extra.join("\n")].filter(Boolean).join("\n\n"), totp, codes: "", map: mapPad(pak("map").replaceAll("\\", "/").replace(/^Root\//, "")), favoriet: /^(1|true|ja|yes)$/i.test(pak("favoriet")), ...(veranderd > 0 && veranderd < Date.now() ? { wwSinds: veranderd } : {}) };
    if (i.naam || i.gebruiker || i.wachtwoord || i.sites.length || i.notitie || i.totp) items.push(i);
  }
  return { bron: "csv", naam, items, overgeslagen };
}
