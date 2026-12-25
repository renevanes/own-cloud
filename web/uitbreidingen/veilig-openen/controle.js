// taal: niet vertalen, de woorden hier zijn codes; de zinnen staan in ../veilig-openen.js.
import { ACHTERVOEGSELS, EXTENSIES, LOKWOORDEN, MERKEN, MISBRUIK, PLATFORMS, VERKORTERS } from "./lijsten.js";

/**
 * Een link nakijken op het toestel zelf, zonder internet: lijkt de naam op die van een bank, staan er letters uit een ander alfabet in,
 * is het een verkorte link of een app om te installeren? Een bevinding is een aanwijzing en geen bewijs; zonder bevindingen is een link
 * nog niet veilig. Het adres zelf lezen we met URL, dus precies zoals de browser het zou openen.
 */
const MAX = 8000, MAX_LINKS = 10;
const tel = (s, c) => s.split(c).length - 1;
function zonderStaart(s) {
  while (s && ".,;:!?'\"»”’)]}>".includes(s.at(-1)) && !(s.endsWith(")") && tel(s, "(") >= tel(s, ")"))) s = s.slice(0, -1);
  return s;
}
/** De links in een geplakte tekst, elk één keer. Is de hele tekst één woord, dan dat. */
export function zoekLinks(tekst) {
  const t = String(tekst ?? "").slice(0, 20_000), uit = new Set();
  const rest = t.replace(/(?:https?:[/\\]{0,3}|www\.)[^\s<>"'`]{1,8000}/gi, (m) => { const s = zonderStaart(m); if (s.length > 4) uit.add(s); return " "; });
  for (const m of rest.matchAll(/(?<![\p{L}\p{N}@._/-])(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,62}\.){1,8}[\p{L}\p{N}][\p{L}\p{N}-]{0,62}(?![\p{L}\p{N}@-]|\.[\p{L}\p{N}])(?::\d{1,5})?(?:[/?#][^\s<>"'`]{0,8000})?/gu)) {
    const s = zonderStaart(m[0]); if (s.split(/[:/?#]/)[0].toLowerCase().split(".").slice(1).some((d) => EXTENSIES.has(d))) uit.add(s);
  }
  const kaal = t.trim(); if (!uit.size && kaal && kaal.length <= MAX && !/\s/.test(kaal) && /.[.:]/.test(kaal) && !/^[^/:]+@/.test(kaal)) uit.add(kaal);
  return [...uit].slice(0, MAX_LINKS);
}

/** Punycode (RFC 3492) terug naar letters: "xn--pple-43d" wordt "аpple" met een Cyrillische a. */
function letters(label) {
  if (!label.startsWith("xn--")) return label;
  const s = label.slice(4), streep = s.lastIndexOf("-"), uit = streep > 0 ? [...s.slice(0, streep)] : [];
  let n = 128, i = 0, bias = 72;
  for (let p = streep > 0 ? streep + 1 : 0; p < s.length;) {
    const oud = i;
    for (let w = 1, k = 36; ; k += 36) {
      const c = s.charCodeAt(p++), d = c >= 48 && c < 58 ? c - 22 : c >= 97 && c < 123 ? c - 97 : -1; if (!(d >= 0)) return label;
      i += d * w; const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias; if (d < t) break; w *= 36 - t;
    }
    const lengte = uit.length + 1; let delta = Math.floor((i - oud) / (oud ? 2 : 700)), k = 0; delta += Math.floor(delta / lengte);
    while (delta > 455) { delta = Math.floor(delta / 35); k += 36; }
    bias = k + Math.floor((36 * delta) / (delta + 38)); n += Math.floor(i / lengte); i %= lengte; if (n > 0x10ffff) return label;
    uit.splice(i++, 0, String.fromCodePoint(n));
  }
  return uit.join("");
}
export const leesbaar = (host) => host.split(".").map(letters).join(".");

const onder = (host, d) => host === d || host.endsWith(`.${d}`);
const platformVan = (host) => [...PLATFORMS].filter((p) => onder(host, p)).sort((a, b) => b.length - a.length)[0] ?? null;
/** Het deel van de naam dat iemand registreert: rabobank.nl, bbc.co.uk, iemand.github.io. */
export function domeinVan(host) {
  const p = platformVan(host), d = host.split(".");
  if (p) return host === p ? p : `${host.slice(0, -p.length - 1).split(".").at(-1)}.${p}`;
  return d.length <= 2 ? host : d.slice(ACHTERVOEGSELS.has(d.slice(-2).join(".")) ? -3 : -2).join(".");
}

/** Tekens die op een Latijnse letter lijken, en cijfers die op een letter lijken. */
const LIJKT = new Map(Object.entries({ l: "i1|ıɩіӏι", o: "0оο", e: "3еёε", s: "5ѕ", a: "аα", c: "с", d: "ԁ", g: "ɡ", h: "һ", j: "ј", k: "кκ", p: "рρ", q: "ԛ", t: "τ", u: "υ", v: "ν", w: "ԝ", x: "хχ", y: "уүγ" }).flatMap(([naar, van]) => [...van].map((c) => [c, naar])));
/** Hoe een naam eruitziet; alleen om te vergelijken. */
export const skelet = (s) => [...s.toLowerCase().normalize("NFD").replace(/[\p{M}\p{Cf}]/gu, "")].map((c) => LIJKT.get(c) ?? c).join("").replaceAll("rn", "m").replaceAll("vv", "w");
/** Mengt dit stuk Latijnse letters met andere die erop lijken, of bestaat het helemaal uit zulke nabootsingen? */
export function gemengd(label) {
  const l = [...label].filter((c) => /\p{L}/u.test(c)), ander = l.filter((c) => /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/u.test(c));
  return ander.length > 0 && (l.some((c) => /\p{Script=Latin}/u.test(c)) || ander.length === l.length && ander.every((c) => LIJKT.has(c)));
}
/** Aantal tikfouten tussen twee namen; twee buren verwisselen telt als één. */
export function tikfouten(a, b) {
  if (a.length > 63 || b.length > 63) return 99;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

const VUL = new Set([..."nl be com net online app web mijn my help service info nu direct team site portal portaal hulp klant klanten".split(" "), ...LOKWOORDEN]), VUL_SKELET = new Set([...VUL].map(skelet));
/** Staat dit woord los in de naam ("" ), of met een vulwoord eraan (paypallogin)? null = niet. */
function raakt(delen, w, vul) {
  for (const d of delen) {
    if (d === w) return "";
    if (w.length >= 4) for (const over of [d.startsWith(w) && d.slice(w.length), d.endsWith(w) && d.slice(0, -w.length)]) if (over && vul.has(over)) return over;
  }
  return null;
}
/** Noemt of lijkt deze naam op die van een bekende organisatie, terwijl hij niet van hen is? */
function merken(bij, host, uni, domein, platform) {
  const suf = platform && domein !== platform ? platform : domein.slice(domein.indexOf(".") + 1), voor = uni.endsWith(`.${leesbaar(suf)}`) ? uni.slice(0, -leesbaar(suf).length - 1) : uni;
  const naam = voor.split(/[._-]+/).filter((x) => x && x !== "www"), sk = naam.map(skelet), samen = naam.join(""), samenSk = skelet(samen), label = domein.slice(0, -suf.length - 1), labelUni = leesbaar(label);
  const verdacht = naam.some((d) => LOKWOORDEN.has(d)) || !!platform || MISBRUIK.has(host.split(".").at(-1)), opvallend = !/^[a-z-]*$/.test(labelUni);
  let n = 0;
  for (const m of MERKEN) {
    if (n >= 3) return;
    let soort = null, ernst = "hoog", echt = m.domeinen.find((d) => host.startsWith(`${d}.`) || host.includes(`.${d}.`)), land = false;
    if (echt) soort = "merkvoor";
    else for (const d of m.domeinen) {
      const ol = d.split(".")[0];
      if (label === ol) { land = m.landen && (suf.length === 2 || ACHTERVOEGSELS.has(suf)); if (!land && m.woorden.includes(ol)) [soort, echt] = ["lijkt", d]; break; }
      if (ol.length >= 3 && (ol.length >= 5 || opvallend) && skelet(labelUni) === skelet(ol)) { [soort, echt] = ["lijkt", d]; break; }
      const fouten = ol.length >= 6 && m.woorden.includes(ol) ? tikfouten(label, ol) : 99;
      // Ook gewone woorden schelen soms één letter van een merk: zonder ander teken is het "let op".
      if (fouten === 1 || fouten === 2 && ol.length >= 10) { [soort, echt] = ["lijkt", d]; if (!verdacht) ernst = "midden"; break; }
    }
    if (!soort && !land) for (const w of m.woorden) {
      const r = raakt(naam, w, VUL);
      if (r !== null || w.length >= 8 && samen.includes(w)) { soort = "merknaam"; if (!verdacht && r === "") ernst = "midden"; break; }
      if (w.length >= 4 && (raakt(sk, skelet(w), VUL_SKELET) !== null || w.length >= 8 && samenSk.includes(skelet(w)))) { soort = "merklijkt"; break; }
    }
    if (soort) { n++; bij(soort, ernst, { merk: m.naam, echt: echt ?? m.domeinen[0], domein: leesbaar(domein) }); }
  }
}

const eigenNet = (ip) => ip.startsWith("[") ? /^\[(?:::1?\]|f[cd]|fe[89ab]|::ffff:)/.test(ip) : /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|2[2-5]\d)\./.test(ip);
const ORDE = ["geen", "laag", "midden", "hoog"];

/** { ok, url, host, domein, oordeel: hoog | midden | laag | geen, officieel?, bevindingen: [{ soort, ernst, … }] } of { ok: false, reden, schema }. */
export function controleer(invoer) {
  const ruw = String(invoer).slice(0, MAX).replace(/[\t\r\n]/g, "").trim(), schema = /^([a-z][a-z0-9+.-]{0,30}):(?!\d)/i.exec(ruw)?.[1].toLowerCase();
  if (schema && !/^https?$/.test(schema)) return { ok: false, invoer: ruw, reden: "geen-web", schema };
  let u; try { u = new URL(schema ? ruw : `https://${ruw}`); } catch { return { ok: false, invoer: ruw, reden: "ongeldig" }; }
  const host = u.hostname.replace(/\.$/, ""), uni = leesbaar(host), ip = /^\[|^\d+(?:\.\d+){3}$/.test(host), b = [], bij = (soort, ernst, meer = {}) => b.push({ soort, ernst, ...meer });
  if (!host) return { ok: false, invoer: ruw, reden: "ongeldig" };
  const gezag = /^(?:https?:)?[/\\]*([^/\\?#]*)/i.exec(ruw)[1], naamRuw = gezag.slice(gezag.lastIndexOf("@") + 1).replace(/:\d*$/, "").toLowerCase();
  const domein = ip ? host : domeinVan(host), platform = ip ? null : platformVan(host), eigen = ip ? null : MERKEN.find((m) => m.domeinen.some((d) => onder(host, d)));

  if (/[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(ruw)) bij("onzichtbaar", "hoog");
  if (gezag.includes("@")) bij("apenstaart", "hoog", { voor: gezag.slice(0, gezag.lastIndexOf("@")).slice(0, 80), host: uni });
  if (naamRuw.includes("%")) bij("procent", "hoog");
  if (ip) naamRuw !== host && !host.startsWith("[") ? bij("ipverstopt", "hoog", { ip: host }) : bij(eigenNet(host) ? "ipintern" : "ip", "midden", { ip: host });
  else if (/^(?:.*\.)?(?:localhost|local|lan|home|internal|intranet|corp|home\.arpa|localdomain)$/.test(host)) bij("ipintern", "midden", { ip: host });
  if (u.protocol === "http:") bij("http", "midden");
  if (u.port) bij("poort", "midden", { poort: u.port });
  if (ruw.split(/[?#]/)[0].includes("\\")) bij("schuin", "midden");
  if (uni !== host) uni.split(".").some(gemengd) ? bij("alfabet", "hoog", { weergave: uni }) : bij("internationaal", "laag", { weergave: uni });
  if (!ip) {
    if (!eigen) merken(bij, host, uni, domein, platform);
    const kort = [...VERKORTERS].find((v) => onder(host, v)), tld = host.split(".").at(-1);
    if (kort) bij("verkorter", "midden", { dienst: kort });
    if (platform) bij("platform", "laag", { platform });
    if (host.length > 60 || host.split(".").length - domein.split(".").length >= 4) bij("lang", "midden", { domein: leesbaar(domein) });
    if (["zip", "mov"].includes(tld)) bij("bestandsnaam", "midden", { tld }); else if (MISBRUIK.has(tld)) bij("extensie", "laag", { tld });
    const lok = !eigen && uni.split(/[._-]+/).find((d) => LOKWOORDEN.has(d)); if (lok) bij("lokwoord", "laag", { woord: lok });
  }
  const ext = /\.([a-z0-9]+)$/i.exec(u.pathname.split("/").at(-1))?.[1].toLowerCase() ?? "";
  if (["apk", "apks", "xapk", "apkm"].includes(ext)) bij("app", "hoog", { ext });
  else if ("exe msi scr bat cmd vbs jar dmg pkg ps1 hta lnk".split(" ").includes(ext)) bij("programma", "midden", { ext });
  else if (["zip", "rar", "7z", "iso", "img", "tar", "gz"].includes(ext)) bij("archief", "laag", { ext });
  let vraag = (u.search + u.hash).slice(0, 4000); try { vraag = decodeURIComponent(vraag); } catch { /* zoals het er staat */ }
  for (const m of vraag.matchAll(/https?:\/{0,2}([^/?#&\s"'<>]{1,253})/gi)) {
    const h = m[1].toLowerCase().split("@").at(-1).split(":")[0];
    if (h && !onder(h, domein)) { bij("doorsturen", "midden", { host: h.slice(0, 100) }); break; }
  }
  const oordeel = ORDE[Math.max(0, ...b.map((x) => ORDE.indexOf(x.ernst)))];
  // Alles vóór de apenstaart gaat er bij het openen af.
  u.username = ""; u.password = "";
  return { ok: true, invoer: ruw, url: u.href, host: uni, domein: leesbaar(domein), oordeel, bevindingen: b.sort((x, y) => ORDE.indexOf(y.ernst) - ORDE.indexOf(x.ernst)), ...(eigen && !platform ? { officieel: eigen.naam } : {}) };
}
