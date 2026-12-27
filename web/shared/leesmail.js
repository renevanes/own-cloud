/**
 * Lezen voor shared/leesdoc.js wat uit meer bestanden bestaat: een bewaarde e-mail (.eml en .msg van Outlook), een zip en een webpagina.
 * De bijlagen en bestanden erin komen in `m.bestanden` met een functie die de inhoud geeft, zodat je ze ook kunt openen.
 *
 * Een mail is van een ander: er komt alleen tekst uit, en plaatjes die in de mail zelf zitten. Van internet laden we nooit iets.
 */
const MAX_DELEN = 300, MAX_DIEP = 6, MAX_NAMEN = 1000;
const tekens = (b) => Array.from({ length: Math.ceil(b.length / 8192) }, (_, i) => String.fromCharCode(...b.subarray(i * 8192, (i + 1) * 8192))).join("");
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
/** De tekst van bytes. Zonder goede tekentabel: utf-8, en als dat niet klopt de oude West-Europese. */
export function ontcijferTekst(b, tabel) {
  for (const t of [tabel, "utf-8"]) if (t) try { return new TextDecoder(t, { fatal: t === "utf-8" }).decode(b); } catch { /* onbekend of niet goed */ }
  return new TextDecoder("windows-1252").decode(b);
}
const naam = (s, anders) => s.replace(/[\\/:*?"<>|\0-\x1f\x7f]+/g, "_").trim().slice(0, 150) || anders;
const gewoon = (tekst, m) => { for (const r of tekst.replace(/\r\n?/g, "\n").split(/\n{2,}/)) m.erbij("alinea", r.replace(/^\n+|\n+$/g, "")); };
function bestand(m, heet, grootte, haal) { if (m.bestanden.length >= MAX_NAMEN) { m.afgekapt = true; return; } m.blokken.push({ soort: "bestand", naam: heet, grootte, i: m.bestanden.push({ naam: heet, grootte, haal }) - 1 }); }
const regel = (m, kop, t) => { if (t) m.erbij("alinea", [{ t: `${kop}: `, b: true }, { t }]); };
const dag = (d) => (Number.isNaN(+d) ? "" : d.toLocaleString("nl-NL", { dateStyle: "long", timeStyle: "short" }));

// ───────── Een webpagina ─────────

const LATIJN = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const LETTER = { ...Object.fromEntries(LATIJN.map((n, i) => [n, String.fromCharCode(160 + i)])), amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", euro: "€", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", bull: "•", trade: "™", zwnj: "", zwj: "" };
const ontcijfer = (s) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{2,8}));?/gi, (h, x, d, n) => { if (n) return LETTER[n] ?? h; const c = x ? parseInt(x, 16) : Number(d); return c > 0 && c < 0x110000 && !(c >= 0xd800 && c < 0xe000) ? String.fromCodePoint(c) : ""; });
const BLOK = new Set("p div br hr li ul ol table tr td th h1 h2 h3 h4 h5 h6 blockquote pre section article header footer main nav aside address dl dt dd figure figcaption form center".split(" ")), DICHT = new Set(["script", "style", "head", "title", "template", "noscript", "svg", "select"]);
const ZONDER = new Set(["br", "hr", "img", "meta", "link", "input", "wbr", "col", "base"]);

