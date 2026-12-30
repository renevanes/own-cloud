/**
 * Leest uit de code van de webapp welke instellingen en schermen er zijn, zodat niemand daar een lijst van hoeft bij te houden.
 *
 * Een scherm is HTML in web/index.html, of een `sjabloon` dat een onderdeel in zijn eigen vak zet (`root.innerHTML = …`, met
 * `root = section("id", "Naam")`). Dat sjabloon rekenen we hier zo ver mogelijk uit: hulpfuncties, lijstjes en beide kanten van
 * een keuze. Wat pas bij het tekenen bekend is (een naam, een aantal) wordt een gat. Er wordt nooit code uitgevoerd.
 */
import { parse } from "acorn";

type Knoop = { type: string; start: number; end: number } & Record<string, any>;
interface Module { bestand: string; bron: string; boom: Knoop; namen: Map<string, { waarde: Knoop; van: number; tot: number }[]>; invoer: Map<string, { bestand: string; naam: string }> }
type Plek = { n: Knoop; m: Module; o: Omgeving | null };
interface Omgeving { waarden: Map<string, Plek | null>; ouder: Omgeving | null }
/** Leest een bestand uit web/, of geeft null als het er niet is. */
export type Lees = (bestand: string) => string | null;

/** `als`: alleen voor de eigenaar, wie kosten of het logboek ziet, in de app, of juist in een browser; `veiligwerken`: als de eigenaar dat aanzette;
 * `techniek`: de eigenaar en wie het technisch beheer doet; `beheerder`: alleen wie dat naast de eigenaar doet; `kastje` en `gehuurd`: op een kastje thuis,
 * of juist op servers bij een aanbieder. */
export type Als = "eigenaar" | "kosten" | "logboek" | "app" | "browser" | "veiligwerken" | "techniek" | "beheerder" | "kastje" | "gehuurd";
export interface Ruw { scherm: string; soort: "scherm" | "kop" | "keuze" | "knop"; kop: string; titel: string; uitleg: string; als: Als[]; naar?: string;
  /** Hoe de titel ook kan luiden, bijvoorbeeld als iets al aan staat. */
  anders?: string[] }

