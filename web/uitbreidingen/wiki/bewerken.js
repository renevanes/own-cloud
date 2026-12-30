import { CODE, DIEPST, isLijst, leesRegel, leesStukjes, leesVakken, LOS, schrijfRegel, stukjesVan, zonderTekst } from "/shared/wikitekst.js";

/**
 * Wat er met de regels van een pagina gebeurt als je typt, plakt of een knop gebruikt. Rekent alleen, zonder scherm (test/wikibewerken.test.ts). Een plek is
 * { r: regel, o: hoeveel tekens ervoor }: een teken is een letter zoals je hem ziet, een los ding telt als één, en de rand tussen twee vakken van een tabel ook.
 * Elke bewerking krijgt de regels en geeft { regels, van, tot } terug, met waar de cursor hoort te staan.
 */
const RAND = "\u001f", LEGE_RIJ = (n) => `|${Array(n).fill("  ").join("|")}|`;
export const open = (regel) => { const b = leesRegel(regel); return { b, s: b.soort === "rij" ? leesVakken(regel).flatMap((c, i) => [...(i ? [{ t: RAND, m: 0, l: "", rand: true }] : []), ...leesStukjes(c.s, true)]) : stukjesVan(regel, b) }; };
/** De stukjes per vak van een tabel. */
const perVak = (s) => { const uit = [[]]; for (const x of s) if (x.rand) uit.push([]); else uit.at(-1).push(x); return uit; };
export const dicht = ({ b, s }) => schrijfRegel(b, b.soort === "rij" ? perVak(s) : s.filter((x) => !x.rand));
const lang = (s) => s.reduce((n, x) => n + x.t.length, 0);
export const lengte = (regel) => lang(open(regel).s);
function snij(s, van, tot = Infinity) {
  const uit = []; let n = 0;
  for (const x of s) { const a = Math.max(0, van - n), b = Math.min(x.t.length, tot - n); n += x.t.length; if (b > a) uit.push(a || b < x.t.length ? { ...x, t: x.t.slice(a, b) } : x); }
  return uit;
}
const TEKST = { soort: "tekst", vak: "", diep: 0 }, letters = (t, m = 0, l = "") => (t ? [{ t, m, l }] : []);
const plek = (r, o = 0) => ({ r, o }), klaar = (regels, van, tot = van) => ({ regels, van, tot });
const wissel = (regels, r, n, ...erin) => { const uit = regels.slice(); uit.splice(r, n, ...erin); return uit; };
export const eerder = (a, b) => a.r - b.r || a.o - b.o;
const isLeeg = (regel) => { const { b, s } = open(regel); return !zonderTekst(b.soort) && !s.some((x) => !x.rand); };
/** In welk vak van een tabelrij een plek zit, en waar dat vak begint en eindigt. */
export function vakBij(regel, o) {
  const alle = perVak(open(regel).s); let van = 0;
  for (let k = 0; k < alle.length; k++) { const n = lang(alle[k]); if (o <= van + n || k === alle.length - 1) return { k, van, tot: van + n, aantal: alle.length }; van += n + 1; }
}
const beginVak = (regel, k) => { const alle = perVak(open(regel).s); return alle.slice(0, Math.min(k, alle.length - 1)).reduce((n, c) => n + lang(c) + 1, 0); };

// ───────── Weghalen en erbij zetten ─────────

