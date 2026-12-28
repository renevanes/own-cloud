/**
 * Een login in de kluis: één item per login, met `soort: "login"`. Een login met alleen een notitie heet hier een notitie.
 * Wijzigt er iets, dan blijft hoe het was staan bij `versies`: een wachtwoord dat je per ongeluk verving ben je dus niet kwijt.
 */
import { plat } from "../../shared/plat.js";
import { net, zelfdeSleutel } from "./totp.js";

export const SOORT = "login";
/** Wat er in een eerdere versie bewaard blijft. Map en favoriet horen bij je indeling en niet bij de login zelf. */
export const VELDEN = ["naam", "gebruiker", "wachtwoord", "sites", "notitie", "totp", "codes"];
export const MAX = { naam: 200, gebruiker: 300, wachtwoord: 1000, notitie: 20_000, codes: 4000, site: 1000, sites: 20, map: 240, mapNaam: 60, diep: 8 };
/** De versleutelde kop van een item mag 150 kB zijn; daar blijven we ruim onder. */
const MAX_KOP = 90_000;

export const isNotitie = (i) => !i.gebruiker && !i.wachtwoord && !i.sites?.length && !i.totp && !i.codes && !!i.notitie;
export const inhoudVan = (i) => Object.fromEntries(VELDEN.map((v) => [v, v === "sites" ? i.sites ?? [] : i[v] ?? ""]));
export const zelfdeInhoud = (a, b) => JSON.stringify(inhoudVan(a)) === JSON.stringify(inhoudVan(b));
/** Een vingerafdruk per veld (8 tekens elk): zo zie je bij nog een keer binnenhalen wat er in de bron veranderde, en wat hier. */
export async function vingerVan(i) {
  const v = inhoudVan(i), delen = await Promise.all(VELDEN.map(async (n) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${n}:${JSON.stringify(v[n])}`))).subarray(0, 4)].map((x) => x.toString(16).padStart(2, "0")).join("")));
  return delen.join("");
}
/** Welke velden anders zijn tussen twee vingerafdrukken. */
export const verschil = (a, b) => VELDEN.filter((_, n) => String(a).slice(n * 8, n * 8 + 8) !== String(b).slice(n * 8, n * 8 + 8));

/** Een map is een pad met / ertussen, zoals Werk/Servers. */
export const mapPad = (s) => String(s ?? "").split("/").map((d) => net(d).slice(0, MAX.mapNaam).trim()).filter(Boolean).slice(0, MAX.diep).join("/").slice(0, MAX.map);
/** Alle mappen waar iets in staat, ook de mappen erboven, met hoeveel erin zit (submappen tellen mee). */
export function mappenVan(items) {
  const m = new Map();
  for (const i of items) { const d = (i.map ?? "").split("/"); if (d[0]) d.forEach((_, n) => { const p = d.slice(0, n + 1).join("/"); m.set(p, (m.get(p) ?? 0) + 1); }); }
  return [...m].sort((a, b) => a[0].localeCompare(b[0], "nl"));
}
export const inMap = (i, map) => i.map === map || !!i.map?.startsWith(`${map}/`);

/** Een adres van een website om te openen, of null. Een adres van een app (androidapp://) kan niet open. */
export function siteAdres(s) {
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/:]+:\d/.test(s) ? s : `https://${s}`); return ["https:", "http:"].includes(u.protocol) && u.hostname.includes(".") ? u.href : null; } catch { return null; }
}
/** Kort: zonder https:// en www. */
export const siteNaam = (s) => { const u = siteAdres(s); return u ? new URL(u).hostname.replace(/^www\./, "") : String(s).replace(/^[a-z]+:\/\//i, ""); };
const kern = (s) => plat(s).replace(/[^\p{L}\p{N}]/gu, "");
/** De naam van een website zonder www. en .nl: voorbeeld.nl wordt voorbeeld. */
const siteKern = (s) => { const d = siteNaam(s).split("."); return kern(d.length < 2 ? d[0] : d.at(/^(co|com|org|net|gov|ac)$/.test(d.at(-2)) && d.length > 2 ? -3 : -2)); };

/** Wat er bewaard wordt: teksten op maat, lege websites weg. Gooit een fout als er niets is ingevuld. */
export function schoon(v) {
  const uit = { naam: net(v.naam).slice(0, MAX.naam), gebruiker: String(v.gebruiker ?? "").trim().slice(0, MAX.gebruiker), wachtwoord: String(v.wachtwoord ?? "").slice(0, MAX.wachtwoord),
    sites: [...new Set((v.sites ?? []).map((s) => String(s).trim().slice(0, MAX.site)).filter(Boolean))].slice(0, MAX.sites), notitie: String(v.notitie ?? "").replace(/\r\n?/g, "\n").slice(0, MAX.notitie), totp: v.totp ?? "", codes: codeRegels(v.codes).slice(0, MAX.codes) };
  if (!uit.naam) uit.naam = net(uit.sites[0] ? siteNaam(uit.sites[0]) : uit.gebruiker || uit.notitie.split("\n")[0]).slice(0, 80);
  if (!uit.naam) throw new Error("Vul een naam in");
  return uit;
}

/**
 * De nieuwe inhoud van een item. `velden` = wat er wijzigt (VELDEN, en ook map en favoriet), `door` = wie het wijzigde: "" is jij, anders de
 * naam van de bron. `max` = hoeveel eerdere versies blijven.
 */
export function wijzig(oud, velden, { max = 10, door = "", nu = Date.now() } = {}) {
  const { id, versie, delen, weg, ...was } = oud ?? {}, uit = { ...was, soort: SOORT, ...inhoudVan(was), ...velden, gemaakt: was.gemaakt ?? velden.gemaakt ?? nu };
  if (uit.wachtwoord !== (was.wachtwoord ?? "") && !("wwSinds" in velden)) uit.wwSinds = nu;
  if (oud && !zelfdeInhoud(was, uit)) uit.versies = [{ ...inhoudVan(was), van: was.gewijzigd ?? was.gemaakt, tot: nu, door }, ...(was.versies ?? [])];
  return pas(uit, max);
}
/** Een versie erbij zonder dat er iets aan de login verandert, bijvoorbeeld wat er in een ander programma stond. */
export const versieErbij = (oud, inhoud, { max = 10, door = "", nu = Date.now() } = {}) => { const { id, versie, delen, weg, ...was } = oud; return pas({ ...was, versies: [{ ...inhoudVan(inhoud), van: nu, tot: nu, door }, ...(was.versies ?? [])] }, max); };
function pas(i, max) {
  if (i.versies) { i.versies = i.versies.slice(0, Math.max(0, max)); while (i.versies.length && JSON.stringify(i).length > MAX_KOP) i.versies.pop(); if (!i.versies.length) delete i.versies; }
  for (const v of ["map", "favoriet"]) if (!i[v]) delete i[v];
  return i;
}

// ───────── Herstelcodes van een website ─────────

/** Eén code per regel; een gebruikte begint met een vinkje. */
export const codeRegels = (s) => String(s ?? "").split("\n").map((r) => r.trim()).filter(Boolean).join("\n");
export const codesVan = (i) => codeRegels(i.codes).split("\n").filter(Boolean).map((r) => ({ code: r.replace(/^✓\s*/, ""), op: r.startsWith("✓") }));
export const streepCode = (i, n) => codesVan(i).map((c, x) => ((x === n ? !c.op : c.op) ? `✓ ${c.code}` : c.code)).join("\n");

// ───────── Zoeken en ordenen ─────────

/** Zoekt in alles behalve het wachtwoord, de sleutel en de codes. Elk woord moet ergens staan. */
export function past(i, zoek) {
  const w = plat(zoek).split(/\s+/).filter(Boolean), in_ = plat([i.naam, i.gebruiker, i.notitie, i.map, ...(i.sites ?? [])].join("\n"));
  return w.every((x) => in_.includes(x));
}
const opNaam = (a, b) => (a.naam ?? "").localeCompare(b.naam ?? "", "nl", { numeric: true, sensitivity: "base" });
export const VOLGORDE = { naam: opNaam, laatst: (a, b) => (b.gewijzigd ?? 0) - (a.gewijzigd ?? 0) || opNaam(a, b), nieuw: (a, b) => (b.gemaakt ?? 0) - (a.gemaakt ?? 0) || opNaam(a, b) };

// ───────── Een inlogcode bij de goede login zetten ─────────

/** Logins zonder inlogcode met dezelfde naam of website als dit account; `precies`: ook dezelfde gebruikersnaam. */
export function passend(logins, a, precies = false) {
  const n = kern(a.naam); if (n.length < 2) return [];
  return logins.filter((i) => !i.totp && !isNotitie(i) && (kern(i.naam) === n || (i.sites ?? []).some((s) => siteKern(s) === n)) && (!precies || (a.gebruiker && a.gebruiker.toLowerCase() === (i.gebruiker ?? "").trim().toLowerCase())));
}
/** Per account uit een QR-code: staat het er al, hoort het bij precies één login, of wordt het een nieuwe? { account, bij, alEr }. */
export function voorstel(logins, accounts) {
  const uit = [], bezet = new Set();
  for (const account of accounts) {
    const er = logins.find((i) => i.totp && zelfdeSleutel(i.totp, account.totp)); let bij = er ?? null;
    const alEr = !!er || uit.some((v) => zelfdeSleutel(v.account.totp, account.totp));
    if (!alEr) { const p = passend(logins, account, true); if (p.length === 1 && !bezet.has(p[0].id)) { bij = p[0]; bezet.add(bij.id); } }
    uit.push({ account, bij, alEr });
  }
  return uit;
}

// ───────── Instellingen ─────────

/** Hoe het werkt zolang je niets kiest. Staat als één item in de kluis en geldt dus op al je apparaten. */
export const STANDAARD = { volgorde: "naam", tik: "openen", knop: "wachtwoord", klembord: 45, zien: 15, versies: 10, oud: 365, dubbel: "ja",
  codeTik: "kopieren", codeZien: "ja", codeVolgende: "eind", codeVolgorde: "naam",
  lengte: 20, cijfers: "ja", tekens: "alle", lijkend: "nee" };
export const KEUZE = "loginkeuze";
