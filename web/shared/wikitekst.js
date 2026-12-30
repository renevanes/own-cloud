/**
 * De tekst van een wikipagina (src/wiki). Eén regel is één blok, zodat twee mensen tegelijk kunnen typen (src/samen) zonder dat een blok uit elkaar valt. Wie typt
 * ziet de tekens nooit: het scherm (web/uitbreidingen/wiki/schrijfblad.js) laat meteen zien hoe het eruitziet.
 *
 *   # Kop    ## Kop    ### Kop        - punt    1. nummer    - [ ] af te vinken    - [x] klaar       twee spaties ervoor = een niveau dieper
 *   > citaat    >i uitleg    >! let op    >v goed    met een tab ervoor = code    |= kop | kop |    | vak | vak |    --- lijn
 *   ![onderschrift](bijlage:12 breed)    {inhoud} inhoudsopgave    {paginas} de pagina's hieronder
 *   __vet__  *cursief*  ~~door~~  `code`  [tekst](adres)  [[#deel/wiki/12 naam van toen]] = een verwijzing die zelf weet hoe het nu heet
 *
 * Een \ ervoor maakt van een teken een gewoon teken. Rekent alleen, zonder scherm: de webapp en de server (src/wiki/tekst.ts) gebruiken hetzelfde.
 */