/** Alles tussen twee plekken weg. Van een tabel verdwijnt alleen wat erin staat, de vakken blijven. */
export function weg(regels, van, tot) {
  if (eerder(van, tot) > 0) [van, tot] = [tot, van];
  const a = open(regels[van.r]), z = open(regels[tot.r]), randen = (s) => s.filter((x) => x.rand);
  if (van.r === tot.r) return klaar(wissel(regels, van.r, 1, dicht({ b: a.b, s: [...snij(a.s, 0, van.o), ...randen(snij(a.s, van.o, tot.o)), ...snij(a.s, tot.o)] })), van);
  const voor = snij(a.s, 0, van.o), na = snij(z.s, tot.o), n = tot.r - van.r + 1;
  if (a.b.soort === "rij" || z.b.soort === "rij") {
    // Is een tabel helemaal gekozen, dan gaat hij weg. Anders blijven zijn rijen en vakken, en verdwijnt wat erin staat.
    const ta = tabelBij(regels, van.r), tz = tabelBij(regels, tot.r), vol = tot.o === lang(z.s), leegt = (r1, r2) => regels.slice(r1, r2 + 1).map((t, i) => { const x = open(t), r = r1 + i, v = r === van.r ? van.o : 0, t2 = r === tot.r ? tot.o : lang(x.s); return dicht({ b: x.b, s: [...snij(x.s, 0, v), ...randen(snij(x.s, v, t2)), ...snij(x.s, t2)] }); });
    let boven, onder = []; if (ta && ta.van === tz?.van) boven = van.r === ta.van && !van.o && tot.r === ta.tot && vol ? [] : leegt(van.r, tot.r);
    else { boven = ta ? (van.r === ta.van && !van.o ? [] : leegt(van.r, ta.tot)) : zonderTekst(a.b.soort) ? [] : [dicht({ b: a.b, s: voor })]; onder = tz ? (tot.r === tz.tot && vol ? [] : leegt(tz.van, tot.r)) : zonderTekst(z.b.soort) ? [regels[tot.r]] : [dicht({ b: z.b, s: na })]; }
    return klaar(wissel(regels, van.r, n, ...(boven.length || onder.length ? [...boven, ...onder] : [""])), boven.length ? van : plek(van.r));
  }
  if (zonderTekst(z.b.soort)) return zonderTekst(a.b.soort) ? klaar(wissel(regels, van.r, n - 1), plek(van.r)) : klaar(wissel(regels, van.r, n, dicht({ b: a.b, s: voor }), regels[tot.r]), van);
  // Stond er vooraan niets meer, dan blijft de tweede wat hij was: een kop blijft een kop.
  const b = zonderTekst(a.b.soort) || (!voor.length && a.b.soort === "tekst") ? z.b : a.b;
  return klaar(wissel(regels, van.r, n, dicht({ b, s: [...voor, ...na] })), plek(van.r, lang(voor)));
}

/** Gewone letters op een plek, met deze opmaak. */
export function typ(regels, p, t, m = 0, l = "") {
  const x = open(regels[p.r]); if (zonderTekst(x.b.soort)) return klaar(wissel(regels, p.r + 1, 0, dicht({ b: TEKST, s: letters(t, m, l) })), plek(p.r + 1, t.length));
  return klaar(wissel(regels, p.r, 1, dicht({ b: x.b, s: [...snij(x.s, 0, p.o), ...letters(t, x.b.soort === "code" ? 0 : m, l), ...snij(x.s, p.o)] })), plek(p.r, p.o + t.length));
}
/** Eén los ding, bijvoorbeeld een verwijzing. */
export function zetLos(regels, p, bron) { const x = open(regels[p.r]); if (zonderTekst(x.b.soort) || x.b.soort === "code") return zetRegels(regels, plek(p.r, 0), [bron]); return klaar(wissel(regels, p.r, 1, dicht({ b: x.b, s: [...snij(x.s, 0, p.o), { t: LOS, m: 0, l: "", b: bron }, ...snij(x.s, p.o)] })), plek(p.r, p.o + 1)); }