/** Een gat, en "of": tussen de twee kanten van een keuze ("Aan" of "Uit"). */
const GAT = "\ue000", OF = "\ue001", MAX_DIEP = 24, MAX_LENGTE = 60_000;
const isFunctie = (n: Knoop) => /^(ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(n.type);
function kinderen(n: Knoop): Knoop[] {
  const uit: Knoop[] = [];
  for (const k in n) { const v = n[k]; if (Array.isArray(v)) { for (const x of v) if (x?.type) uit.push(x); } else if (v && typeof v === "object" && v.type) uit.push(v); }
  return uit;
}

export class Lezer {
  private modules = new Map<string, Module | null>();
  constructor(private lees: Lees) {}

  private module(bestand: string): Module | null {
    if (this.modules.has(bestand)) return this.modules.get(bestand)!;
    const bron = this.lees(bestand);
    let m: Module | null = null;
    if (bron !== null) {
      m = { bestand, bron, boom: parse(bron, { ecmaVersion: "latest", sourceType: "module" }) as unknown as Knoop, namen: new Map(), invoer: new Map() };
      const erbij = (naam: string, waarde: Knoop, van: number, tot: number) => { const l = m!.namen.get(naam); if (l) l.push({ waarde, van, tot }); else m!.namen.set(naam, [{ waarde, van, tot }]); };
      const loop = (n: Knoop, van: number, tot: number) => {
        if (n.type === "ImportDeclaration") for (const s of n.specifiers) if (s.type === "ImportSpecifier") m!.invoer.set(s.local.name, { bestand: new URL(n.source.value, `file:///${bestand}`).pathname.slice(1), naam: s.imported.name });
        if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init) erbij(n.id.name, n.init, van, tot);
        if (n.type === "FunctionDeclaration" && n.id) erbij(n.id.name, n, van, tot);
        if (n.type === "BlockStatement" || isFunctie(n)) [van, tot] = [n.start, n.end];
        for (const k of kinderen(n)) loop(k, van, tot);
      };
      loop(m.boom, 0, bron.length);
    }
    this.modules.set(bestand, m);
    return m;
  }

  /** Waar een naam voor staat, gezien vanaf de plek waar hij gebruikt wordt. */
  private zoekNaam(naam: string, p: Plek): Plek | null {
    for (let o = p.o; o; o = o.ouder) if (o.waarden.has(naam)) return o.waarden.get(naam)!;
    const d = (p.m.namen.get(naam) ?? []).filter((x) => x.van <= p.n.start && x.tot >= p.n.end).sort((a, b) => (a.tot - a.van) - (b.tot - b.van))[0];
    if (d) return { n: d.waarde, m: p.m, o: p.o };
    const i = p.m.invoer.get(naam), m = i && this.module(i.bestand), e = m && m.namen.get(i.naam)?.find((x) => !x.van);
    return e ? { n: e.waarde, m: m!, o: null } : null;
  }
  /** Volgt namen en eigenschappen tot een echte waarde; null als die pas bij het tekenen bekend is. */
  private volg(p: Plek | null, diep = 0): Plek | null {
    if (!p || diep > MAX_DIEP) return null;
    const { n } = p;
    if (n.type === "Identifier") return this.volg(this.zoekNaam(n.name, p), diep + 1);
    if (n.type === "MemberExpression") {
      const o = this.volg({ ...p, n: n.object }, diep + 1); if (!o) return null;
      const sleutel = n.computed ? this.volg({ ...p, n: n.property }, diep + 1)?.n.value : n.property.name;
      if (o.n.type === "ObjectExpression" && sleutel !== undefined) { const e = o.n.properties.find((x: Knoop) => x.type === "Property" && (x.key.name ?? String(x.key.value)) === String(sleutel)); return e ? this.volg({ ...o, n: e.value }, diep + 1) : null; }
      if (o.n.type === "ArrayExpression" && typeof sleutel === "number") return o.n.elements[sleutel] ? this.volg({ ...o, n: o.n.elements[sleutel] }, diep + 1) : null;
      return null;
    }
    return p;
  }
  /** Is een voorwaarde altijd waar of altijd onwaar? Bijvoorbeeld omdat een hulpfunctie zonder dat gegeven is aangeroepen. */
  private weet(p: Plek, diep = 0): boolean | undefined {
    const { n } = p;
    if (n.type === "UnaryExpression" && n.operator === "!") { const w = this.weet({ ...p, n: n.argument }, diep); return w === undefined ? undefined : !w; }
    if (n.type === "MemberExpression" && !n.computed) { const o = this.volg({ ...p, n: n.object }, diep); if (o?.n.type === "ObjectExpression" && !o.n.properties.some((x: Knoop) => x.type !== "Property" || (x.key.name ?? x.key.value) === n.property.name)) return false; }
    const v = this.volg(p, diep);
    return v?.n.type === "Literal" ? !!v.n.value : v && /^(ObjectExpression|ArrayExpression)$/.test(v.n.type) ? true : undefined;
  }
  private bind(patroon: Knoop, waarde: Plek | null, in_: Map<string, Plek | null>) {
    if (patroon.type === "Identifier") in_.set(patroon.name, waarde);
    else if (patroon.type === "AssignmentPattern") this.bind(patroon.left, waarde ?? (waarde === null ? null : { n: patroon.right, m: (waarde as Plek).m, o: null }), in_);
    else if (patroon.type === "ArrayPattern") { const a = this.volg(waarde); patroon.elements.forEach((e: Knoop | null, i: number) => { if (e) this.bind(e, a?.n.type === "ArrayExpression" && a.n.elements[i] ? { ...a, n: a.n.elements[i] } : null, in_); }); }
    else if (patroon.type === "ObjectPattern") { const v = this.volg(waarde); for (const e of patroon.properties) if (e.type === "Property") { const x = v?.n.type === "ObjectExpression" && v.n.properties.find((y: Knoop) => y.type === "Property" && y.key.name === e.key.name); this.bind(e.value, x ? { ...v!, n: x.value } : null, in_); } }
  }
  private roep(f: Plek, args: (Plek | null)[], diep: number): string {
    const waarden = new Map<string, Plek | null>();
    f.n.params.forEach((p: Knoop, i: number) => {
      if (!(i in args) && p.type === "AssignmentPattern") this.bind(p.left, { n: p.right, m: f.m, o: f.o }, waarden);
      else this.bind(p, args[i] ?? null, waarden);
    });
    const o = { waarden, ouder: f.o };
    if (f.n.body.type !== "BlockStatement") return this.tekst({ n: f.n.body, m: f.m, o }, diep);
    const uit: string[] = [], loop = (n: Knoop) => { if (n.type === "ReturnStatement" && n.argument) uit.push(this.tekst({ n: n.argument, m: f.m, o }, diep)); else if (!isFunctie(n)) kinderen(n).forEach(loop); };
    loop(f.n.body);
    return uit.join("");
  }
  private lijst(p: Plek, diep: number): Plek[] | null {
    const { n } = p;
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression") {
      const naam = n.callee.property.name;
      if (n.callee.object.name === "Object" && /^(entries|values|keys)$/.test(naam)) {
        const v = this.volg({ ...p, n: n.arguments[0] }); if (v?.n.type !== "ObjectExpression") return null;
        return v.n.properties.filter((e: Knoop) => e.type === "Property").map((e: Knoop) => {
          const k = { ...e.key, type: "Literal", value: e.key.name ?? e.key.value };
          return { ...v, n: naam === "values" ? e.value : naam === "keys" ? k : { type: "ArrayExpression", start: e.start, end: e.end, elements: [k, e.value] } };
        });
      }
      if (/^(filter|sort|slice|reverse)$/.test(naam)) return this.lijst({ ...p, n: n.callee.object }, diep + 1);
    }
    const v = this.volg(p);
    if (v && v.n !== n && v.n.type === "CallExpression") return diep > MAX_DIEP ? null : this.lijst(v, diep + 1);
    return v?.n.type === "ArrayExpression" ? v.n.elements.filter((e: Knoop | null) => e && e.type !== "SpreadElement").map((e: Knoop) => ({ ...v, n: e })) : null;
  }

  /** De HTML die een stuk code oplevert, met gaten. */
  tekst(p: Plek, diep = 0): string {
    if (diep > MAX_DIEP) return GAT;
    const { n } = p, t = (k: Knoop) => this.tekst({ ...p, n: k }, diep + 1);
    /** Een deel dat maar voor sommige mensen op het scherm staat. */
    const als = (test: Knoop, uit: string, niet = false) => {
      const s = p.m.bron.slice(test.start, test.end), a = /^!/.test(s) ? null : /^(is)?owner\b|\.owner\b|\beigenaar\b/i.test(s) ? "eigenaar" : /\bcosts\b/.test(s) ? "kosten" : /^(app|phone)\b/.test(s) ? "app" : /^beheerder\b/.test(s) ? "beheerder" : null;
      const v = niet ? (a === "app" ? "browser" : null) : a;
      return v && uit.trim() ? `<x-als v="${v}">${uit}</x-als>` : uit;
    };
    switch (n.type) {
      case "Literal": return typeof n.value === "string" || typeof n.value === "number" ? String(n.value) : "";
      case "TemplateLiteral": { let uit = ""; n.quasis.forEach((q: Knoop, i: number) => { uit += q.value.cooked; 
        if (!n.expressions[i] || uit.length > MAX_LENGTE) return;
        // Midden in een tag (`<input ${aan ? "checked" : ""}>`) kan geen andere tag staan.
        const deel = t(n.expressions[i]); uit += uit.lastIndexOf("<") > uit.lastIndexOf(">") ? deel.replace(/<\/?x-als[^>]*>/g, "") : deel;
      }); return uit; }
      case "BinaryExpression": return n.operator === "+" ? t(n.left) + t(n.right) : GAT;
      case "ConditionalExpression": {
        const w = this.weet({ ...p, n: n.test }), ja = w === false ? "" : t(n.consequent), nee = w === true ? "" : t(n.alternate);
        return ja.trim() && nee.trim() && !/<\w/.test(ja + nee) ? ja + OF + nee : als(n.test, ja) + als(n.test, nee, true);
      }
      case "LogicalExpression": {
        const w = this.weet({ ...p, n: n.left });
        if (n.operator === "&&") return w === false ? "" : als(n.left, t(n.right));
        const l = t(n.left); return l && l !== GAT ? l : t(n.right) || l;
      }
      case "ArrayExpression": return n.elements.map((e: Knoop | null) => (e ? t(e) : "")).join("");
      case "AwaitExpression": case "SpreadElement": return t(n.argument);
      case "Identifier": case "MemberExpression": { const v = this.volg(p); return !v || v.n === n || isFunctie(v.n) || v.n.type === "ObjectExpression" ? GAT : this.tekst(v, diep + 1); }
      case "CallExpression": {
        const c = n.callee, args = n.arguments.map((a: Knoop) => ({ ...p, n: a }));
        if (c.type === "Identifier") {
          if (c.name === "icoon") return "";
          if (c.name === "esc" || c.name === "String") return t(n.arguments[0]);
          const f = this.volg({ ...p, n: c }); return f && isFunctie(f.n) ? this.roep(f, args, diep + 1) : GAT;
        }
        if (c.type === "MemberExpression") {
          const naam = c.property.name;
          if (naam === "map" || naam === "flatMap") {
            const f = this.volg(args[0]); if (!f || !isFunctie(f.n)) return GAT;
            const l = this.lijst({ ...p, n: c.object }, 0);
            return l ? l.map((x) => this.roep(f, [x], diep + 1)).join("") : this.roep(f, [], diep + 1);
          }
          if (/^(join|filter|trim|replace|replaceAll|slice|concat|flat|sort|reverse)$/.test(naam)) return t(c.object);
        }
        return GAT;
      }
    }
    return GAT;
  }

  /** Een `export const` die alleen gegevens is (web/shared/menu.js), als gewone waarde. */
  gegevens(bestand: string, naam: string): any {
    const uit = (n: Knoop | undefined): unknown => n?.type === "ObjectExpression" ? Object.fromEntries(n.properties.map((p: Knoop) => [p.key.name ?? p.key.value, uit(p.value)]))
      : n?.type === "ArrayExpression" ? n.elements.map(uit) : n?.type === "TemplateLiteral" ? n.quasis[0].value.cooked : n?.value;
    return uit(this.module(bestand)?.namen.get(naam)?.[0]?.waarde);
  }

  /** Alle plekken in een bestand waar een scherm wordt getekend: de HTML, en het onderdeel of het id waar die in komt. */
  schermen(bestand: string): { id?: string; sectie?: string; naam?: string; html: string }[] {
    const m = this.module(bestand); if (!m) return [];
    const uit: { id?: string; sectie?: string; naam?: string; html: string }[] = [];
    const vak = (n: Knoop): { id?: string; sectie?: string } | null => {
      const v = n.type === "Identifier" ? this.zoekNaam(n.name, { n, m, o: null })?.n : n;
      if (v?.type !== "CallExpression") return null;
      const naam = v.callee.name ?? v.callee.property?.name, arg = v.arguments[0]?.value;
      if (naam === "section") return { sectie: arg };
      const id = /^(\$|querySelector)$/.test(naam) && typeof arg === "string" ? /^#([\w-]+)$/.exec(arg)?.[1] : undefined;
      return id ? { id } : null;
    };
    const loop = (n: Knoop) => {
      if (n.type === "CallExpression" && n.callee.name === "section" && n.arguments[0]?.type === "Literal") uit.push({ sectie: n.arguments[0].value, naam: this.tekst({ n: n.arguments[1], m, o: null }), html: "" });
      const doel = n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && n.left.property.name === "innerHTML" ? [n.left.object, n.right]
        : n.type === "CallExpression" && n.callee.property?.name === "insertAdjacentHTML" ? [n.callee.object, n.arguments[1]] : null;
      const v = doel && vak(doel[0]);
      if (v) uit.push({ ...v, html: this.tekst({ n: doel[1], m, o: null }) });
      kinderen(n).forEach(loop);
    };
    loop(m.boom);
    return uit;
  }
}