export const VET = 1, CURSIEF = 2, DOOR = 4, CODE = 8;
const MERKEN = [[VET, "__"], [CURSIEF, "*"], [DOOR, "~~"]];
/** Waarmee een vak begint, en hoe het heet. */
export const VAKKEN = { "": "citaat", i: "info", "!": "let", v: "goed" };
const VAKTEKEN = Object.fromEntries(Object.entries(VAKKEN).map(([t, naam]) => [naam, `>${t} `]));
const VAK = /^>([i!v]?)(?: |$)/, LIJST = /^((?: {2})*)(- \[([ x])\] |- |\d+\. )/, KOP = /^(#{1,3}) /, RIJ = /^\|(=?)(?: |$)/, BEELD = /^!\[((?:\\.|[^\]\\])*)\]\(bijlage:(\d+)(?: (klein|breed))?\)$/, SLIM = /^\[\[(#[^|\]\s]+) ((?:\\.|[^\]\\|])*)\]\]/;
/** Tekst die anders als iets anders gelezen zou worden. */
const BEGIN = /^(?:\t|#{1,3} |(?: {2})*(?:- |\d+\. )|>[i!v]?(?: |$)|\|=?(?: |$)|---$|\{(?:inhoud|paginas)\}$|!\[)/;
export const DIEPST = 5;
/** Zo staat een los ding (een verwijzing) tussen de letters: als één teken. */
export const LOS = "\uFFFC";

const zonderSlash = (t) => t.replace(/\\([\s\S])/g, "$1");
/** Alleen adressen die nergens kwaad kunnen. */
export const goedAdres = (u) => /^(https?:\/\/|mailto:|tel:|#|bijlage:\d+$)/i.test(u);

/** Wat voor blok een regel is. `voor` = zoveel tekens gaan aan de tekst vooraf. */
export function leesRegel(r) {
  if (r[0] === "\t") return { soort: "code", vak: "", diep: 0, voor: 1 };
  const v = VAK.exec(r), vak = v ? VAKKEN[v[1]] : "", a = v ? v[0].length : 0, rest = a ? r.slice(a) : r; let m;
  if (!vak) {
    if (r === "---") return { soort: "lijn", vak, diep: 0, voor: 0 };
    if (r === "{inhoud}" || r === "{paginas}") return { soort: r.slice(1, -1), vak, diep: 0, voor: 0 };
    if ((m = BEELD.exec(r))) return { soort: "beeld", vak, diep: 0, voor: 0, onder: zonderSlash(m[1]), bijlage: Number(m[2]), maat: m[3] ?? "" };
    if ((m = RIJ.exec(r))) return { soort: "rij", vak, diep: 0, voor: 1 + m[1].length, kop: !!m[1] };
  }
  if ((m = KOP.exec(rest))) return { soort: `kop${m[1].length}`, vak, diep: 0, voor: a + m[0].length };
  if ((m = LIJST.exec(rest))) return { soort: m[3] ? "vink" : m[2] === "- " ? "punt" : "nummer", vak, diep: Math.min(DIEPST, m[1].length / 2), voor: a + m[0].length, ...(m[3] ? { aan: m[3] === "x" } : {}) };
  return { soort: "tekst", vak, diep: 0, voor: a };
}
/** Is dit een blok zonder tekst erin? */
export const zonderTekst = (soort) => soort === "lijn" || soort === "inhoud" || soort === "paginas" || soort === "beeld";
export const isLijst = (soort) => soort === "punt" || soort === "nummer" || soort === "vink";

/** Wat er vóór de tekst van een blok hoort te staan. */
function voorvoegsel({ soort, vak, diep = 0, aan }) {
  const v = vak ? VAKTEKEN[vak] : "", in_ = "  ".repeat(Math.min(DIEPST, diep));
  if (soort === "punt") return `${v}${in_}- `; if (soort === "nummer") return `${v}${in_}1. `; if (soort === "vink") return `${v}${in_}- [${aan ? "x" : " "}] `;
  return v + (/^kop[123]$/.test(soort) ? `${"#".repeat(Number(soort[3]))} ` : "");
}

/**
 * Stukjes tekst met dezelfde opmaak: { t: wat je ziet, m: opmaak, l: adres van de link, b: een los ding zoals het er staat, s: zoals het in de regel staat, van: waar }.
 * `cel` = een vak van een tabel. Wat niet klopt (een sterretje zonder tweede) is gewoon tekst.
 */
export function leesStukjes(s, cel = false) {
  const uit = []; let m = 0, link = null, t = "", van = 0, i = 0, masker;
  const klaar = (tot) => { if (t) uit.push({ t, m, l: link?.adres ?? "", s: s.slice(van, tot), van }); t = ""; };
  // Is er verderop nog zo'n teken? Wat in een adres, in code of achter een \ staat telt niet.
  const later = (merk, vanaf) => (masker ??= s.replace(/\\[\s\S]|`[^`]+`|\[\[#[^|\]\s]+ (?:\\.|[^\]\\|])*\]\]|\]\([^)\s]*\)/g, (x) => " ".repeat(x.length))).indexOf(merk, vanaf) >= 0;
  while (i < s.length) {
    const c = s[i];
    if (link && i === link.haak) { klaar(i); i = link.eind; link = null; continue; }
    if (c === "\\" && i + 1 < s.length && (i === 0 || !/[\p{L}\p{N}]/u.test(s[i + 1]))) { if (!t) van = i; t += s[i + 1]; i += 2; continue; }
    if (c === "`") {
      const e = s.indexOf("`", i + 1);
      if (e > i + 1 && !(link && e > link.haak)) { klaar(i); const rauw = s.slice(i + 1, e); uit.push({ t: cel ? rauw.replaceAll("\\|", "|") : rauw, m: m | CODE, l: link?.adres ?? "", s: rauw, van: i + 1 }); i = e + 1; continue; }
    }
    const merk = MERKEN.find(([, k]) => s.startsWith(k, i));
    if (merk && (m & merk[0] || later(merk[1], i + merk[1].length))) { klaar(i); m ^= merk[0]; i += merk[1].length; continue; }
    if (c === "[") {
      const slim = SLIM.exec(s.slice(i, i + 1200)); if (slim) { klaar(i); uit.push({ t: LOS, m, l: "", b: slim[0], s: slim[0], van: i }); i += slim[0].length; continue; }
      // Een ` telt op één manier: als begin van code, of los als er geen tweede komt. Mag het allebei, dan zoekt dit bij een rare regel zonder eind.
      const l = !link && /^\[((?:\\.|`[^`]+`|`(?![^`]+`)|[^\]\\[`])+)\]\(([^)\s]+)\)/.exec(s.slice(i, i + 4000));
      if (l && goedAdres(l[2])) { klaar(i); link = { adres: l[2], haak: i + 1 + l[1].length, eind: i + l[0].length }; i++; continue; }
    }
    if (!t) van = i; t += c; i++;
  }
  klaar(s.length); return uit;
}
const gelijk = (a, b) => a.m === b.m && a.l === b.l && !a.b && !b.b;
/** Lege stukjes weg, en wat dezelfde opmaak heeft bij elkaar. */
export function netjes(stukjes) {
  const uit = []; for (const x of stukjes) if (x.b || x.t) { const v = uit.at(-1); if (v && gelijk(v, x)) uit[uit.length - 1] = { t: v.t + x.t, m: v.m, l: v.l }; else uit.push(x.b ? { t: LOS, m: x.m, l: "", b: x.b } : { t: x.t, m: x.m, l: x.l }); }
  return uit;
}
const schoon = (t) => t.replace(/[\t\n\r\u00a0]/g, " ").replaceAll(LOS, "");
const slash = (t, cel) => schoon(t).replace(cel ? /[\\*_~`[\]|]/g : /[\\*_~`[\]]/g, "\\$&");
const adresSchoon = (u) => u.trim().replace(/[\s()]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : "%20"));

/** Terug naar tekst. Altijd op dezelfde manier, zodat hetzelfde blad ook dezelfde tekst geeft. */
export function schrijfStukjes(stukjes, cel = false) {
  let uit = "", m = 0, l = "";
  const naar = (m2, l2) => {
    if (m === m2 && l === l2) return;
    if (m & CODE) uit += "`";
    for (const [bit, merk] of MERKEN) if (m & ~m2 & bit) uit += merk;
    if (l !== l2 && l) uit += `](${l})`;
    if (l !== l2 && l2) uit += "[";
    for (const [bit, merk] of MERKEN) if (m2 & ~m & bit) uit += merk;
    if (m2 & CODE) uit += "`";
    m = m2; l = l2;
  };
  for (const x of netjes(stukjes)) {
    if (x.b) { naar(x.m & ~CODE, ""); uit += x.b; continue; }
    const code = x.m & CODE, t = code ? schoon(x.t).replaceAll("`", "'") : x.t; if (!t) continue;
    naar(x.m, adresSchoon(x.l)); uit += code ? (cel ? t.replace(/\\*\|/g, "\\|") : t) : slash(t, cel);
  }
  naar(0, ""); return uit;
}
/** Eén regel: wat voor blok het is met de stukjes erin. Van een tabelrij een lijst stukjes per vak. */
export function schrijfRegel(blok, stukjes) {
  if (blok.soort === "code") return `\t${stukjes.map((x) => (x.b ? "" : x.t)).join("").replace(/[\n\r]/g, " ")}`;
  if (blok.soort === "rij") return `|${blok.kop ? "=" : ""}${stukjes.map((c) => ` ${schrijfStukjes(c, true)} `).join("|")}|`;
  if (blok.soort === "beeld") return `![${slash(blok.onder ?? "")}](bijlage:${blok.bijlage}${blok.maat ? ` ${blok.maat}` : ""})`;
  if (blok.soort === "lijn") return "---"; if (blok.soort === "inhoud" || blok.soort === "paginas") return `{${blok.soort}}`;
  const t = schrijfStukjes(stukjes); return voorvoegsel(blok) + (BEGIN.test(t) ? `\\${t}` : t);
}

/** De vakken van een tabelrij: { s: de tekst ervan, van: waar die in de regel begint }. */
export function leesVakken(r) {
  const uit = []; let van = r[1] === "=" ? 2 : 1;
  const erin = (tot) => { const s = r.slice(van, tot), a = s[0] === " " ? 1 : 0, b = s.length > a && s.endsWith(" ") ? 1 : 0; uit.push({ s: s.slice(a, s.length - b), van: van + a }); };
  for (let i = van; i < r.length; i++) { if (r[i] === "\\") i++; else if (r[i] === "|") { erin(i); van = i + 1; } }
  if (van < r.length && r.slice(van).trim() || !uit.length) erin(r.length);
  return uit;
}
/** De tekst van een regel als stukjes. Bij een tabelrij staan alle vakken achter elkaar. */
export const stukjesVan = (r, blok = leesRegel(r)) => (zonderTekst(blok.soort) ? [] : blok.soort === "code" ? [{ t: r.slice(1), m: 0, l: "", s: r.slice(1), van: 0 }].filter((x) => x.t) : blok.soort === "rij" ? leesVakken(r).flatMap((c) => leesStukjes(c.s, true)) : leesStukjes(r.slice(blok.voor)));
/** Hoe een los ding toen heette, en waar het staat. */
export function losDing(b) { const m = SLIM.exec(b); return m ? { adres: m[1], naam: zonderSlash(m[2]) } : null; }
export const maakLos = (adres, naam) => `[[${adres.replace(/[|\]\s]/g, "")} ${schoon(naam).slice(0, 200).replace(/[\\\]|]/g, "\\$&")}]]`;
const zichtbaar = (stukjes) => stukjes.map((x) => (x.b ? losDing(x.b)?.naam ?? "" : x.t)).join("");

/** Alleen de woorden, zonder tekens: om in te zoeken en voor het begin van een pagina in een lijst. */
export function kaleTekst(tekst) {
  return tekst.split("\n").map((r) => { const b = leesRegel(r); return b.soort === "beeld" ? b.onder : b.soort === "rij" ? leesVakken(r).map((c) => zichtbaar(leesStukjes(c.s, true))).join("  ") : zichtbaar(stukjesVan(r, b)); }).join("\n");
}
/** Gewone tekst van ergens anders (een notitie, een ticket): elke regel wordt een regel, en niets ervan is ineens opmaak. */
export const uitGewoon = (tekst) => tekst.replace(/\r\n?/g, "\n").split("\n").map((r) => schrijfRegel({ soort: "tekst", vak: "" }, [{ t: r, m: 0, l: "" }])).join("\n");
/** De kopjes, met de regel waar ze staan. */
export const kopjes = (tekst) => tekst.split("\n").flatMap((r, regel) => { const b = leesRegel(r), n = /^kop([123])$/.exec(b.soort); if (!n) return []; const t = zichtbaar(stukjesVan(r, b)).trim(); return t ? [{ diep: Number(n[1]), tekst: t, regel }] : []; });

/** Waar een adres in de app over gaat: "#deel/wiki/12" → wiki 12, "#taken/3" → taken 3. */
export function dingVan(adres) {
  const m = /^#deel\/([a-z-]+)\/([\w-]+)$/.exec(adres) ?? /^#([a-z-]+)\/([\w-]+)$/.exec(adres); return m && !/^(deel|instellingen|meer)$/.test(m[1]) ? { soort: m[1], id: m[2] } : null;
}
/** Alle adressen in de app waar een tekst naar wijst, elk één keer. */
export function adressenIn(tekst) {
  const uit = new Set(); if (!tekst.includes("#")) return [];
  for (const r of tekst.split("\n")) if (r.includes("](#") || r.includes("[[#")) for (const x of stukjesVan(r)) { const a = x.b ? losDing(x.b)?.adres : x.l; if (a?.startsWith("#")) uit.add(a); }
  return [...uit];
}
/** De bijlagen die in een tekst staan. */
export const bijlagenIn = (tekst) => [...new Set([...tekst.matchAll(/\(bijlage:(\d+)(?: (?:klein|breed))?\)/g)].map((m) => Number(m[1])))];
/** Een vinkje aan of uit zetten. Null: op deze regel staat er geen. */
export function zetVink(regel, aan) { const b = leesRegel(regel); return b.soort === "vink" ? regel.slice(0, b.voor - 3) + (aan ? "x" : " ") + regel.slice(b.voor - 2) : null; }