/** Hele regels erbij (plakken, een tabel, een foto). In een tabel of in code komt alleen de tekst ervan. */
export function zetRegels(regels, p, erin) {
  if (!erin.length) return klaar(regels, p);
  const x = open(regels[p.r]), stukken = erin.map(open);
  if (x.b.soort === "rij") { const s = stukken.flatMap((y, i) => [...(i ? letters(" ") : []), ...y.s.map((z) => (z.rand ? { t: " ", m: 0, l: "" } : z))]); return klaar(wissel(regels, p.r, 1, dicht({ b: x.b, s: [...snij(x.s, 0, p.o), ...s, ...snij(x.s, p.o)] })), plek(p.r, p.o + lang(s))); }
  const voor = snij(x.s, 0, p.o), na = snij(x.s, p.o);
  if (x.b.soort === "code") {
    const kaal = stukken.map((y) => y.s.map((z) => (z.b ? "" : z.rand ? "\u0020" : z.t)).join("")); kaal[0] = voor.map((z) => z.t).join("") + kaal[0]; const o = kaal.at(-1).length; kaal[kaal.length - 1] += na.map((z) => z.t).join("");
    return klaar(wissel(regels, p.r, 1, ...kaal.map((t) => `\t${t}`)), plek(p.r + kaal.length - 1, o));
  }
  if (zonderTekst(x.b.soort)) return klaar(wissel(regels, p.r + 1, 0, ...erin), plek(p.r + erin.length, lang(stukken.at(-1).s)));
  const gewoon = (y) => y.b.soort === "tekst" && !y.b.vak;
  if (stukken.length === 1 && gewoon(stukken[0])) return klaar(wissel(regels, p.r, 1, dicht({ b: x.b, s: [...voor, ...stukken[0].s, ...na] })), plek(p.r, lang(voor) + lang(stukken[0].s)));
  const uit = erin.slice(); let bij = 0;
  if (voor.length) { if (gewoon(stukken[0])) uit[0] = dicht({ b: x.b, s: [...voor, ...stukken[0].s] }); else { uit.unshift(dicht({ b: x.b, s: voor })); bij = 1; } }
  const laatst = stukken.at(-1), r = p.r + uit.length - 1; let o = lang(laatst.s) + (stukken.length === 1 && !bij && voor.length ? lang(voor) : 0);
  if (na.length) { if (zonderTekst(laatst.b.soort) || laatst.b.soort === "rij" || laatst.b.soort === "code") uit.push(dicht({ b: x.b, s: na })); else uit[uit.length - 1] = dicht({ b: laatst.b, s: [...open(uit.at(-1)).s, ...na] }); }
  // Onder een foto, lijn of tabel hoort altijd een regel te staan waar je verder kunt typen.
  else if ((zonderTekst(laatst.b.soort) || laatst.b.soort === "rij") && p.r === regels.length - 1) uit.push("");
  if (zonderTekst(laatst.b.soort)) o = 0;
  return klaar(wissel(regels, p.r, 1, ...uit), plek(r, o));
}

// ───────── Enter en Backspace ─────────

/** `zacht` = Shift en Enter: verder op een nieuwe regel, zonder nieuw punt in de lijst. */
export function enter(regels, p, zacht = false) {
  const x = open(regels[p.r]), { b } = x, leeg = !x.s.some((y) => !y.rand);
  if (zonderTekst(b.soort)) return klaar(wissel(regels, p.r + 1, 0, ""), plek(p.r + 1));
  if (b.soort === "rij") {
    const { k, aantal } = vakBij(regels[p.r], p.o), volgt = regels[p.r + 1], nog = volgt !== undefined && open(volgt).b.soort === "rij";
    if (nog) return klaar(regels, plek(p.r + 1, beginVak(volgt, k)));
    if (leeg && !b.kop) return klaar(wissel(regels, p.r, 1, ""), plek(p.r));
    return klaar(wissel(regels, p.r + 1, 0, LEGE_RIJ(aantal)), plek(p.r + 1, beginVak(LEGE_RIJ(aantal), k)));
  }
  const voor = snij(x.s, 0, p.o), na = snij(x.s, p.o), splits = (b2) => klaar(wissel(regels, p.r, 1, dicht({ b, s: voor }), dicht({ b: b2, s: na })), plek(p.r + 1)), wordt = (b2) => klaar(wissel(regels, p.r, 1, dicht({ b: b2, s: x.s })), plek(p.r));
  if (b.soort === "code") return leeg && p.r > 0 && open(regels[p.r - 1]).b.soort === "code" ? wordt(TEKST) : splits(b);
  if (b.soort === "tekst" && !b.vak && x.s.length === 1 && x.s[0].t === "---" && p.o === 3) return klaar(wissel(regels, p.r, 1, "---", ""), plek(p.r + 1));
  if (leeg && isLijst(b.soort)) return wordt(b.diep ? { ...b, diep: b.diep - 1 } : { ...TEKST, vak: b.vak });
  if (leeg && b.vak) return wordt(TEKST);
  if (/^kop/.test(b.soort)) return p.o === 0 && !leeg ? klaar(wissel(regels, p.r, 0, dicht({ b: { ...TEKST, vak: b.vak }, s: [] })), plek(p.r + 1)) : splits({ ...TEKST, vak: b.vak });
  return splits(zacht ? { ...TEKST, vak: b.vak } : { ...b, aan: false });
}

