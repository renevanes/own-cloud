// taal: niet vertalen. De Nederlandse namen van functies staan hier naast de Engelse.
/**
 * Formules in een rekenblad uitrekenen. Alleen wat veel voorkomt; kent hij iets niet, dan zegt hij dat (Onbekend) en blijft de
 * oude uitkomst staan tot Excel of LibreOffice hem uitrekent. In het bestand staan formules in het Engels met komma's; op het
 * scherm mag het ook in het Nederlands met puntkomma's.
 */
export class Onbekend extends Error {}
/** Een fout zoals in Excel: #DEEL/0! en dergelijke. */
export class Fout { constructor(code) { this.code = code; } toString() { return this.code; } }
const FOUT = { deel: new Fout("#DIV/0!"), waarde: new Fout("#VALUE!"), verwijzing: new Fout("#REF!"), getal: new Fout("#NUM!"), leeg: new Fout("#N/A") };

const NL = { SOM: "SUM", GEMIDDELDE: "AVERAGE", AANTAL: "COUNT", AANTALARG: "COUNTA", ALS: "IF", "AANTAL.ALS": "COUNTIF", "SOM.ALS": "SUMIF", AFRONDEN: "ROUND", "AFRONDEN.NAAR.BOVEN": "ROUNDUP", "AFRONDEN.NAAR.BENEDEN": "ROUNDDOWN",
  EN: "AND", OF: "OR", NIET: "NOT", "ALS.FOUT": "IFERROR", INTEGER: "INT", REST: "MOD", WORTEL: "SQRT", MACHT: "POWER", MEDIAAN: "MEDIAN", PRODUCT: "PRODUCT", VANDAAG: "TODAY", NU: "NOW", JAAR: "YEAR", MAAND: "MONTH", DAG: "DAY", DATUM: "DATE",
  LINKS: "LEFT", RECHTS: "RIGHT", DEEL: "MID", LENGTE: "LEN", HOOFDLETTERS: "UPPER", "KLEINE.LETTERS": "LOWER", "TEKST.SAMENVOEGEN": "CONCATENATE", "SPATIES.WISSEN": "TRIM", "VERT.ZOEKEN": "VLOOKUP", "AANTAL.LEGE.CELLEN": "COUNTBLANK" };
const EN = Object.fromEntries(Object.entries(NL).map(([a, b]) => [b, a]));
const KOLOM_MAX = 16384, RIJ_MAX = 1048576;

