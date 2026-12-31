/**
 * De regels voor waar een bestand staat: hoe langer het niet is gebruikt, hoe goedkoper de plek. Zuivere functies, zonder netwerk of
 * schijf; src/cluster/verdelen.ts voert ze uit.
 *
 *   server    op de schijf van je servers: meteen open. Een groot bestand dat lang niet is geopend gaat eraf, en komt vanzelf terug
 *             zodra iemand het opent (blobs.ts, ensureLocal).
 *   gewoon    de gewone klasse van de object-opslag.
 *   zuinig    een goedkopere klasse die ook meteen leest.
 *   archief   de goedkoopste klasse. Lezen kan pas na uren wachten, dus alleen voor een back-up, en nooit als enige kopie. De enige
 *             uitzondering is wat iemand zelf in het diepe archief zet (src/opslag/archief): dan is wachten de keuze.
 *
 * Hoe snel dat gaat is een trede van het profiel (afweging.ts, `opslag`), of een eigen keuze per soort gegevens (Keuzes). De database, miniaturen en kleine bestanden doen niet mee.
 */
import { inEuro, plaats, type Klasse as Lijstklasse } from "./klassen.js";
import type { StoreConfig } from "./stores.js";

export type Laag = "gewoon" | "zuinig" | "archief";
export interface Tempo {
  /** Zoveel dagen niet gebruikt: van de schijf van de server, en in de werkopslag naar zuinig. */
  dagen: number;
  /** Waar een nieuw bestand in een back-up meteen terechtkomt. Achteraf verplaatsen kan daar niet: de oude versie blijft staan. */
  backup: Laag;
  /** Zelf gearchiveerd, en wanneer. Wat daarna niet meer open was hoeft niet te wachten; anders gelden `dagen` weer. */
  sinds?: number;
  /** Zelf in het diepe archief gezet: elke kopie mag in de klasse waar lezen uren duurt. */
  diep?: boolean;
  /** Er mogen nergens kosten bij komen. In de opslag dus alleen naar een klasse waar lezen gratis is, die geen minimale tijd rekent en die zeker goedkoper is. */
  zonderKosten?: boolean;
}

/** Per trede van `opslag` in het profiel; null = alles direct bij de hand. */
export const TEMPO: (Tempo | null)[] = [null, { dagen: 365, backup: "gewoon" }, { dagen: 90, backup: "zuinig" }, { dagen: 30, backup: "archief" }];

/** Wat je cloud uit zichzelf doet voor wie niets koos (opslag/vanzelf.ts). Hetzelfde object, zodat te zien is dat het de standaard is. */
export const STANDAARD: Tempo = { dagen: 90, backup: "gewoon", zonderKosten: true };

/** Kleinere bestanden blijven op de server: ze nemen weinig ruimte in, en ophalen zou elke mail traag maken. */
export const SERVER_MIN = 1024 ** 2;
/** Kleinere bestanden blijven in de gewone klasse: aanbieders rekenen in de zuinige vaak minstens 128 KB. */
export const KLASSE_MIN = 128 * 1024;
/** Eén verzoek mag hooguit zo'n groot bestand overzetten (S3 CopyObject). */
export const KLASSE_MAX = 5 * 1024 ** 3;