/** Backspace aan het begin van een regel. `kies` = een foto of lijn die eerst gekozen wordt; nog eens en hij is weg. */
export function terug(regels, r) {
  const x = open(regels[r]), { b } = x, wordt = (b2) => klaar(wissel(regels, r, 1, dicht({ b: b2, s: x.s })), plek(r)), boven = r > 0 ? open(regels[r - 1]) : null;
  if (isLijst(b.soort)) return wordt(b.diep ? { ...b, diep: b.diep - 1 } : { ...TEKST, vak: b.vak });
  if (/^kop/.test(b.soort)) return wordt({ ...TEKST, vak: b.vak });
  if (b.soort === "code" && boven?.b.soort !== "code") return wordt(TEKST);
  if (b.soort === "rij") return isLeeg(regels[r]) && boven?.b.soort !== "rij" && (regels[r + 1] === undefined || open(regels[r + 1]).b.soort !== "rij") ? klaar(wissel(regels, r, 1, ""), plek(r)) : klaar(regels, plek(r));
  if (b.vak && boven?.b.vak !== b.vak) return wordt({ ...b, vak: "" });
  if (!boven) return klaar(regels, plek(r));
  const leeg = !x.s.length, zonder = leeg ? wissel(regels, r, 1) : regels;
  if (zonderTekst(boven.b.soort)) return { ...klaar(zonder, plek(r - 1)), kies: true };
  if (boven.b.soort === "rij") return klaar(zonder, plek(r - 1, lang(boven.s)));
  return weg(regels, plek(r - 1, lang(boven.s)), plek(r));
}
/** Delete aan het eind van een regel. */
export function vooruit(regels, r) {
  const hier = plek(r, lengte(regels[r])), na = regels[r + 1]; if (na === undefined) return klaar(regels, hier);
  const x = open(na); if (open(regels[r]).b.soort === "rij") return klaar(regels, hier);
  if (isLeeg(regels[r]) && (zonderTekst(x.b.soort) || x.b.soort === "rij")) return { ...klaar(wissel(regels, r, 1), plek(r)), kies: zonderTekst(x.b.soort) };
  if (zonderTekst(x.b.soort)) return { ...klaar(regels, plek(r + 1)), kies: true };
  return x.b.soort === "rij" ? klaar(regels, hier) : weg(regels, hier, plek(r + 1));
}
/** Een hele regel weg (een gekozen foto of lijn). */
export function regelWeg(regels, r) { const uit = wissel(regels, r, 1); if (!uit.length) uit.push(""); const at = Math.min(r, uit.length - 1); return klaar(uit, r < uit.length ? plek(r) : plek(at, lengte(uit[at]))); }

// ───────── Opmaak ─────────

const elk = (regels, van, tot, f) => regels.map((t, r) => { if (r < van.r || r > tot.r) return t; const x = open(t); return f(x, r === van.r ? van.o : 0, r === tot.r ? tot.o : lang(x.s)) ?? t; });
const inStuk = (x, a, b, f) => dicht({ b: x.b, s: [...snij(x.s, 0, a), ...snij(x.s, a, b).map((y) => (y.rand ? y : f(y))), ...snij(x.s, b)] });
/** Welke opmaak alles tussen twee plekken heeft; bij een cursor: wat je er zou typen. */
export function merkVan(regels, van, tot) {
  if (!eerder(van, tot)) { const { b, s } = open(regels[van.r] ?? ""); if (b.soort === "code") return 0; const x = snij(s, Math.max(0, van.o - 1), van.o)[0] ?? snij(s, 0, 1)[0]; return !x || x.rand || x.b ? 0 : x.m; }
  let m = -1; elk(regels, van, tot, (x, a, b) => { if (x.b.soort !== "code") for (const y of snij(x.s, a, b)) if (!y.rand) m = m < 0 ? y.m : m & y.m; }); return Math.max(0, m);
}
export function merk(regels, van, tot, bit) {
  const aan = !(merkVan(regels, van, tot) & bit);
  return klaar(elk(regels, van, tot, (x, a, b) => (x.b.soort === "code" || zonderTekst(x.b.soort) || a === b ? null : inStuk(x, a, b, (y) => ({ ...y, m: aan ? y.m | bit : y.m & ~bit })))), van, tot);
}
/** Alle opmaak eraf; de links blijven. */
export const kaal = (regels, van, tot) => klaar(elk(regels, van, tot, (x, a, b) => (x.b.soort === "code" || zonderTekst(x.b.soort) || a === b ? null : inStuk(x, a, b, (y) => ({ ...y, m: 0 })))), van, tot);
/** Een link op de gekozen tekst; leeg adres = eraf. */
export const koppel = (regels, van, tot, adres) => klaar(elk(regels, van, tot, (x, a, b) => (x.b.soort === "code" || zonderTekst(x.b.soort) || a === b ? null : inStuk(x, a, b, (y) => (y.b ? y : { ...y, l: adres })))), van, tot);
/** De link waar een plek in staat, met zijn hele tekst: { adres, van, tot, tekst }. */
export function linkBij(regels, p) {
  const { s } = open(regels[p.r] ?? ""); let n = 0, uit = null;
  for (const x of s) { const eind = n + x.t.length; if (x.l && uit && uit.adres === x.l && uit.tot.o === n) { uit.tot.o = eind; uit.tekst += x.t; } else { if (uit && uit.van.o <= p.o && p.o <= uit.tot.o) break; uit = x.l ? { adres: x.l, van: plek(p.r, n), tot: plek(p.r, eind), tekst: x.t } : null; } n = eind; }
  return uit && uit.van.o <= p.o && p.o <= uit.tot.o ? uit : null;
}