export const kolomNaam = (n) => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
export const kolomNr = (s) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// ───────── Lezen ─────────
const STUK = /\s+|"(?:[^"]|"")*"|#(?:DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|NULL!)|(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!|\$?[A-Za-z]{1,3}\$?\d{1,7}(?![\p{L}\p{N}_.(])|[\p{L}_][\p{L}\p{N}_.]*|\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?|\.\d+|<>|<=|>=|[-+*/^&=<>%():;,{}]/uy;
function stukken(f, decimaal = ".") {
  const uit = []; STUK.lastIndex = 0;
  while (STUK.lastIndex < f.length) {
    const at = STUK.lastIndex, m = STUK.exec(f); if (!m) throw new Onbekend(f.slice(at, at + 1));
    let t = m[0];
    // "1,2" is in een Nederlandse formule een getal, in het bestand zijn het er twee.
    if (decimaal === "." && /^\d+,\d/.test(t)) { t = /^\d+/.exec(t)[0]; STUK.lastIndex = at + t.length; }
    uit.push(t);
  }
  return uit;
}
/** Wat iemand typt (Nederlands of Engels) naar hoe het in het bestand hoort. */
export function naarBestand(f, nl = true) {
  return stukken(f, nl ? "," : ".").map((t, i, a) => {
    if (/^["']/.test(t)) return t;
    if (nl && t === ";") return ",";
    if (nl && /^\d+,\d/.test(t)) return t.replace(",", ".");
    const w = t.toUpperCase();
    if (/^\$?[A-Z]{1,3}\$?\d+$/.test(w)) return w;
    if (a[i + 1] === "(") return NL[w] ?? w;
    return { WAAR: "TRUE", ONWAAR: "FALSE" }[w] ?? t;
  }).join("");
}
export function naarScherm(f, nl = true) {
  if (!nl) return f;
  try { return stukken(f).map((t, i, a) => (/^["']/.test(t) ? t : t === "," ? ";" : /^\d*\.\d/.test(t) ? t.replace(".", ",") : a[i + 1] === "(" ? EN[t.toUpperCase()] ?? t : { TRUE: "WAAR", FALSE: "ONWAAR" }[t] ?? t)).join(""); } catch { return f; }
}
const PLEK = /"(?:[^"]|"")*"|((?:'(?:[^']|'')+'|[\p{L}\p{N}_.\\\[\]]+(?::[\p{L}\p{N}_.\\]+)?)!)?(?:(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7}))?|(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})|(\$?)(\d{1,7}):(\$?)(\d{1,7}))(?![\p{L}\p{N}_.(!])|\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[\p{L}\p{N}_.\\$]+|[^]/gu;
/**
 * Loopt alle verwijzingen in een formule langs en laat de rest letter voor letter staan. `pas(blad, van, tot)` krijgt het blad (undefined = het
 * eigen blad) en twee hoeken { r, k, vr, vk } (vr/vk: staat er een $ voor; r of k is null bij een hele kolom of rij; tot = null bij één cel).
 * Het geeft de nieuwe [van, tot] terug, of null als er niets van over is.
 */
export function verwijzingen(f, pas) {
  return f.replace(PLEK, (heel, voor, ...g) => {
    const [d1, k1, e1, r1, d2, k2, e2, r2, da, ka, db, kb, ra, na, rb, nb] = g;
    const van = k1 ? { r: r1 - 1, k: kolomNr(k1), vr: e1, vk: d1 } : ka ? { r: null, k: kolomNr(ka), vk: da } : na ? { r: na - 1, k: null, vr: ra } : null; if (!van) return heel;
    const tot = k2 ? { r: r2 - 1, k: kolomNr(k2), vr: e2, vk: d2 } : kb ? { r: null, k: kolomNr(kb), vk: db } : nb ? { r: nb - 1, k: null, vr: rb } : null;
    if (Math.max(van.k ?? 0, tot?.k ?? 0) >= KOLOM_MAX || Math.min(van.r ?? 0, tot?.r ?? 0) < 0) return heel; // een naam die op een cel lijkt
    const uit = pas(voor?.slice(0, -1).replace(/^'|'$/g, "").replaceAll("''", "'"), van, tot); if (!uit) return "#REF!";
    const t = (c) => (c.k === null ? "" : c.vk + kolomNaam(c.k)) + (c.r === null ? "" : c.vr + (c.r + 1));
    return (voor ?? "") + t(uit[0]) + (uit[1] ? `:${t(uit[1])}` : "");
  });
}
/** Een gedeelde formule opgeschoven naar een andere cel: verwijzingen zonder $ schuiven mee. */
export function schuif(f, dr, dk) {
  const mee = (c) => c && { ...c, r: c.r === null || c.vr ? c.r : c.r + dr, k: c.k === null || c.vk ? c.k : c.k + dk }, mis = (c) => c && (c.r < 0 || c.r >= RIJ_MAX || c.k < 0 || c.k >= KOLOM_MAX);
  return verwijzingen(f, (_, van, tot) => { const a = mee(van), b = mee(tot); return mis(a) || mis(b) ? null : [a, b]; });
}

// ───────── Ontleden ─────────
function ontleed(f) {
  const s = stukken(f).filter((t) => t.trim()); let i = 0;
  const neem = (t) => { if (s[i] !== t) throw new Onbekend(s[i] ?? "einde"); i++; };
  const keten = (volgende, ops) => { let l = volgende(); while (ops.includes(s[i])) { const op = s[i++]; l = { op, l, r: volgende() }; } return l; };
  const vergelijk = () => keten(plakken, ["=", "<>", "<", ">", "<=", ">="]), plakken = () => keten(som, ["&"]), som = () => keten(maal, ["+", "-"]), maal = () => keten(macht, ["*", "/"]), macht = () => keten(teken, ["^"]);
  const teken = () => { if (s[i] === "-" || s[i] === "+") { const op = s[i++]; return { min: op === "-", x: teken() }; } let x = basis(); while (s[i] === "%") { i++; x = { op: "/", l: x, r: { v: 100 } }; } return x; };
  const cel = (t, blad) => { const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(t); return m && { blad, k: kolomNr(m[1]), r: Number(m[2]) - 1 }; };
  function basis() {
    let t = s[i++]; if (t === undefined) throw new Onbekend("einde");
    if (t === "(") { const x = vergelijk(); neem(")"); return x; }
    if (t[0] === '"') return { v: t.slice(1, -1).replaceAll('""', '"') };
    if (/^[\d.]/.test(t)) return { v: Number(t) };
    if (t[0] === "#") return { v: new Fout(t) };
    let blad; if (t.endsWith("!")) { blad = t.slice(0, -1).replace(/^'|'$/g, "").replaceAll("''", "'"); t = s[i++] ?? ""; }
    const a = cel(t, blad);
    if (a) { if (s[i] !== ":") return { cel: a }; i++; const b = cel(s[i++] ?? "", blad); if (!b) throw new Onbekend(":"); return { van: a, tot: b }; }
    const w = t.toUpperCase();
    if (blad === undefined && (w === "TRUE" || w === "FALSE") && s[i] !== "(") return { v: w === "TRUE" };
    if (blad !== undefined || s[i] !== "(") throw new Onbekend(t); // een naam van een gebied, een hele kolom
    i++; const args = []; if (s[i] !== ")") for (;;) { args.push(s[i] === "," || s[i] === ")" ? { v: null } : vergelijk()); if (s[i] !== ",") break; i++; } neem(")");
    return { fn: w, args };
  }
  const uit = vergelijk(); if (i < s.length) throw new Onbekend(s[i]); return uit;
}

// ───────── Rekenen ─────────
const DAG = 864e5, NUL = Date.UTC(1899, 11, 30);
export const naarDatum = (n) => new Date(NUL + Math.round(n * DAG)), vanDatum = (ms) => (ms - NUL) / DAG;
class Klap extends Error { constructor(fout) { super(fout.code); this.fout = fout; } }
const mis = (f) => { throw new Klap(f); };
const getal = (v) => { if (v instanceof Fout) mis(v); if (v === null || v === "") return v === null ? 0 : mis(FOUT.waarde); if (typeof v === "boolean") return Number(v); if (typeof v === "number") return v; const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) ? n : mis(FOUT.waarde); };
const tekst = (v) => { if (v instanceof Fout) mis(v); return v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v); };
const waar = (v) => { if (v instanceof Fout) mis(v); if (typeof v === "string") return /^(true|false)$/i.test(v) ? /^t/i.test(v) : mis(FOUT.waarde); return !!v; };
const netjes = (n) => (Number.isFinite(n) ? Number(n.toPrecision(15)) : mis(FOUT.getal));
const orde = (v) => (typeof v === "number" || v === null ? 0 : typeof v === "string" ? 1 : 2);
function vergelijkWaarde(a, b) { for (const v of [a, b]) if (v instanceof Fout) mis(v); if (a === null && typeof b === "string") a = ""; if (b === null && typeof a === "string") b = ""; if (orde(a) !== orde(b)) return orde(a) - orde(b); if (typeof a === "string") { a = a.toLowerCase(); b = b.toLowerCase(); } return a === b || (a ?? 0) === (b ?? 0) ? 0 : (a ?? 0) < (b ?? 0) ? -1 : 1; }
function rond(n, d, hoe) { const m = 10 ** Math.trunc(d), x = Math.abs(n) * m, e = Number(x.toPrecision(15)); return (Math.sign(n) * (hoe === "op" ? Math.ceil(e) : hoe === "neer" ? Math.floor(e) : Math.floor(e + 0.5))) / m; }
/** Voorwaarde van COUNTIF en SUMIF: ">10", "appel", "app*". */
function voorwaarde(c) {
  const m = typeof c === "string" ? /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(c) : null, op = m?.[1] ?? "=", rest = m ? m[2] : c, n = m && rest.trim() !== "" ? Number(rest.replace(",", ".")) : NaN, doel = Number.isFinite(n) ? n : rest;
  if (typeof doel === "string" && /[*?]/.test(doel) && ["=", "<>"].includes(op)) { const r = new RegExp(`^${doel.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`, "is"); return (v) => (typeof v === "string" && r.test(v)) === (op === "="); }
  return (v) => { if (v instanceof Fout) return false; if (op === "<>") return orde(v) !== orde(doel) || vergelijkWaarde(v, doel) !== 0; if (v === null || orde(v) !== orde(doel)) return false; const d = vergelijkWaarde(v, doel); return { "=": d === 0, "<": d < 0, ">": d > 0, "<=": d <= 0, ">=": d >= 0 }[op]; };
}

/**
 * Rekent één formule uit. `haal(blad, rij, kolom)` geeft de waarde van een cel (getal, tekst, waar/onwaar, null of Fout),
 * `nu` het tijdstip voor TODAY. Gooit Onbekend als er iets in staat wat we niet kennen.
 */
export function reken(formule, haal, nu = Date.now()) {
  const gebied = (n) => {
    const a = n.cel ?? n.van, b = n.cel ?? n.tot, r0 = Math.min(a.r, b.r), r1 = Math.max(a.r, b.r), k0 = Math.min(a.k, b.k), k1 = Math.max(a.k, b.k), rijen = [];
    if ((r1 - r0 + 1) * (k1 - k0 + 1) > 200_000) throw new Onbekend("groot gebied");
    for (let r = r0; r <= r1; r++) { const rij = []; for (let k = k0; k <= k1; k++) rij.push(haal(a.blad, r, k)); rijen.push(rij); }
    return rijen;
  };
  const isGebied = (n) => !!(n.cel || n.van);
  const cellen = (n) => (isGebied(n) ? gebied(n).flat() : [doe(n)]);
  /** De getallen voor SUM en vrienden: in een gebied telt tekst niet mee. */
  const getallen = (args) => args.flatMap((n) => (isGebied(n) ? gebied(n).flat().filter((v) => { if (v instanceof Fout) mis(v); return typeof v === "number"; }) : [getal(doe(n))]));
  const lokaal = () => { const d = new Date(nu); return vanDatum(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds())); };
  const FN = {
    SUM: (a) => getallen(a).reduce((x, y) => x + y, 0), PRODUCT: (a) => getallen(a).reduce((x, y) => x * y, 1),
    AVERAGE: (a) => { const g = getallen(a); return g.length ? g.reduce((x, y) => x + y, 0) / g.length : mis(FOUT.deel); },
    MIN: (a) => { const g = getallen(a); return g.length ? g.reduce((x, y) => Math.min(x, y)) : 0; }, MAX: (a) => { const g = getallen(a); return g.length ? g.reduce((x, y) => Math.max(x, y)) : 0; },
    MEDIAN: (a) => { const g = getallen(a).sort((x, y) => x - y), m = g.length >> 1; return !g.length ? mis(FOUT.getal) : g.length % 2 ? g[m] : (g[m - 1] + g[m]) / 2; },
    COUNT: (a) => a.flatMap(cellen).filter((v) => typeof v === "number").length, COUNTA: (a) => a.flatMap(cellen).filter((v) => v !== null).length, COUNTBLANK: (a) => a.flatMap(cellen).filter((v) => v === null || v === "").length,
    COUNTIF: ([g, c]) => { const ok = voorwaarde(doe(c)); return cellen(g).filter(ok).length; },
    SUMIF: ([g, c, s]) => { const ok = voorwaarde(doe(c)), a = cellen(g), b = s ? cellen(s) : a; return a.reduce((t, v, i) => (ok(v) && typeof b[i] === "number" ? t + b[i] : t), 0); },
    IF: ([c, a, b]) => (waar(doe(c)) ? (a ? doe(a) ?? 0 : true) : b ? doe(b) ?? 0 : false),
    IFERROR: ([a, b]) => { try { const v = doe(a); if (!(v instanceof Fout)) return v ?? 0; } catch (e) { if (!(e instanceof Klap)) throw e; } return doe(b) ?? 0; },
    AND: (a) => a.flatMap(cellen).filter((v) => v !== null).every(waar), OR: (a) => a.flatMap(cellen).filter((v) => v !== null).some(waar), NOT: ([a]) => !waar(doe(a)),
    ROUND: ([a, d]) => rond(getal(doe(a)), getal(d ? doe(d) : 0)), ROUNDUP: ([a, d]) => rond(getal(doe(a)), getal(d ? doe(d) : 0), "op"), ROUNDDOWN: ([a, d]) => rond(getal(doe(a)), getal(d ? doe(d) : 0), "neer"),
    INT: ([a]) => Math.floor(getal(doe(a))), ABS: ([a]) => Math.abs(getal(doe(a))), MOD: ([a, b]) => { const d = getal(doe(b)), n = getal(doe(a)); return d ? n - d * Math.floor(n / d) : mis(FOUT.deel); },
    SQRT: ([a]) => { const n = getal(doe(a)); return n < 0 ? mis(FOUT.getal) : Math.sqrt(n); }, POWER: ([a, b]) => getal(doe(a)) ** getal(doe(b)), PI: () => Math.PI,
    TODAY: () => Math.floor(lokaal()), NOW: lokaal, YEAR: ([a]) => naarDatum(getal(doe(a))).getUTCFullYear(), MONTH: ([a]) => naarDatum(getal(doe(a))).getUTCMonth() + 1, DAY: ([a]) => naarDatum(getal(doe(a))).getUTCDate(),
    DATE: ([j, m, d]) => vanDatum(Date.UTC(getal(doe(j)), getal(doe(m)) - 1, getal(doe(d)))),
    LEN: ([a]) => tekst(doe(a)).length, UPPER: ([a]) => tekst(doe(a)).toUpperCase(), LOWER: ([a]) => tekst(doe(a)).toLowerCase(), TRIM: ([a]) => tekst(doe(a)).trim().replace(/ +/g, " "),
    LEFT: ([a, n]) => tekst(doe(a)).slice(0, n ? getal(doe(n)) : 1), RIGHT: ([a, n]) => { const t = tekst(doe(a)), l = n ? getal(doe(n)) : 1; return l ? t.slice(-l) : ""; }, MID: ([a, b, n]) => { const p = getal(doe(b)) - 1; return tekst(doe(a)).slice(p, p + getal(doe(n))); },
    CONCATENATE: (a) => a.map((x) => tekst(doe(x))).join(""), CONCAT: (a) => a.flatMap(cellen).map(tekst).join(""),
    VLOOKUP: ([w, g, k, bij]) => {
      if (!isGebied(g)) return mis(FOUT.waarde);
      const zoek = doe(w), rijen = gebied(g), kol = getal(doe(k)) - 1, ongeveer = bij ? waar(doe(bij)) : true; let raak;
      if (kol < 0 || kol >= (rijen[0]?.length ?? 0)) return mis(FOUT.verwijzing);
      if (ongeveer) { for (const r of rijen) if (r[0] !== null && orde(r[0]) === orde(zoek)) { if (vergelijkWaarde(r[0], zoek) > 0) break; raak = r; } } else raak = rijen.find((r) => r[0] !== null && orde(r[0]) === orde(zoek) && vergelijkWaarde(r[0], zoek) === 0);
      return raak ? raak[kol] ?? 0 : mis(FOUT.leeg);
    },
  };
  if (formule === null) return Object.keys(FN);
  function doe(n) {
    if ("v" in n) return n.v;
    if (n.cel) return haal(n.cel.blad, n.cel.r, n.cel.k);
    if (n.van) throw new Onbekend("gebied"); // een gebied waar één waarde hoort
    if (n.x) { const x = getal(doe(n.x)); return n.min ? -x : x; }
    if (n.fn) { if (!Object.hasOwn(FN, n.fn)) throw new Onbekend(n.fn); return FN[n.fn](n.args); }
    const l = doe(n.l), r = doe(n.r);
    if (n.op === "&") return tekst(l) + tekst(r);
    if ("=<>".includes(n.op[0])) { const d = vergelijkWaarde(l, r); return { "=": d === 0, "<>": d !== 0, "<": d < 0, ">": d > 0, "<=": d <= 0, ">=": d >= 0 }[n.op]; }
    const a = getal(l), b = getal(r);
    return n.op === "+" ? a + b : n.op === "-" ? a - b : n.op === "*" ? a * b : n.op === "/" ? (b ? a / b : mis(FOUT.deel)) : a ** b;
  }
  try { const v = doe(ontleed(formule)); return v === null ? 0 : typeof v === "number" ? netjes(v) : v; }
  catch (e) { if (e instanceof Klap) return e.fout; if (e instanceof RangeError || e instanceof TypeError) throw new Onbekend(e.message); throw e; }
}
const BEKEND = new Set(reken(null));
/** Klopt een formule en kennen we alles erin? Een kapotte formule maakt het hele bestand onleesbaar voor Excel. */
export function controleer(f) {
  const loop = (n) => { if (!n || typeof n !== "object" || n instanceof Fout) return; if (n.fn && !BEKEND.has(n.fn)) throw new Onbekend(n.fn); for (const x of [n.l, n.r, n.x, ...(n.args ?? [])]) loop(x); };
  loop(ontleed(f));
}