// ───────── Van HTML naar regels ─────────

const LEESTEKEN: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", rarr: "→" };
const schoon = (s: string) => s.replaceAll(OF, " / ").replace(/&(#?\w+);/g, (h, k) => LEESTEKEN[k] ?? h).replace(/\s+/g, " ").trim();
const attr = (tag: string, naam: string) => new RegExp(`\\s${naam}=(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((x) => x !== undefined);
const KOPPEN = new Set(["h2", "h3", "legend", "summary"]), VANG = new Set([...KOPPEN, "label", "button", "a"]);

/**
 * De koppen, keuzes en knoppen in een stuk HTML, met de uitleg die erbij staat. `scherm` begint als het scherm waar de HTML in
 * komt; in index.html wisselt het bij elke <main id="tab-…"> en <section data-sec="…">. Alleen `ids` krijgt te horen welk id waar zit.
 */
export function regels(html: string, scherm: string, ids?: (id: string, scherm: string, als: Als[]) => void, begin: Als[] = []): Ruw[] {
  const uit: Ruw[] = [], als: Als[] = [...begin], blok: { tag: string; diep: number; als: number }[] = [];
  let kop = "", nu: (Ruw & { tag: string; klaar: boolean }) | null = null, klein = 0, stand = 0, tab = scherm, divs = 0;
  let laatste = null as Ruw | null;
  const klappen: string[] = [];
  const sluit = () => {
    if (!nu) return;
    const { tag, klaar: _k, ...r } = nu; nu = null;
    const [eerste, ...anders] = r.titel.split(OF).map(schoon).filter(Boolean);
    r.titel = eerste ?? ""; if (anders.length) r.anders = anders;
    if (KOPPEN.has(tag)) { kop = tag === "h2" ? "" : r.titel; if (tag !== "summary") r.kop = ""; }
    if (r.titel) { uit.push(r); laatste = r; }
  };
  for (const s of html.match(/<!--[\s\S]*?-->|<\/?[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>|[^<]+|</gi) ?? []) {
    if (s.startsWith("<!--")) continue;
    const t = /^<(\/?)([a-z][\w-]*)/i.exec(s);
    if (!t) {
      if (stand) continue;
      if (nu && !klein && !nu.klaar) nu.titel += s; else if (nu) nu.uitleg += ` ${s}`; else if (laatste && laatste.scherm === scherm) laatste.uitleg += ` ${s}`;
      continue;
    }
    const dicht = t[1] === "/", tag = t[2].toLowerCase();
    if (tag === "x-als") { if (dicht) als.pop(); else als.push(attr(s, "v") as Als); continue; }
    // De stand rechts in een regel ("Aan") hoort niet bij de naam.
    if (tag === "span" && (stand || /class="(val|fold-state)\b/.test(s))) { stand += dicht ? -1 : 1; continue; }
    if (tag === "details") { if (dicht) { sluit(); kop = klappen.pop() ?? ""; } else klappen.push(kop); continue; }
    if (tag === "div" && ids && !dicht && /\sid="phone(App|Web)"/.test(s)) { blok.push({ tag, diep: divs + 1, als: als.length }); als.push(/phoneApp/.test(s) ? "app" : "browser"); }
    if (!dicht && ids) { const id = attr(s, "id"); if (id && !id.startsWith("tab-")) ids(id, scherm, [...als]); }
    if (tag === "div" && ids) {
      divs += dicht ? -1 : 1;
      if (dicht && blok.length && divs < blok.at(-1)!.diep) als.length = blok.pop()!.als;
    }
    if (tag === "main" && ids) { sluit(); scherm = tab = dicht ? "" : (attr(s, "id") ?? "").replace(/^tab-/, ""); kop = ""; laatste = null; continue; }
    if (tag === "section" && ids && attr(s, "data-sec")) { sluit(); scherm = `instellingen/${attr(s, "data-sec")}`; kop = ""; laatste = null; continue; }
    if (tag === "section" && ids && dicht) { scherm = tab; laatste = null; continue; }
    if (tag === "small") { klein += dicht ? -1 : 1; continue; }
    if (nu && !dicht && /^(select|textarea|input)$/.test(tag) && nu.titel.trim()) { nu.klaar = true; continue; }
    if (tag === "option" && dicht && nu?.klaar) { nu.uitleg = `${nu.uitleg.trimEnd()}. `; continue; } // elke mogelijkheid is een eigen zin
    if (!VANG.has(tag)) { if (nu && /^(span|br|b)$/.test(tag)) (nu.klaar || klein) ? (nu.uitleg += " ") : (nu.titel += " "); continue; }
    if (dicht) { if (nu?.tag === tag) sluit(); continue; }
    // Een link midden in een zin is geen knop.
    if (tag === "a" && !/class="[^"]*\b(btn|meer-row|meer-me|file-row)\b/.test(s)) continue;
    if (nu) { if (tag === "a") continue; sluit(); }
    klein = 0;
    nu = { scherm, soort: tag === "h2" ? "scherm" : KOPPEN.has(tag) ? "kop" : tag === "label" ? "keuze" : "knop", kop, titel: "", uitleg: "", als: [...als], ...(attr(s, "href") ? { naar: attr(s, "href") } : {}), tag, klaar: false };
    const uitspraak = attr(s, "aria-label") ?? attr(s, "title"); if (uitspraak && tag === "button") nu.uitleg = `${uitspraak} `;
  }
  sluit();
  for (const r of uit) r.uitleg = schoon(r.uitleg);
  return uit;
}
export { GAT, OF };