/** Soorten gegevens waar je apart voor kiest, en waar ze staan. De rest (database, miniaturen) blijft altijd snel. */
export const SOORTEN = ["fotos", "mail", "bestanden"] as const;
export type Soort = (typeof SOORTEN)[number];
export const soortVan = (rel: string): Soort | null => (/^mail\/(raw|attachments)\//.test(rel) ? "mail" : rel.startsWith("photos/originals/") ? "fotos" : rel.startsWith("files/") ? "bestanden" : null);
/** Doet dit bestand mee? Alleen wat mensen zelf bewaren; miniaturen, de uitgaande post en uploads die nog lopen niet. */
export const doetMee = (rel: string) => soortVan(rel) !== null;

export const WIJZEN = ["profiel", "snel", "goedkoop", "archief"] as const;
export const DAGEN = [30, 90, 365] as const;
export interface Keuze { wijze: (typeof WIJZEN)[number]; dagen: number }
export type Keuzes = Record<Soort, Keuze>;
/** Het tempo bij een eigen keuze; `profiel` volgt wat het profiel zegt. */
export function tempoBij(k: Keuze | undefined, profiel: Tempo | null): Tempo | null {
  if (!k || k.wijze === "profiel") return profiel;
  return k.wijze === "snel" ? null : { dagen: k.dagen, backup: k.wijze === "archief" ? "archief" : "zuinig" };
}
/** Het tempo per bestand. undefined: hier is niets gekozen, dus blijft het zoals het is. */
export type TempoVan = (rel: string) => Tempo | null | undefined;

/** Vanaf deze grootte telt een bestand als groot. */
export const GROOT = 100e6;
export interface Gebruik { laatst: number; /** Op hoeveel verschillende dagen iemand het opende. */ dagen: number }
/**
 * Hoelang een bestand ongebruikt moet zijn. Met slim aan wegen grootte en gebruik mee: een groot bestand kost het meeste en gaat twee keer
 * zo vroeg; wat iemand op minstens 3 of 10 dagen opende, komt vast nog eens terug en blijft twee of vier keer zo lang.
 */
export function wachtdagen(dagen: number, grootte: number, g: Gebruik | undefined, slim: boolean): number {
  if (!slim) return dagen;
  const n = g?.dagen ?? 0;
  return Math.round(dagen * (n >= 10 ? 4 : n >= 3 ? 2 : grootte >= GROOT ? 0.5 : 1));
}

/** Wat zelf gearchiveerd is en toch weer open was, blijft nog zoveel dagen op de server. */
export const NOG_EVEN = 7;
/** Zoveel dagen wacht dit bestand met dit tempo. De standaard is beloofd als drie maanden, dus die gaat ook voor een groot bestand nooit sneller. */
export const wachtVoor = (t: Tempo, grootte: number, g: Gebruik | undefined, slim: boolean) => Math.max(t.zonderKosten ? t.dagen : 0, wachtdagen(t.dagen, grootte, g, slim));
/** Mag dit nu naar zijn goedkope plek? `laatst`: wat we van mensen weten; `anders`: wat de schijf of de opslag zegt. */
export function rijp(t: Tempo, grootte: number, g: Gebruik | undefined, anders: number, nu: number, slim: boolean): boolean {
  if (t.sinds !== undefined) { const op = g?.laatst ?? 0; return op <= t.sinds || nu - op >= t.dagen * 864e5; }
  return nu - (g?.laatst ?? anders) >= wachtVoor(t, grootte, g, slim) * 864e5;
}

/** Een klasse zoals klassen.ts hem beschrijft, met de prijs van nu. Rekent de aanbieder in dollars, dan zijn `prijs` en `ophalen` onbekend. */
export type Klasse = Lijstklasse & { /** Lezen kost niets, en er is geen minimale tijd of grootte. */ vrij: boolean };
/** Euro per GB om iets uit het archief te halen, waar we dat zeker weten. */
export const terugPrijs = (s: Plek) => klasse(s, "archief")?.ophalen ?? null;

/**
 * Kan een object bij de aanbieder zelf weer naar de gewone klasse? Bij Scaleway niet: een kopie mag alleen naar een koudere klasse. Daar moet de inhoud
 * opnieuw worden gestuurd (https://www.scaleway.com/en/docs/object-storage/storage-classes/understanding-storage-classes/, 31-12-2026).
 */
export const kanWarmer = (s: Plek) => aanbieder(s) !== "scaleway";

export type Plek = Pick<StoreConfig, "name" | "purpose" | "region" | "endpoint" | "zuinig"> & Partial<Pick<StoreConfig, "type" | "eigen">>;
/** Bij welke aanbieder een opslag hoort. Het adres telt mee: 'tweede-opslag' zegt zelf niet waar hij staat. */
export function aanbieder(s: Plek): string | null {
  const host = (() => { try { return new URL(s.endpoint ?? "").host; } catch { return ""; } })();
  if (host.endsWith(".scw.cloud") || s.name.startsWith("scaleway-")) return "scaleway";
  if (host.endsWith(".ovh.net") || s.name.startsWith("ovh-")) return "ovh";
  if (host.endsWith(".amazonaws.com") || s.name.startsWith("aws-")) return "aws";
  return null;
}
/**
 * Waar een opslag staat: twee met hetzelfde antwoord kunnen samen uitvallen, en tellen dus als één plek. De archiefklasse van Scaleway staat altijd
 * in Parijs, welke stad je ook koos (https://www.scaleway.com/en/docs/object-storage/faq/, 30-12-2026). Een map op de server zelf is altijd dezelfde plek.
 */
export function plekVan(s: Plek, laag: Laag = "gewoon"): string {
  if (s.eigen) return `eigen/${s.eigen}`;
  if (s.type === "fs") return "schijf";
  const id = aanbieder(s), host = (() => { try { return new URL(s.endpoint ?? "").hostname; } catch { return ""; } })();
  const wie = id ?? (/^[\d.:[\]a-f]+$/i.test(host) ? host : host.split(".").slice(-2).join(".")) ?? "";
  return `${wie || s.name}/${id === "scaleway" && laag === "archief" ? "fr-par" : s.region ?? ""}`;
}
/** De prijzen van nu uit de eigen prijslijst (prijzen.ts), per "aanbieder/regio". Ontbreekt er een, dan geldt de vaste prijs hierboven. */
const vanNu = new Map<string, Partial<Record<Laag, number>>>();
export const zetOpslagPrijzen = (id: string, regio: string, p: Partial<Record<Laag, number>>) => { vanNu.set(`${id}/${regio}`, p); };
/** Alles vergeten: daarna komt wat er nog geldt er opnieuw in (prijzen.ts). */
export const wisOpslagPrijzen = () => vanNu.clear();
export const opslagPrijs = (s: Plek, laag: Laag) => vanNu.get(`${aanbieder(s)}/${s.region ?? ""}`)?.[laag] ?? null;
export const vastePrijs = (id: string, laag: Exclude<Laag, "gewoon">) => inEuro(id, laag)?.prijs ?? null;

export function klasse(s: Plek, laag: Laag): Klasse | null {
  if (laag === "gewoon") return null;
  const p = plaats(aanbieder(s), s.region), k = p?.[laag]; if (!p || !k) return null;
  const euro = p.munt === "euro";
  return { ...k, prijs: opslagPrijs(s, laag) ?? (euro ? k.prijs : null), ophalen: euro ? k.ophalen : null, vrij: k.ophalen === 0 && !k.dagen && !k.minstens && !k.zetten && !k.lezen };
}
/** De zuinige klasse van deze opslag, als lezen daar geld kost. */
export const betaaldeKlasse = (s: Plek) => { const k = klasse(s, "zuinig"); return k && !k.vrij ? k : null; };

/** Rekent uit wat een klasse onder de streep doet (klassekosten.ts). */
export interface Reken {
  /** Is de zuinige klasse hier voor een bestand van deze grootte echt goedkoper? */
  loont: (s: Plek, grootte: number, t: Tempo | null) => boolean;
  /** Euro per GB per maand die het scheelt, of null als we een prijs niet weten. */
  scheelt: (s: Plek, laag: Exclude<Laag, "gewoon">, grootte: number, t: Tempo | null) => number | null;
}
/** Scheelt de zuinige klasse hier zeker geld, zonder dat er iets bij komt? Weten we een van de prijzen niet, dan is het antwoord nee. */
export function zekerGoedkoper(s: Plek, gewoon: number | null): boolean {
  const k = klasse(s, "zuinig"); return !!k?.vrij && k.prijs !== null && gewoon !== null && k.prijs < gewoon;
}
/** Wat de lijst van de opslag als klasse noemt, in onze lagen. Een klasse die we niet kennen telt als archief: reken er niet op. */
export function laagVan(naam: string | undefined): Laag {
  if (!naam || naam === "STANDARD") return "gewoon";
  return /^(ONEZONE_IA|STANDARD_IA|INTELLIGENT_TIERING|GLACIER_IR|EXPRESS_ONEZONE|HIGH_PERF|REDUCED_REDUNDANCY)$/.test(naam) ? "zuinig" : "archief";
}

/**
 * In welke laag een nieuw bestand in een back-up komt. Archief alleen als een andere opslag hetzelfde bestand altijd meteen kan
 * geven: hooguit één back-up staat in het archief, en er is altijd nog een opslag naast. Naar zuinig alleen als het onder de streep scheelt, behalve als
 * dat voor deze opslag zo is afgesproken (`zuinig`).
 */
export function laagBijSchrijven(t: Tempo | null, s: Plek, alle: Plek[], rel: string, grootte: number, reken?: Reken): Laag {
  const doel = t && t.backup !== "gewoon" ? t.backup : s.zuinig ? "zuinig" : "gewoon";
  if (s.purpose !== "backup" || doel === "gewoon" || alle.length < 2 || grootte < KLASSE_MIN || !doetMee(rel)) return "gewoon";
  if (t?.diep && klasse(s, "archief")) return "archief";
  const eerste = alle.find((x) => x.purpose === "backup" && klasse(x, "archief"));
  if (doel === "archief" && eerste?.name === s.name) return "archief";
  return klasse(s, "zuinig") && (s.zuinig || !reken || reken.loont(s, grootte, t)) ? "zuinig" : "gewoon";
}

export interface Object_ { key: string; size: number; klasse?: string; at?: number }
/** Wat elke opslag heeft: per opslag, per bestand. */
export type Lijsten = Map<string, Map<string, Object_>>;

/** Hoeveel opslagplaatsen dit bestand hebben, met deze grootte, en hoeveel daarvan het meteen kunnen geven. */
export function kopieen(lijsten: Lijsten, rel: string, grootte: number, /** Zo groot als het ingepakt in de opslag staat (klein.ts). */ klein?: number) {
  let aantal = 0, direct = 0;
  for (const l of lijsten.values()) {
    const o = l.get(rel);
    if (!o || (o.size !== grootte && o.size !== klein)) continue;
    aantal++;
    if (laagVan(o.klasse) !== "archief") direct++;
  }
  return { aantal, direct };
}

/** Waar dit bestand met de goede grootte staat: in welke opslag, op welke plek, en of het meteen te lezen is. */
export function plekkenVan(lijsten: Lijsten, configs: Map<string, Plek>, rel: string, grootte: number, klein?: number): { naam: string; plek: string; direct: boolean; at?: number }[] {
  return [...lijsten].flatMap(([naam, l]) => {
    const o = l.get(rel), c = configs.get(naam); if (!c || !o || (o.size !== grootte && o.size !== klein)) return [];
    const laag = laagVan(o.klasse); return [{ naam, plek: plekVan(c, laag), direct: laag !== "archief", ...(o.at ? { at: o.at } : {}) }];
  });
}

/** Mag dit bestand van de schijf van de server? Er moeten twee andere kopieën zijn, en minstens één die meteen leest (tenzij iemand zelf diep koos). */
export function magVanServer(lijsten: Lijsten, rel: string, grootte: number, klein?: number, diep = false) {
  const k = kopieen(lijsten, rel, grootte, klein);
  return k.aantal >= 2 && (diep || k.direct >= 1);
}

/** Wat er verder te weten valt om te kiezen wat er verplaatst. */
export interface Omstandig {
  nu: number;
  /** Elke opslag van deze cloud, om te zien wat in een andere stad staat. */
  alle: Plek[];
  /** Wanneer het bestand op de server voor het laatst open was, of null als het daar niet staat. */
  gebruikt: (rel: string) => number | null;
  /** Wat we van mensen weten; dat gaat voor. */
  gebruik?: (rel: string) => Gebruik | undefined;
  slim?: boolean;
  /** Hoort het bestand er nog? */
  nodig?: (rel: string) => boolean;
  /** De zuinige klasse is hier zeker goedkoper (`zekerGoedkoper`). Alleen dan zet de standaard er iets in. */
  goedkoper?: boolean;
  /** Zonder dit telt elke zuinige klasse als goedkoper. */
  reken?: Reken;
}
/**
 * Welke bestanden in de werkopslag naar een andere klasse moeten. Tempo null: wat zuinig stond gaat terug naar gewoon. Wat in de archiefklasse staat
 * kwam daar door een eigen keuze; is die weg en hoort het bestand er nog, dan moet het eruit. Naar een klasse in één gebouw alleen als er ook een kopie
 * in een andere stad staat. Valt die weg, dan zet de standaard het weer gewoon; een eigen keuze blijft staan. Naar zuinig gaat alleen wat daar onder de
 * streep goedkoper is, en waar een minimale tijd geldt pas wat al zo lang in de opslag staat: iets nieuws gaat eerder weer weg.
 */
export function teVerplaatsen(tempo: TempoVan, s: Plek, lijsten: Lijsten, o: Omstandig): { rel: string; naar: Laag; grootte: number }[] {
  const zuinig = klasse(s, "zuinig"); if (s.purpose !== "replica" || !zuinig) return [];
  const uit: { rel: string; naar: Laag; grootte: number }[] = [], hier = plekVan(s), { nu, slim = false, nodig = () => true } = o;
  const elders = (rel: string, meteen: boolean, grootte?: number) => o.alle.some((c) => {
    const x = c.name === s.name ? undefined : lijsten.get(c.name)?.get(rel), laag = laagVan(x?.klasse);
    return !!x && (grootte === undefined || x.size === grootte) && !(meteen && laag === "archief") && plekVan(c, laag) !== hier;
  });
  for (const [rel, x] of lijsten.get(s.name) ?? []) {
    if (!doetMee(rel) || x.size < KLASSE_MIN || x.size > KLASSE_MAX) continue;
    const laag = laagVan(x.klasse), t = tempo(rel), doel: Laag = t?.diep && klasse(s, "archief") ? "archief" : "zuinig", terug = () => { if (nodig(rel)) uit.push({ rel, naar: "gewoon", grootte: x.size }); };
    if (laag === "archief") { if (!t?.diep) terug(); continue; }
    if (t === undefined) continue;
    if (!t) { if (laag === "zuinig") terug(); continue; }
    if (t.zonderKosten && laag === "zuinig") { if (zuinig.gebouw && !elders(rel, false)) terug(); continue; }
    if (laag === doel || !x.at || (t.zonderKosten && (!o.goedkoper || !zuinig.vrij))) continue;
    if (doel === "zuinig" && (nu - x.at < zuinig.dagen * 864e5 || (o.reken && !o.reken.loont(s, x.size, t)))) continue;
    // De standaard haalt het eerst van de servers. Die kijken dan nog naar de kopie zoals hij al was nagekeken.
    if (!rijp(t, x.size, o.gebruik?.(rel), Math.max(x.at, o.gebruikt(rel) ?? 0), t.zonderKosten ? nu - NOG_EVEN * 864e5 : nu, slim)) continue;
    if (doel === "zuinig" && zuinig.gebouw ? elders(rel, !!t.zonderKosten, x.size) : kopieen(lijsten, rel, x.size).aantal >= 2) uit.push({ rel, naar: doel, grootte: x.size });
  }
  return uit;
}

/** Wat er per laag staat, en wat de opslag per maand kost en zonder verdeling zou kosten (null: prijs onbekend). */
export function telOp(s: Plek, objecten: Iterable<Pick<Object_, "size" | "klasse">>, gewonePrijs: number | null) {
  const bytes: Record<Laag, number> = { gewoon: 0, zuinig: 0, archief: 0 };
  for (const o of objecten) bytes[laagVan(o.klasse)] += o.size;
  const prijs = (l: Laag) => (l === "gewoon" ? gewonePrijs : klasse(s, l)?.prijs ?? null);
  const lagen = (Object.keys(bytes) as Laag[]).filter((l) => bytes[l]);
  const bekend = gewonePrijs !== null && lagen.every((l) => prijs(l) !== null), som = lagen.reduce((a, l) => a + bytes[l], 0);
  return { bytes, kosten: bekend ? lagen.reduce((a, l) => a + (bytes[l] / 1e9) * prijs(l)!, 0) : null, zonder: gewonePrijs === null ? null : (som / 1e9) * gewonePrijs };
}

/**
 * Waar 100 GB nieuwe bestanden met dit tempo uiteindelijk staat, en wat dat per maand scheelt met de gewone klasse. Null als een prijs
 * onbekend is. Volgt dezelfde regels als het bewaren zelf, dus het belooft niets wat je opslag niet kan. Met `reken` telt ook wat lezen kost.
 */
export function per100(t: Tempo | null, alle: Plek[], gewonePrijs: (naam: string) => number | null, reken?: Reken): { lagen: Laag[]; scheelt: number | null } {
  const naast = (s: Plek) => (klasse(s, "zuinig")?.gebouw ? alle.some((x) => plekVan(x) !== plekVan(s)) : alle.length > 1);
  const werk = (s: Plek): Laag => (t && klasse(s, "zuinig") && naast(s) && (!t.zonderKosten || zekerGoedkoper(s, gewonePrijs(s.name))) && (!reken || reken.loont(s, 1e9, t)) ? "zuinig" : "gewoon");
  const lagen = alle.map((s): Laag => (s.purpose === "backup" ? laagBijSchrijven(t, s, alle, "files/x", 1e9, reken) : werk(s)));
  let scheelt: number | null = 0;
  alle.forEach((s, i) => {
    const laag = lagen[i]; if (laag === "gewoon") return;
    const gewoon = gewonePrijs(s.name), nu = klasse(s, laag)?.prijs ?? null, per = reken ? reken.scheelt(s, laag, 1e9, t) : gewoon === null || nu === null ? null : gewoon - nu;
    scheelt = scheelt === null || per === null ? null : scheelt + per * 100;
  });
  return { lagen, scheelt };
}