/** De gekozen regels worden een kop, een lijst of gewone tekst. Waren ze dat al, dan worden ze weer gewoon. */
export function soort(regels, van, tot, naar) {
  const r = [...Array(tot.r - van.r + 1).keys()].map((i) => i + van.r).filter((i) => { const s = open(regels[i]).b.soort; return s !== "rij" && !zonderTekst(s); }); if (!r.length) return klaar(regels, van, tot);
  const al = r.every((i) => open(regels[i]).b.soort === naar), wil = al ? "tekst" : naar, uit = regels.slice();
  for (const i of r) { const x = open(uit[i]); uit[i] = dicht({ b: { soort: wil, vak: wil === "code" ? "" : x.b.vak, diep: isLijst(wil) && isLijst(x.b.soort) ? x.b.diep : 0, aan: wil === "vink" && x.b.aan }, s: wil === "code" ? letters(x.s.map((y) => (y.b ? "" : y.t)).join("")) : x.s }); }
  const knip = (p) => plek(p.r, Math.min(p.o, lengte(uit[p.r]))); return klaar(uit, knip(van), knip(tot));
}
/** In een gekleurd vak zetten, of eruit halen met "". */
export function vak(regels, van, tot, naar) {
  const mag = (x) => x.b.soort === "tekst" || isLijst(x.b.soort) || /^kop/.test(x.b.soort); let al = true; elk(regels, van, tot, (x) => { if (mag(x) && x.b.vak !== naar) al = false; });
  return klaar(elk(regels, van, tot, (x) => (mag(x) ? dicht({ b: { ...x.b, vak: al ? "" : naar }, s: x.s }) : null)), van, tot);
}
/** Een niveau dieper of terug in een lijst. Null: hier staat geen lijst. */
export function dieper(regels, van, tot, d) {
  const uit = regels.slice(); let raak = false;
  for (let i = van.r; i <= tot.r; i++) {
    const x = open(uit[i]); if (!isLijst(x.b.soort)) continue; raak = true;
    const boven = i ? open(uit[i - 1]).b : null, max = Math.min(DIEPST, boven && isLijst(boven.soort) && boven.vak === x.b.vak ? boven.diep + 1 : 0); uit[i] = dicht({ b: { ...x.b, diep: Math.max(0, Math.min(d > 0 ? max : DIEPST, x.b.diep + d)) }, s: x.s });
  }
  return raak ? klaar(uit, van, tot) : null;
}

/** Waar een vak van een tabelrij begint en eindigt. */
export function kolom(regel, k) { const van = beginVak(regel, k); return { van, tot: vakBij(regel, van).tot }; }