/** De tekst van een webpagina als blokken. Een tabel met tekst in kolommen in een mail is bijna altijd opmaak: die lezen we gewoon van boven naar beneden. */
export function html(bron, m, beelden = new Map()) {
  let al = [], weg = "", kop = 0, punt = false, lijst = 0, href = "", vast = 0; const tel = { b: 0, i: 0, u: 0, s: 0 }, SOORT = { strong: "b", b: "b", em: "i", i: "i", u: "u", ins: "u", s: "s", del: "s", strike: "s" };
  const klaar = () => { const uit = al; al = []; m.erbij(kop ? "kop" : punt ? "punt" : "alinea", uit, kop || Math.max(0, lijst - 1)); punt = false; };
  for (const [, dicht, tag, rest, los] of bron.matchAll(/<!--[\s\S]*?(?:-->|$)|<[?!][^<>]*>|<(\/?)([a-z][\w:-]*)(?![\w:-])((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>|([^<]+|<)/gi)) {
    if (m.vol()) return;
    if (los !== undefined) {
      if (weg) continue; let t = ontcijfer(los); if (!vast) { t = t.replace(/[ \t\r\n\f]+/g, " "); if (!al.length || /\s$/.test(al.at(-1).t)) t = t.replace(/^ /, ""); }
      if (t) al.push({ t, b: tel.b > 0, i: tel.i > 0, u: tel.u > 0, s: tel.s > 0, link: href }); continue;
    }
    if (!tag) continue; const n = tag.toLowerCase(), attr = (a) => { const r = new RegExp(`(?:^|\\s)${a}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(rest); return r ? ontcijfer(r[1] ?? r[2] ?? r[3]) : ""; };
    if (weg) { if (dicht && n === weg) weg = ""; continue; }
    if (DICHT.has(n)) { if (!dicht && !rest.endsWith("/")) weg = n; continue; }
    const st = SOORT[n]; if (st) { tel[st] = Math.max(0, tel[st] + (dicht ? -1 : 1)); continue; }
    if (n === "a") { const h = dicht ? "" : attr("href").trim(); href = /^(https?:|mailto:)/i.test(h) ? h : ""; continue; }
    if (n === "img") { const b = beelden.get(attr("src").replace(/^cid:/i, "")); if (b) { klaar(); m.beeld(b); } continue; }
    if (n === "br") { al.push({ t: "\n" }); continue; }
    if (!BLOK.has(n)) continue; klaar();
    if (n === "ul" || n === "ol") lijst = Math.max(0, Math.min(8, lijst + (dicht ? -1 : 1))); else if (n === "li") punt = !dicht; else if (n === "pre") vast = dicht ? 0 : 1; else if (/^h[1-6]$/.test(n)) kop = dicht ? 0 : Number(n[1]); else if (ZONDER.has(n)) continue;
  }
  klaar();
}
export function webpagina(b, m) { const begin = tekens(b.subarray(0, 2048)), tabel = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(begin)?.[1]; html(ontcijferTekst(b, tabel), m); }

// ───────── Een e-mail (.eml) ─────────

function qp(s, onderstreep = false) { return bytes(s.replace(/=\r?\n/g, "").replace(/_/g, (c) => (onderstreep ? " " : c)).replace(/=([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))); }
function base64(s) { s = s.replace(/[^A-Za-z0-9+/]/g, ""); try { return bytes(atob(s.slice(0, s.length - (s.length % 4 === 1 ? 1 : 0)))); } catch { return new Uint8Array(0); } }
/** "=?UTF-8?B?…?=" in een kopregel. */
const woorden = (s = "") => {
  s = s.slice(0, 20_000);
  if (/[\x80-\xff]/.test(s)) s = ontcijferTekst(bytes(s));
  return s.replace(/(\?=)\s+(?==\?)/g, "$1").replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (_, tabel, soort, t) => ontcijferTekst(/b/i.test(soort) ? base64(t) : qp(t, true), tabel)).trim();
};
/** Een deel van een kopregel zoals charset of filename, ook in stukken (filename*0*=). */
function deelVan(kop, wat) {
  const stukken = [...(kop ?? "").slice(0, 8000).matchAll(/;\s*([\w-]+)(\*\d+)?(\*)?\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)].filter((x) => x[1].toLowerCase() === wat); if (!stukken.length) return "";
  const vol = stukken.some((x) => x[3]), t = stukken.map((x) => (x[4] !== undefined ? x[4].replace(/\\(.)/g, "$1") : x[5].trim())).join(""); if (!vol) return woorden(t);
  const m = /^([\w-]*)'[^']*'([\s\S]*)$/.exec(t); return ontcijferTekst(bytes((m ? m[2] : t).replace(/%([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))), m?.[1]);
}
function ontleed(s) {
  const eind = /\r?\n\r?\n/.exec(s), kop = {}, koppen = s.slice(0, eind ? eind.index : s.length).replace(/\r?\n[ \t]+/g, " ");
  for (const r of koppen.split(/\r?\n/).slice(0, 500)) { const p = r.indexOf(":"); if (p > 0) kop[r.slice(0, p).trim().toLowerCase()] ??= r.slice(p + 1).trim(); }
  const soort = (kop["content-type"] ?? "text/plain").split(";")[0].trim().toLowerCase(); return { kop, soort, lijf: eind ? s.slice(eind.index + eind[0].length) : "" };
}
const inhoud = (d) => { const c = (d.kop["content-transfer-encoding"] ?? "").trim().toLowerCase(); return c === "base64" ? base64(d.lijf) : c === "quoted-printable" ? qp(d.lijf) : bytes(d.lijf); };
const heet = (d) => deelVan(d.kop["content-disposition"], "filename") || deelVan(d.kop["content-type"], "name");

export const isMail = (b) => { const s = tekens(b.subarray(0, 4096)); return /^[\w-]+:[^\n]*\n(?:[ \t][^\n]*\n)*[\w-]+:[^\n]*\n/.test(s) && /^(from|to|subject|date|received|mime-version|return-path|message-id):/im.test(s); };
export function eml(b, m) {
  const uit = { tekst: null, web: null, los: [], beelden: new Map() }; let n = 0;
  const verdeel = (d, diep) => {
    if (diep > MAX_DIEP || ++n > MAX_DELEN) return;
    if (d.soort.startsWith("multipart/")) {
      const grens = deelVan(d.kop["content-type"], "boundary"); if (!grens || grens.length > 100) return;
      const delen = `\n${d.lijf}`.split(new RegExp(`\\r?\\n--${grens.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=--|[ \\t]*\\r?\\n|$)`)).slice(1), op = []; for (const x of delen) { if (x.startsWith("--") || op.length >= MAX_DELEN) break; op.push(ontleed(x.replace(/^[ \t]*\r?\n/, ""))); }
      // Dezelfde tekst in twee vormen: de laatste die we kunnen lezen is de mooiste.
      if (d.soort === "multipart/alternative") { const beste = op.findLast((x) => x.soort === "text/html" || x.soort.startsWith("multipart/")) ?? op.find((x) => x.soort === "text/plain") ?? op[0]; if (beste) verdeel(beste, diep + 1); } else for (const x of op) verdeel(x, diep + 1);
      return;
    }
    const id = (d.kop["content-id"] ?? "").replace(/[<>\s]/g, ""), bijlage = /^\s*attachment/i.test(d.kop["content-disposition"] ?? "");
    if (d.soort.startsWith("image/") && id && !bijlage) { uit.beelden.set(id, inhoud(d)); return; }
    if (!bijlage && !heet(d)) { if (d.soort === "text/html" && !uit.web) { uit.web = d; return; } if (d.soort === "text/plain" && !uit.tekst) { uit.tekst = d; return; } }
    uit.los.push(d);
  };
  const s = tekens(b), d = ontleed(s), k = d.kop; verdeel(d, 0);
  m.erbij("kop", woorden(k.subject) || "Geen onderwerp", 1); regel(m, "Van", woorden(k.from)); regel(m, "Aan", woorden(k.to)); regel(m, "Cc", woorden(k.cc)); regel(m, "Datum", dag(new Date(k.date ?? NaN)));
  const t = uit.web ?? uit.tekst, tekst = t && ontcijferTekst(inhoud(t), deelVan(t.kop["content-type"], "charset"));
  if (uit.web) html(tekst, m, uit.beelden); else if (tekst) gewoon(tekst, m);
  if (uit.los.length) m.erbij("sectie", "Bijlagen");
  for (const x of uit.los) { const data = inhoud(x); bestand(m, naam(heet(x), x.soort === "message/rfc822" ? "bericht.eml" : "bijlage"), data.length, async () => data); }
}

// ───────── Een e-mail uit Outlook (.msg) ─────────

/** `f` is het oude soort bestand vol kleine bestandjes (Oud in leesdoc.js). */
export function msg(f, m) {
  const eigen = (id, map = "") => {
    const breed = f.stroom(`${map}__substg1.0_${id}001F`), smal = breed ? null : f.stroom(`${map}__substg1.0_${id}001E`), t = breed ? new TextDecoder("utf-16le").decode(breed) : smal ? ontcijferTekst(smal) : ""; return t.split("\0")[0].trim();
  };
  const van = eigen("0C1A"), adres = [eigen("5D01"), eigen("0C1F")].find((a) => a.includes("@")) ?? "", vast = f.stroom("__properties_version1.0"); let tijd = 0;
  if (vast) { const v = new DataView(vast.buffer, vast.byteOffset, vast.byteLength); for (let o = 32; o + 16 <= vast.length; o += 16) { const soort = v.getUint32(o, true); if (soort === 0x00390040 || (soort === 0x0e060040 && !tijd)) tijd = Number(v.getBigUint64(o + 8, true) / 10000n) - 11644473600000; } }
  m.erbij("kop", eigen("0037") || "Geen onderwerp", 1); regel(m, "Van", adres && !van.includes(adres) ? `${van} <${adres}>`.trim() : van); regel(m, "Aan", eigen("0E04")); regel(m, "Cc", eigen("0E03")); if (tijd > 0) regel(m, "Datum", dag(new Date(tijd)));
  const los = [], beelden = new Map(), mappen = [...new Set([...f.paden.keys()].map((p) => /^__attach_version1\.0_#[^/]+\//.exec(p)?.[0]).filter(Boolean))].sort();
  for (const map of mappen) { const data = f.stroom(`${map}__substg1.0_37010102`); if (!data) continue; const id = eigen("3712", map); if (id) beelden.set(id, data); los.push([naam(eigen("3707", map) || eigen("3704", map), "bijlage"), data, id]); }
  const web = f.stroom("__substg1.0_10130102"), webTekst = web ? ontcijferTekst(web, /charset\s*=\s*["']?([\w-]+)/i.exec(tekens(web.subarray(0, 2048)))?.[1]) : eigen("1013"); if (webTekst) html(webTekst, m, beelden); else gewoon(eigen("1000"), m);
  const rest = los.filter(([, , id]) => !id || !webTekst.includes(`cid:${id}`)); if (rest.length) m.erbij("sectie", "Bijlagen"); for (const [n, data] of rest) bestand(m, n, data.length, async () => data);
}

// ───────── Een zip ─────────

export function zipLijst(zip, m) {
  const namen = [...zip.delen.keys()].filter((n) => !/^__MACOSX\/|(^|\/)(\.DS_Store|Thumbs\.db)$/.test(n)).sort((a, b) => a.localeCompare(b, "nl", { numeric: true }));
  for (const n of namen) bestand(m, n, zip.delen.get(n).grootte, () => zip.bytes(n));
}
