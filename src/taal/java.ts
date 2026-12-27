/**
 * De teksten uit de Java-code van de app. Java vertaalt niet per bestand zoals de schermen, maar zoekt de Nederlandse zin terug
 * vlak voordat hij in beeld komt (android/core `Vertaler`). Hier halen we alleen de zinnen op, met {0} voor elke ingevulde
 * waarde: "Nog " + n + " dagen" wordt "Nog {0} dagen". Alleen voor nakijken.ts en scripts/taal-app.ts; geen volledige Java-lezer.
 */
import fs from "node:fs";
import path from "node:path";
import { datums } from "./berichten.js";
import { vertaalTekst, type Zoek } from "./bron.js";
import { boek, streek, vertaling } from "./index.js";

type Stuk = { soort: "tekst" | "naam" | "teken"; w: string };
const VAK = 0xe000;
/** Functies waarvan de tekst voor de computer is. */
const TECHNISCH = new Set(("equals equalsIgnoreCase startsWith endsWith contains indexOf lastIndexOf split replace replaceAll replaceFirst matches compile getString str num path get has remove flag setNum " +
  "putExtra getStringExtra getBooleanExtra getIntExtra getLongExtra header execSQL rawQuery query prepare run exec all one SimpleDateFormat parse getInstance SuppressWarnings getSystemService ofPattern " +
  "loadUrl evaluateJavascript addJavascriptInterface Thread Intent getSharedPreferences getProperty getenv getColumnIndex getColumnIndexOrThrow setAction setType rename log " +
  "i w e d v getMimeTypeFromExtension forName getMethod opgemaakt rpc smtp cmd command sendRaw expect").split(" "));
/** Hier is alleen de eerste waarde een naam; de rest kan tekst zijn. */
const EERSTE = new Set(["put", "putString", "setStr"]);

const TEKENS: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", 0: "\0" };
const ontsnap = (t: string) => t.replace(/\\(?:u([0-9a-fA-F]{4})|(.))/g, (_h, code, c) => (code ? String.fromCharCode(parseInt(code, 16)) : TEKENS[c] ?? c));

function lees(bron: string): Stuk[] {
  const uit: Stuk[] = [], re = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"((?:\\.|[^"\\\n])*)"|'(?:\\.[^']*|[^'\\])'|[\p{L}_$][\p{L}\p{N}_$]*|\d[\w.]*|->|&&|\|\||\+\+|\+=|[=!<>]=|\S/gu;
  for (const m of bron.matchAll(re)) {
    if (/^\/[*/]/.test(m[0])) continue;
    if (m[1] !== undefined) uit.push({ soort: "tekst", w: ontsnap(m[1]) });
    else uit.push({ soort: /^[\p{L}_$]/u.test(m[0]) ? "naam" : "teken", w: m[0] });
  }
  return uit;
}

export function tekstenJava(bron: string, zoek: Zoek): void {
  const s = lees(bron);
  let op = 0;
  /** Eén groep tussen haakjes of accolades. `fn`: de functie waar hij bij hoort; `stil`: tekst voor de computer. */
  const groep = (fn: string, stil: boolean): void => {
    let deel: Stuk[][] = [[]], nr = 0, geval = false;
    const klaar = () => {
      if (deel.some((d) => d.length === 1 && d[0].soort === "tekst")) {
        const computer = stil || geval || TECHNISCH.has(fn) || (EERSTE.has(fn) && nr === 0) || (fn === "obj" && nr % 2 === 0);
        let n = 0;
        const heel = deel.map((d) => (d.length === 1 && d[0].soort === "tekst" ? d[0].w : String.fromCharCode(VAK + n++))).join("");
        if (!computer) vertaalTekst(fn === "format" ? heel.replace(/%[\d.,]*[sdf]/g, () => String.fromCharCode(VAK + n++)).replace(/%%/g, "%") : heel, zoek);
      }
      deel = [[]];
    };
    while (op < s.length) {
      const t = s[op++], nu = deel[deel.length - 1];
      if (t.soort === "teken" && /^[)\]}]$/.test(t.w)) { klaar(); return; }
      if (t.soort === "teken" && /^[([{]$/.test(t.w)) {
        const vorig = nu[nu.length - 1], naam = t.w === "(" && vorig?.soort === "naam" && !/^(return|if|while|for|switch|throw)$/.test(vorig.w) ? vorig.w : "";
        if (t.w === "{") { klaar(); groep("", false); continue; }
        const logboek = nu.length > 2 && nu[nu.length - 3]?.w === "Log";
        groep(naam || fn, naam ? logboek : stil);
        nu.push({ soort: "teken", w: "()" });
        continue;
      }
      if (t.w === "+" && t.soort === "teken") { deel.push([]); continue; }
      if (t.soort === "teken" && !/^[.@]$/.test(t.w)) { klaar(); if (t.w === ",") nr++; geval = false; continue; }
      if (t.soort === "naam" && /^(return|throw|case)$/.test(t.w)) { klaar(); geval = t.w === "case"; continue; }
      nu.push(t);
    }
    klaar();
  };
  while (op < s.length) groep("", false);
}

/** De namen die Android zelf toont (res/values): { naam: tekst }. */
export const tekstenXml = (bron: string): Record<string, string> => Object.fromEntries([...bron.matchAll(/<string name="(\w+)">([^<]*)<\/string>/g)].map((m) => [m[1], m[2]]));

/** De map met code, vanaf de hoofdmap. De console op de telefoon geeft dezelfde teksten als src/console. */
export const JAVA = ["android/core/src/main/java", "android/app/src/main/java"];
/** Elke tekst uit de Java-code met zijn vertaling: taal-<taal>.json in de app. */
export function appWoorden(taal: string, top: string) {
  const tekst: Record<string, string> = {}, eigen: Record<string, string> = {}; // wat bij het bestand zelf staat gaat voor
  for (const map of JAVA) for (const f of (fs.readdirSync(path.join(top, map), { recursive: true }) as string[]).filter((x) => x.endsWith(".java")).sort()) {
    const zoek = vertaling(taal, `${map}/${f.replaceAll(path.sep, "/")}`);
    tekstenJava(fs.readFileSync(path.join(top, map, f), "utf8"), (s) => { const zelf = zoek(s, false), t = zelf ?? zoek(s, true); if (t && t !== s) (zelf ? eigen : tekst)[s] ??= t; return undefined; });
  }
  // De telefoon laat ook zien wat de gedeelde console-code zegt, en wat de Dienst van een aanbieder antwoordt: fouten, stappen en automatische berichten.
  for (const [bestand, m] of boek(taal).perBestand) if (/^src\/(console|cluster|broker)\//.test(bestand)) for (const [k, v] of m) if (!k.startsWith("Hallo,\n")) tekst[k] ??= v;
  return { streek: streek(taal), datum: Object.fromEntries(datums(taal)), tekst: { ...tekst, ...eigen } };
}