/** Je typte een spatie na "-", "1.", "[]", "#" of ">" aan het begin: dan wordt het een lijst, kop of vak. Null: niets bijzonders. */
export function vanzelf(regels, p) {
  const x = open(regels[p.r]), eerst = x.s[0]; if (x.b.soort !== "tekst" && !isLijst(x.b.soort) || !eerst || eerst.m || eerst.l || eerst.b) return null;
  const m = /^(-|\*|•|1[.)]|\[ ?\]|\[x\]|#{1,3}|>) /.exec(eerst.t); if (!m || p.o !== m[0].length) return null; const t = m[1], s = snij(x.s, m[0].length);
  if (isLijst(x.b.soort)) return t[0] === "[" && x.b.soort === "punt" ? klaar(wissel(regels, p.r, 1, dicht({ b: { ...x.b, soort: "vink", aan: t === "[x]" }, s })), plek(p.r)) : null;
  const b = t[0] === "#" ? { soort: `kop${t.length}`, vak: x.b.vak } : t === ">" ? (x.b.vak ? null : { soort: "tekst", vak: "citaat" }) : t[0] === "[" ? { soort: "vink", vak: x.b.vak, aan: t === "[x]" } : { soort: t[0] === "1" ? "nummer" : "punt", vak: x.b.vak };
  if (!b) return null; const boven = p.r ? open(regels[p.r - 1]).b : null, diep = isLijst(b.soort) && boven?.soort === b.soort && boven.vak === b.vak ? boven.diep : 0;
  return klaar(wissel(regels, p.r, 1, dicht({ b: { ...b, diep }, s })), plek(p.r));
}
/** Je typte een adres van een website, en daarna een spatie of Enter (`p` = vlak na het adres): dan is het een link. */
export function vanzelfLink(regels, p) {
  const x = open(regels[p.r]); if (x.b.soort === "code") return null; const s = snij(x.s, 0, p.o), t = s.map((y) => (y.l || y.b || y.m & CODE ? "\u0020".repeat(y.t.length) : y.t)).join(""), m = /(?:^|[\s(])((?:https?:\/\/|www\.)[^\s()<>"]+\.[^\s()<>"]*[^\s()<>".,;:!?'])$/i.exec(t);
  return m ? klaar(koppel(regels, plek(p.r, p.o - m[1].length), p, /^www/i.test(m[1]) ? `https://${m[1]}` : m[1]).regels, p) : null;
}

// ───────── Tabellen ─────────

export const isRij = (regel) => regel !== undefined && leesRegel(regel).soort === "rij";
/** Van welke tot en met welke regel een tabel loopt. */
export function tabelBij(regels, r) { if (!isRij(regels[r])) return null; let van = r, tot = r; while (isRij(regels[van - 1])) van--; while (isRij(regels[tot + 1])) tot++; return { van, tot }; }
export const nieuweTabel = (rijen = 3, kolommen = 3) => [`|=${Array(kolommen).fill("  ").join("|")}|`, ...Array(rijen - 1).fill(LEGE_RIJ(kolommen))];
export function rijErbij(regels, p) { const { k, aantal } = vakBij(regels[p.r], p.o), rij = LEGE_RIJ(aantal); return klaar(wissel(regels, p.r + 1, 0, rij), plek(p.r + 1, beginVak(rij, k))); }
export function rijWeg(regels, p) {
  const { k } = vakBij(regels[p.r], p.o), t = tabelBij(regels, p.r); if (t.van === t.tot) return tabelWeg(regels, p); const uit = wissel(regels, p.r, 1), r = Math.min(p.r, t.tot - 1); return klaar(uit, plek(r, beginVak(uit[r], k)));
}
/** Bij elke rij van de tabel iets doen met zijn vakken. */
const metVakken = (regels, t, f) => regels.map((s, r) => { if (r < t.van || r > t.tot) return s; const x = open(s); return schrijfRegel(x.b, f(perVak(x.s))); });
export function kolomErbij(regels, p) { const t = tabelBij(regels, p.r), { k } = vakBij(regels[p.r], p.o), uit = metVakken(regels, t, (c) => [...c.slice(0, k + 1), [], ...c.slice(k + 1)]); return klaar(uit, plek(p.r, beginVak(uit[p.r], k + 1))); }
export function kolomWeg(regels, p) { const t = tabelBij(regels, p.r), { k, aantal } = vakBij(regels[p.r], p.o); if (aantal < 2) return tabelWeg(regels, p); const uit = metVakken(regels, t, (c) => (c.length > 1 ? c.filter((_, i) => i !== k) : c)); return klaar(uit, plek(p.r, beginVak(uit[p.r], Math.max(0, k - 1)))); }
/** De eerste rij als kopjes, of juist niet. */
export function kopRij(regels, p) { const { van } = tabelBij(regels, p.r), x = open(regels[van]); return klaar(wissel(regels, van, 1, dicht({ b: { ...x.b, kop: !x.b.kop }, s: x.s })), p); }
export function tabelWeg(regels, p) { const t = tabelBij(regels, p.r); return klaar(wissel(regels, t.van, t.tot - t.van + 1, ""), plek(t.van)); }
/** Met Tab naar het volgende vak (d = 1) of het vorige (-1). Voorbij het laatste komt er een rij bij. */
export function volgendVak(regels, p, d) {
  const { k, aantal } = vakBij(regels[p.r], p.o), naar = (r, i) => { const v = beginVak(regels[r], i); return klaar(regels, plek(r, v), plek(r, vakBij(regels[r], v).tot)); };
  if (k + d >= 0 && k + d < aantal) return naar(p.r, k + d);
  if (d < 0) return isRij(regels[p.r - 1]) ? naar(p.r - 1, 99) : klaar(regels, p);
  return isRij(regels[p.r + 1]) ? naar(p.r + 1, 0) : klaar(wissel(regels, p.r + 1, 0, LEGE_RIJ(aantal)), plek(p.r + 1));
}

// ───────── Kopiëren, en van plek naar letter ─────────

/** De regels tussen twee plekken, om te kopiëren. */
export function stuk(regels, van, tot) {
  return regels.slice(van.r, tot.r + 1).map((t, i) => { const x = open(t), r = van.r + i, a = r === van.r ? van.o : 0, b = r === tot.r ? tot.o : lang(x.s); if (zonderTekst(x.b.soort) || !a && b === lang(x.s) && (van.r !== tot.r)) return t; const s = snij(x.s, a, b); return s.some((y) => y.rand) ? dicht({ b: x.b, s }) : dicht({ b: a ? TEKST : van.r === tot.r ? TEKST : x.b.soort === "rij" ? TEKST : x.b, s }); });
}
/** Hoeveel tekens van de regel zelf er voor een plek staan, en omgekeerd. Samen typen (features/samen.js) rekent in tekens van de hele tekst. */
function* tekens(regel) {
  const b = leesRegel(regel), over = (s, van, cel) => leesStukjes(s, cel).map((x) => ({ ...x, begin: !x.van, van: x.van + van, cel }));
  const stukjes = b.soort === "code" ? [{ t: regel.slice(1), s: regel.slice(1), m: CODE, van: 1 }] : b.soort === "rij" ? leesVakken(regel).flatMap((c, i) => [...(i ? [{ rand: true, van: c.van }] : []), ...over(c.s, c.van, true), { eind: true, van: c.van + c.s.length }]) : over(regel.slice(b.voor), b.voor, false);
  for (const x of stukjes) {
    if (x.rand) { yield { van: x.van, tot: x.van, n: 1 }; continue; } if (x.eind) continue;
    if (x.b) { yield { van: x.van, tot: x.van + x.b.length, n: 1 }; continue; }
    let i = 0; while (i < x.s.length) { const twee = x.m & CODE ? x.cel && x.s.startsWith("\\|", i) : x.s[i] === "\\" && i + 1 < x.s.length && (x.begin && !i || !/[\p{L}\p{N}]/u.test(x.s[i + 1])); yield { van: x.van + i, tot: x.van + i + (twee ? 2 : 1), n: 1 }; i += twee ? 2 : 1; }
  }
}
export function naarTeken(regel, o) {
  const b = leesRegel(regel); if (zonderTekst(b.soort)) return 0; let n = 0, laatste = b.soort === "rij" ? leesVakken(regel)[0].van : b.voor;
  if (!o) return laatste; for (const x of tekens(regel)) { n += x.n; laatste = x.tot; if (n >= o) return laatste; } return laatste;
}
export function vanTeken(regel, i) { const b = leesRegel(regel); if (zonderTekst(b.soort) || i <= b.voor) return 0; let o = 0; for (const x of tekens(regel)) { if (x.tot > i || (x.van === x.tot && x.van > i)) return o; o += x.n; } return o; }
