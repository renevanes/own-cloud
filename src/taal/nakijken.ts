/** Welke teksten staan er in de code, en welke hebben nog geen vertaling? Voor scripts/taal.ts en test/taal.test.ts. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild"; // alleen voor deze controle; de server zelf gebruikt dit bestand niet
import { vertaalJs, vertaalTekst } from "./bron.js";
import { BASIS, TALEN } from "./index.js";
import { JAVA, tekstenJava, tekstenXml } from "./java.js";

const TOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** De mappen die al in alle talen bestaan. Een nieuw bestand hierin hoort er vanzelf bij. */
const MAPPEN = ["web-console", "web-dienst", "android/app/src/main/www", "web", "src", "site", "computer/venster"];
/** Zonder schermen voor mensen. De voorwaarden van een aanbieder (juridisch.ts) blijven Nederlands: de aanbieder past ze zelf aan en het Nederlandse recht geldt. */
const MODELLEN = "motor/modellen.json";
const OVERSLAAN = /^web\/pdf\/|(^|\/)(fonts|node_modules)\/|^src\/(taal|migraties)\/|^src\/(broker|adressen)\/(cli|main|db|config|juridisch|desec|sign|labels)\.ts$|^web-dienst\/(iconen|knopiconen|tooltip)\.js$|^src\/(migrations|main|setPassword|export|config|cluster\/(cli|cloudinit|crypto|config|raft|transport|herstelproef|firewall|proxy)|import\/cli|console\/mijncloud(-basis)?|mail\/(smtp|submission|imap\/server|imap\/mailbox)|davFilter|dav|bestanden\/dav)\.ts$/;
/** In de server staan ook opdrachten aan de database, adressen, sleutels en tekst in Engels protocol. Dat is geen tekst voor mensen. */
const PROTOCOL = /\b(?:SELECT|FROM|WHERE|INSERT|UPDATE [a-z_]+ SET|DELETE FROM|CREATE TABLE|IS (?:NOT )?NULL|ORDER BY|DESC\b|LIKE \?|COLLATE)\b|= ?\?|\bIN \(|=['"0-9{]|^[\w.-]+(?:[:|/][\w.{}-]*)+$|^[\w ,.-]*:$|^[A-Z][A-Z=;-]+[:;]|^[A-Z][\w-]+-[A-Z][\w-]+: |^<(?!b>)|^#!|HTTP\/|\bobj\b|^[\w{}]+[._][\w{}.]+$|charset=|^(?:\{\d+\}[^\p{L}]*)+$|^v=|^[A-Za-z]+[A-Z]\w+$|Standard Time$/u;
const DATABASE = /\b(?:COALESCE|ESCAPE|excluded|json_object|CREATE|TRIGGER|DO NOTHING|julianday|substr)\b|\b(?:status|kind|is_\w+|trash_root|wekker) !?=|\bAS [a-z_]+$|-src '|^(?:id|t\.id), |^(?:Bearer|Token|WebPush:)|^%PDF|^xref|^q \{|^(?:export|self)\b|\{\d+\}\/\S|^smtps?:|^https:\S+ |mail\.\{0\}\.$|^de het een en |^(?:Gray|Make|Model|Configuration)$|^"?Eigen Cloud\W*(?:\{0\}\W*)?$|deleted_at|instr\(|DO UPDATE|→ \{|^scrypt|^endstream|^[\w{}-]+\.\w{3,6}$|(?:LIKE|<) \?|^1 month$|^EC-\{|^eigen-cloud-\{|^_acme|^step-\{|^Staff \{/;

const RES = "android/app/src/main/res/values";
const JAVA_OVERSLAAN = /\/(CloudInit|Schijfslot|DienstTemplates|HostLock|FactuurVerslag|GmailStore|MUtf7|HtmlSanitizer|MailBuilder|Taal|ThemaRegel)\.java$/;
/** Tekst die een ander programma leest: adressen, namen in de API van een aanbieder, IMAP, kopregels, logboek. */
const JAVA_CODE = /^\{\d+\}[\/.?-]\S*$|: (?:PUT|GET|HEAD|LIST|DELETE) ?|^RPC |^[A-Z][\w-]*:$|^(?:Content-|MIME-|BODY|CHARSET|HEADER|UID|RRULE|SHA|AWS4-|EXO2-|HMAC|PBKDF2)|^\(?(?:UID|UNCHANGEDSINCE|CHANGEDSINCE)|^\S+[A-Z.]\S*\.\S+$|^[A-Z][a-z]+(?:[A-Z]+[a-z]+)+$|^[\w.{}]+[/:][\w.{}:/@,\[\]-]*$|session=|^default-src|^[\s;"-]|^m\.box|^GET\\?\n|^window\.|^location\.|^AgendaEvent|^=\?|bytes=|Exception$|^(?:Message|Standard|Incremental|Items|Answer|Owner\.1|NaN|Infinity|TransIP|GoDaddy|FROM|Subject|Bearer \{0\}|Token \{0\}|Not Found|Line too long|Literal too large|UID range too large|bad \w+|Caused by|Connection: close|From:|To:|Date:|Re:|Fwd:)$| delete \{0\}|^SQLite |^\[resourceId|@eigen-cloud$|^application\/|EigenCloudApp|^v=|^(?:ai|box|m|x)\.|^\w+ \{0\}=|^image\/|^<body|^[a-z]+='|^content:|^market:|^android\.|^\(\(\)=>/;

const lijst = (map: string): string[] => fs.readdirSync(path.join(TOP, map), { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
  .map((d) => path.relative(TOP, path.join(d.parentPath, d.name)).replaceAll(path.sep, "/")).filter((f) => /\.(js|html|ts|java)$/.test(f) && !OVERSLAAN.test(f) && !JAVA_OVERSLAAN.test(f)).sort();

/** Per bestand elke tekst die erin staat, met of het zeker tekst is. */
export function teksten(): Map<string, Map<string, boolean>> {
  const uit = new Map<string, Map<string, boolean>>();
  for (const f of MAPPEN.flatMap(lijst)) {
    const gevonden = new Map<string, boolean>(), bron = fs.readFileSync(path.join(TOP, f), "utf8");
    const noteer = (sleutel: string, zeker: boolean) => { if (!f.endsWith(".ts") || !zeker || (!PROTOCOL.test(sleutel) && !DATABASE.test(sleutel))) gevonden.set(sleutel, zeker || !!gevonden.get(sleutel)); return undefined; };
    // Bij TypeScript haalt esbuild het commentaar weg voordat vertaalJs dit ziet.
    if (/^\/\/ taal: niet vertalen/m.test(bron)) continue;
    if (f.endsWith(".html")) vertaalTekst(bron, noteer); else vertaalJs(f.endsWith(".ts") ? transformSync(bron, { loader: "ts", target: "esnext", charset: "utf8" }).code : bron, noteer);
    uit.set(f, gevonden);
  }
  for (const f of JAVA.flatMap(lijst)) {
    const gevonden = new Map<string, boolean>();
    tekstenJava(fs.readFileSync(path.join(TOP, f), "utf8"), (sleutel, zeker) => { if (!zeker || ![PROTOCOL, DATABASE, JAVA_CODE].some((r) => r.test(sleutel))) gevonden.set(sleutel, zeker || !!gevonden.get(sleutel)); return undefined; });
    uit.set(f, gevonden);
  }
  for (const f of fs.readdirSync(path.join(TOP, RES)).filter((x) => x.endsWith(".xml")).sort()) {
    const namen = Object.values(tekstenXml(fs.readFileSync(path.join(TOP, RES, f), "utf8")));
    if (namen.length) uit.set(`${RES}/${f}`, new Map(namen.map((t) => [t, true])));
  }
  // De modellen van de assistent hebben hun uitleg in een eigen bestand.
  const modellen = JSON.parse(fs.readFileSync(path.join(TOP, MODELLEN), "utf8")) as { uitleg?: string }[] | Record<string, { uitleg?: string }[]>;
  uit.set(MODELLEN, new Map(Object.values(modellen).flat().flatMap((m) => (m && typeof m === "object" && m.uitleg ? [[m.uitleg, true] as const] : []))));
  return uit;
}

const boekPad = (taal: string, bestand: string) => path.join(TOP, "taal", taal, `${bestand}.json`);
function boeken(taal: string): Map<string, Record<string, string>> {
  const map = path.join(TOP, "taal", taal);
  return new Map((fs.readdirSync(map, { recursive: true }) as string[]).filter((f) => f.endsWith(".json") && f !== "taal.json")
    .map((f) => [f.slice(0, -5).replaceAll(path.sep, "/"), JSON.parse(fs.readFileSync(path.join(map, f), "utf8"))]));
}
const vakken = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
const tags = (s: string) => (s.match(/<\/?[a-z]+>/g) ?? []).sort().join();

/** De server vertaalt zijn eigen berichten zonder de vertalingen van de schermen (`berichten.ts`). */
const vanServer = (bestand: string) => /^(src|motor)\//.test(bestand);
/** Teksten die overal hetzelfde vertaald zijn. Verschillen ze ("Aan": On of To), dan kiest elk ander bestand zelf. */
function eenduidig(b: Iterable<Record<string, string>>): Map<string, string> {
  const uit = new Map<string, string>(), anders = new Set<string>();
  for (const m of b) for (const [k, v] of Object.entries(m)) if (v) { if (uit.has(k) && uit.get(k) !== v) anders.add(k); uit.set(k, v); }
  for (const k of anders) uit.delete(k);
  return uit;
}

export function ontbreekt(alles = teksten()): { taal: string; bestand: string; sleutel: string }[] {
  return TALEN.filter((t) => t !== BASIS).flatMap((taal) => {
    const b = boeken(taal), overal = eenduidig(b.values()), server = new Set([...b].filter(([f]) => vanServer(f)).flatMap(([, m]) => Object.keys(m).filter((k) => m[k])));
    return [...alles].flatMap(([bestand, m]) => [...m].filter(([s, zeker]) => (zeker ? !(vanServer(bestand) ? server : overal).has(s) && !b.get(bestand)?.[s] : b.get(bestand)?.[s] === "")).map(([sleutel]) => ({ taal, bestand, sleutel })));
  });
}
/** Vertalingen waarin een ingevulde waarde of een tag is weggevallen of verzonnen. */
export function kapot(): string[] {
  return TALEN.filter((t) => t !== BASIS).flatMap((taal) => [...boeken(taal)].flatMap(([bestand, m]) => Object.entries(m)
    .filter(([k, v]) => v && (vakken(k) !== vakken(v) || tags(k) !== tags(v))).map(([k, v]) => `${taal}/${bestand}: ${k} → ${v}`)));
}

/**
 * Een nieuwe tekst komt op een plek die uit de tekst zelf volgt, en nooit onderaan. Onderaan zetten twee voorstellen hun tekst op dezelfde regel;
 * dan botsen ze en moet het tweede helemaal opnieuw door de controles (27-12-2026: bij 33 van de 62 botsingen zat er een vertaalbestand tussen).
 */
export function erbij(m: Record<string, string>, sleutel: string, vertaling: string): Record<string, string> {
  const paren = Object.entries(m), plek = paren.length ? crypto.createHash("sha256").update(sleutel).digest().readUInt32BE() % paren.length : 0;
  return Object.fromEntries([...paren.slice(0, plek), [sleutel, vertaling], ...paren.slice(plek)]);
}

export function bijwerken(): string[] {
  const alles = teksten(), uit: string[] = [], overal = new Set([...alles.values()].flatMap((m) => [...m.keys()]));
  for (const taal of TALEN.filter((t) => t !== BASIS)) {
    for (const [bestand, m] of boeken(taal)) {
      const over = Object.entries(m).filter(([k]) => overal.has(k));
      if (over.length === Object.keys(m).length) continue;
      uit.push(`${taal}/${bestand}: ${Object.keys(m).length - over.length} oude teksten weg`);
      if (over.length) fs.writeFileSync(boekPad(taal, bestand), JSON.stringify(Object.fromEntries(over), null, 1) + "\n"); else fs.rmSync(boekPad(taal, bestand));
    }
    const bekend = eenduidig(boeken(taal).values());
    for (const { bestand, sleutel } of ontbreekt(alles).filter((o) => o.taal === taal)) {
      const pad = boekPad(taal, bestand), m = fs.existsSync(pad) ? JSON.parse(fs.readFileSync(pad, "utf8")) : {};
      if (sleutel in m) continue;
      uit.push(`${taal}/${bestand}: + ${sleutel}`);
      fs.mkdirSync(path.dirname(pad), { recursive: true }); fs.writeFileSync(pad, JSON.stringify(erbij(m, sleutel, bekend.get(sleutel) ?? ""), null, 1) + "\n");
    }
  }
  return uit;
}
