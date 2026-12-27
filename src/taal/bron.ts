/**
 * Haalt de teksten uit de schermen (JavaScript en HTML) en zet er een vertaling voor in de plaats, zonder dat het scherm er
 * iets van hoeft te weten: je schrijft gewoon Nederlands, de browser krijgt het bestand in zijn eigen taal (taal/LEESMIJ.md).
 * Alleen tekst die in de code zelf staat wordt vertaald; wat uit je gegevens komt (een onderwerp, een naam) blijft wat het is.
 *
 * Dit bestand haalt met opzet niets uit de rest van src: scripts/taal-app.ts draait het ook zonder bouwstap, voor de app.
 */
import { parse } from "acorn";

/** `zeker`: dit is tekst voor een mens. Anders is het een los woord ("map", "vandaag") dat ook iets anders kan zijn. */
export type Zoek = (sleutel: string, zeker: boolean) => string | undefined;

// Een ingevulde waarde staat tijdens het werk als één teken uit dit bereik in de tekst; in de sleutel is dat {0}, {1}, …
const VAK = 0xe000, ICOON = 0xf000, IS_VAK = /[\ue000-\uf8ff]/g;
/** Een icoontje: hoort nooit bij de zin ernaast. */
const IS_ICOON = /[\uf000-\uf8ff]/;
const LETTERS = /\p{L}{2}/u;
/** Een adres, selector, kop van een verzoek of inhoudstype is nooit tekst. */
const COMPUTER = /^(?:[/#.?&](?!\s)\S*|[A-Z][a-z]+(?:-[A-Z][a-z]+)+|[a-z]+\/[\w.+*-]+(?:;.*)?|https?:\S*|[A-Z_=;,]+|data:.*|(?:required|disabled|hidden)\b.*|var\(.*|\[?data-.*)$/;
/** Tags die midden in een zin horen: die blijven bij de zin. De attributen staan niet in de sleutel. */
const IN_ZIN = /^<(\/?)(b|strong|em|i|a|code|u)\b/i;
const ATTRIBUUT = /(\s(?:title|placeholder|aria-label|alt|data-leeg|data-tip|data-label|data-titel|label)=)(?:"([^"]*)"|'([^']*)')/g;

/** Opmaak (CSS) en patronen (reguliere uitdrukkingen). */
const CODE = /\{[^}<]*[\w-]+:[^}]*\}|\(\?[:=!<]|\\[dswb]/;

const zonderVakken = (s: string) => s.replace(IS_VAK, " ").replace(/<[^>]*>/g, " ").replace(/&\w+;/g, " ");
/** Een aantal ("1 dag", `${n} dagen`) of een bereik (`${a} van ${b}`) is tekst, ook al is het maar één woord met een kleine letter. */
const AANTAL = /^(?:\d+|[\ue000-\uefff]) (?:dag|dagen|uur|uren|minuut|minuten|week|weken|maand|maanden|jaar|jaren|keer|bestand|bestanden|bericht|berichten|foto|foto's|nieuw|(?:van|tot) [\ue000-\uefff])$/;
const isZeker = (s: string) => { const kaal = zonderVakken(s).trim(); return AANTAL.test(s.trim()) || /\S\s+\S/.test(kaal) || /^\p{Lu}\p{Ll}/u.test(kaal) || /\p{L}{2}[.!?…:]$/u.test(kaal); };

/** Eén stuk tekst (zonder spaties eromheen) opzoeken. Geeft dezelfde tekst terug als er geen vertaling is. */
function zin(tekst: string, zoek: Zoek, html = true): string {
  const voor = /^\s*/.exec(tekst)![0], kern = tekst.trim();
  if (kern === "'s") return zoek(kern, true) ?? tekst; // foto's
  if (!LETTERS.test(zonderVakken(kern)) || COMPUTER.test(kern) || CODE.test(kern)) return tekst;
  const vakken: string[] = [], tags = new Map<string, string[]>();
  const sleutel = kern.replace(/<(\/?)([a-z]+)\b([^>]*)>|[\ue000-\uf8ff]/gi, (heel, sluit, naam, rest) => {
    if (naam === undefined) { vakken.push(heel); return `{${vakken.length - 1}}`; }
    if (!sluit && rest) { tags.set(naam, [...(tags.get(naam) ?? []), rest]); }
    else if (!sluit) tags.set(naam, [...(tags.get(naam) ?? []), ""]);
    return `<${sluit}${naam}>`;
  }).replace(html ? /\s+/g : /[^\S\n]+/g, " ");
  const nieuw = zoek(sleutel, isZeker(kern));
  if (nieuw === undefined || nieuw === sleutel) return tekst;
  const terug = nieuw.replace(/<([a-z]+)>/gi, (heel, naam) => { const r = tags.get(naam)?.shift(); return r === undefined ? heel : `<${naam}${r}>`; })
    .replace(/\{(\d+)\}/g, (heel, n) => vakken[Number(n)] ?? heel);
  return voor + terug + tekst.slice(voor.length + kern.length);
}

/** Tags om de hele zin heen (en losse icoontjes ervoor of erna) horen niet bij de zin. */
function pel(stukken: string[]): [number, number] {
  let a = 0, z = stukken.length;
  const open = (s: string) => IN_ZIN.exec(s)?.[1] === "", dicht = (s: string) => IN_ZIN.exec(s)?.[1] === "/";
  const leeg = (s: string) => !s.startsWith("<") && !s.trim();
  for (;;) {
    while (a < z && leeg(stukken[a])) a++;
    while (z > a && leeg(stukken[z - 1])) z--;
    if (a >= z) return [a, a];
    const eerste = stukken[a], laatste = stukken[z - 1];
    if (dicht(eerste)) { a++; continue; }
    if (open(laatste)) { z--; continue; }
    if (open(eerste)) {
      let diep = 0, eind = a;
      for (; eind < z; eind++) { if (open(stukken[eind])) diep++; else if (dicht(stukken[eind]) && !--diep) break; }
      if (eind >= z) { a++; continue; } // gaat hier niet meer dicht
      if (eind === z - 1) { a++; z--; continue; }
      if (!LETTERS.test(zonderVakken(stukken.slice(a, eind).join("")))) { a = eind + 1; continue; }
    }
    if (dicht(laatste)) {
      let diep = 0, begin = z - 1;
      for (; begin >= a; begin--) { if (dicht(stukken[begin])) diep++; else if (open(stukken[begin]) && !--diep) break; }
      if (begin < a) { z--; continue; }
      if (!LETTERS.test(zonderVakken(stukken.slice(begin, z).join("")))) { z = begin; continue; }
    }
    return [a, z];
  }
}

/** Een tekst, of een stuk HTML: elke zin en elk leesbaar attribuut apart. */
export function vertaalTekst(tekst: string, zoek: Zoek): string {
  const attributen = (tag: string) => tag.replace(ATTRIBUUT, (_h, naam, dubbel, enkel) => {
    const q = dubbel === undefined ? "'" : '"', w = zin(dubbel ?? enkel, zoek);
    return `${naam}${q}${w.replaceAll(q, q === '"' ? "&quot;" : "&#39;")}${q}`;
  });
  if (!/<[a-z/!]/i.test(tekst) && !IS_ICOON.test(tekst)) return /^\s*[\w-]+="/.test(tekst) ? attributen(" " + tekst).slice(1) : zin(tekst, zoek, false);
  const stukken = tekst.match(/<!--[\s\S]*?-->|<(style|script)\b[\s\S]*?<\/\1>|<[a-z/!](?:"[^"]*"|'[^']*'|[^>"'])*>?|[\uf000-\uf8ff]|[^<\uf000-\uf8ff]+|</gi) ?? [];
  let uit = "", rij: string[] = [];
  const klaar = () => {
    const [a, z] = pel(rij);
    uit += rij.slice(0, a).join("") + (z > a ? zin(rij.slice(a, z).join(""), zoek) : "") + rij.slice(z).join("");
    rij = [];
  };
  // Een stuk dat midden in een tag begint: `class="x">Tekst`.
  const kop = stukken[0] ?? "", eerste = /^[^<]*?[\w"'\ue000-\uf8ff]\s*>/.exec(kop);
  if (eerste && !kop.startsWith("<") && /="|^["']|^[\ue000-\uf8ff]?>/.test(eerste[0])) { uit += attributen(eerste[0]); stukken[0] = kop.slice(eerste[0].length); }
  for (const s of stukken) {
    if (IS_ICOON.test(s[0])) { klaar(); uit += s; }
    else if (!/^<[a-z/!]/i.test(s)) rij.push(s);
    else if (/^<(!--|style|script)/i.test(s)) { klaar(); uit += s; }
    else if (IN_ZIN.test(s)) rij.push(attributen(s));
    else { klaar(); uit += attributen(s); }
  }
  klaar();
  return uit;
}

// ───────── JavaScript ─────────

type Knoop = { type: string; start: number; end: number } & Record<string, any>;
/** Functies waarvan de tekst voor de computer is: selectors, adressen, namen van gebeurtenissen. */
const TECHNISCH = /^(\$\$?|\$[a-z]|querySelector(All)?|closest|matches|api|fetch|call|getElementById|createElement(NS)?|addEventListener|removeEventListener|getItem|setItem|removeItem|getContext|postMessage|dispatchEvent|CustomEvent|Event|startsWith|endsWith|split|append(Data)?|getAttribute|removeAttribute|toggleAttribute|hasAttribute|toggle|contains|matchMedia|import|require|URL|URLSearchParams|RegExp|test|exec|registerTool|icoon|open|match|toLocaleString|toLocaleDateString|toLocaleTimeString|DateTimeFormat|digest|importKey|deriveKey|generateKey|encrypt|decrypt|transaction|objectStore|Worker|register|getPropertyValue|setProperty|insertAdjacentElement|includes|indexOf|has|get|localeCompare|canShare|prepare|exec|pragma|header|type|on|once|log|debug|execCommand|insertAdjacentHTML)$/;
const VERGELIJK = new Set(["===", "!==", "==", "!=", "in", "instanceof", "<", ">"]);
/** Eigenschappen die nooit leesbare tekst zijn. */
const EIGENSCHAP = /^(className|id|type|method|href|src|name|rel|cssText|display|cache|credentials|mode|soort|icon|icoon|kind|cls|for|htmlFor|role|autocomplete|inputMode|font|fillStyle|strokeStyle)$/;

const naamVan = (c: Knoop): string => (c?.type === "Identifier" ? c.name : c?.type === "MemberExpression" && !c.computed ? c.property.name : "");
const isTekst = (n: Knoop): boolean => (n.type === "Literal" && typeof n.value === "string") || n.type === "TemplateLiteral" || (n.type === "BinaryExpression" && n.operator === "+" && (isTekst(n.left) || isTekst(n.right)));

function technisch(n: Knoop, ouder: Knoop | null, veld: string): boolean {
  if (!ouder) return false;
  switch (ouder.type) {
    case "ImportDeclaration": case "ExportNamedDeclaration": case "ExportAllDeclaration": case "ImportExpression": case "TaggedTemplateExpression": case "ExpressionStatement": case "SwitchCase": case "ImportAttribute": return ouder.type !== "SwitchCase" || veld === "test";
    case "BinaryExpression": return VERGELIJK.has(ouder.operator);
    case "MemberExpression": return veld === "property" || /^(includes|indexOf)$/.test(naamVan(ouder));
    case "Property": case "PropertyDefinition": return veld === "key" || (EIGENSCHAP.test(ouder.key.name ?? "") && !(ouder.key.name === "name" && /\S\s+\S/.test(n.value ?? ""))); // { name: "deSEC (gratis)" }
    case "AssignmentExpression": return veld === "right" && ouder.left.type === "MemberExpression" && (EIGENSCHAP.test(naamVan(ouder.left)) || /^(style|dataset)$/.test(naamVan(ouder.left.object ?? {})));
    case "CallExpression": case "NewExpression": {
      if (veld !== "arguments") return false;
      const naam = naamVan(ouder.callee);
      if (naamVan(ouder.callee.object) === "console") return true; // voor het logboek van de server
      if (ouder.arguments.length > 1 && ouder.arguments[0] === n && n.type === "Literal" && !isZeker(n.value)) return true; // knop("weg", "Weggooien")
      // open(`<h3>…</h3>`) is een eigen venster vol tekst; window.open("https://…") niet.
      if (naam === "open" && n.type === "TemplateLiteral" && n.quasis.some((q: Knoop) => /<\/?[a-z]/i.test(q.value.cooked ?? ""))) return false;
      if (naam === "setAttribute") return ouder.arguments[0] === n || !/^(title|aria-label|placeholder|alt)$/.test(ouder.arguments[0]?.value ?? "");
      if (naam === "insertAdjacentHTML") return ouder.arguments[0] === n;
      if (/^(add|remove|replace)$/.test(naam) && naamVan(ouder.callee.object) === "classList") return true;
      return TECHNISCH.test(naam);
    }
  }
  return false;
}

/** Schone tekst terug naar de inhoud van een `…`-tekst. */
const inSjabloon = (s: string) => s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${").replace(/\r/g, "\\r");

/** Alle teksten in een JavaScript-bestand langs `zoek`. `streek` is de notatie van datums en getallen, bijvoorbeeld "en-GB". */
export function vertaalJs(bron: string, zoek: Zoek, streek?: string): string {
  const punt = !!streek && !(1.5).toLocaleString(streek).includes(",");
  if (/^\/\/ taal: niet vertalen/m.test(bron)) return bron; // regelt zijn talen zelf
  const boom = parse(bron, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true }) as unknown as Knoop;

  /** De broncode van een knoop, met alles daarbinnen al vertaald. */
  const code = (n: Knoop, buiten = false): string => {
    const wissels: { start: number; end: number; tekst: string }[] = [];
    // Een keuze (`a ? "x" : "y"`) hoort bij wat ermee gebeurt: `bij` is die plek.
    const kijk = (k: Knoop, ouder: Knoop | null, veld: string, bij?: [Knoop, Knoop | null, string]) => {
      if (k.type === "Literal" && streek && k.value === "nl-NL") { wissels.push({ start: k.start, end: k.end, tekst: JSON.stringify(streek) }); return; }
      // Een komma voor de centen hoort bij het Nederlands.
      if (punt && k.type === "CallExpression" && naamVan(k.callee) === "replace" && k.arguments[0]?.value === "." && k.arguments[1]?.value === ",") {
        kijk(k.callee, k, "callee"); wissels.push({ start: k.arguments[1].start, end: k.arguments[1].end, tekst: '"."' }); return;
      }
      if (isTekst(k)) {
        const t = technisch(k, ouder, veld) || (bij && technisch(...bij)) ? null : tekst(k, buiten);
        if (t !== null) { wissels.push({ start: k.start, end: k.end, tekst: t }); return; }
      }
      const keuze: [Knoop, Knoop | null, string] = bij ?? [k, ouder, veld];
      for (const v of Object.keys(k)) {
        const kind = k[v], door = (k.type === "ConditionalExpression" && v !== "test") || k.type === "LogicalExpression" || (k.type === "ArrayExpression" && ouder?.type === "MemberExpression");
        if (Array.isArray(kind)) { for (const x of kind) if (x?.type) kijk(x, k, v, door ? keuze : undefined); }
        else if (kind?.type && typeof kind.start === "number") kijk(kind, k, v, door ? keuze : undefined);
      }
    };
    kijk(n, null, "");
    let uit = "", op = n.start;
    for (const w of wissels.sort((a, b) => a.start - b.start)) { uit += bron.slice(op, w.start) + w.tekst; op = w.end; }
    return uit + bron.slice(op, n.end);
  };

  const zoeker = (buiten: boolean): Zoek => (buiten ? (s, zeker) => (zeker ? zoek(s, zeker) : undefined) : zoek);
  /** Een tekst, `sjabloon` of "optelling" als één geheel. null = niets aan veranderd. */
  function tekst(n: Knoop, buiten: boolean): string | null {
    if (n.type === "Literal") { const w = vertaalTekst(n.value, zoeker(buiten)); return w === n.value ? null : JSON.stringify(w); }
    const knopen: Knoop[] = []; let heel = "";
    const waarde = (k: Knoop) => { heel += String.fromCharCode((k.type === "CallExpression" && naamVan(k.callee) === "icoon" ? ICOON : VAK) + knopen.length); knopen.push(k); };
    const plak = (k: Knoop) => {
      if (k.type === "Literal" && typeof k.value === "string") heel += k.value;
      else if (k.type === "TemplateLiteral") k.quasis.forEach((q: Knoop, i: number) => { heel += q.value.cooked; if (k.expressions[i]) waarde(k.expressions[i]); });
      else if (isTekst(k) && isTekst(k.left)) { plak(k.left); plak(k.right); }
      else if (isTekst(k)) { waarde(k.left); plak(k.right); }
      else waarde(k);
    };
    plak(n);
    // Een waarde binnen een tag (class="…") is geen tekst; losse woorden daarin blijven dus zoals ze zijn.
    const inTag = new Set((heel.match(/<[a-z/](?:"[^"]*"|'[^']*'|[^>"'])*>/gi) ?? []).flatMap((t) => t.replace(ATTRIBUUT, "").match(IS_VAK) ?? []));
    const waarden = knopen.map((k, i) => code(k, buiten || inTag.has(String.fromCharCode(VAK + i))));
    const w = vertaalTekst(heel, zoeker(buiten));
    // Ook als de zin zelf niet verandert, kan er binnen een ingevulde waarde iets vertaald zijn.
    return "`" + w.split(/([\ue000-\uf8ff])/).map((s, i) => (i % 2 ? "${" + waarden[s.charCodeAt(0) % 0x1000] + "}" : inSjabloon(s))).join("") + "`";
  }
  return bron.slice(0, boom.start) + code(boom) + bron.slice(boom.end);
}

export function vertaalHtml(bron: string, zoek: Zoek, taal: string): string {
  return vertaalTekst(bron, zoek).replace('<html lang="nl"', `<html lang="${taal}"`);
}
