/**
 * Alle onderdelen: elk ding dat bij een aanbieder of in je cloud bestaat (een server, een schijf, een adres, een bucket …), met alles wat
 * ervan bekend is en waar het aan vastzit.
 *
 *  - bij/<aanbieder>.ts  leest het account bij een aanbieder, met alleen lezende verzoeken. De adapter geeft `haal` mee, dus dit weet niets van sleutels.
 *  - eigen.ts            wat je cloud zelf weet: rol, versie, waarvoor een opslag dient.
 *  - samen.ts            legt die twee bij elkaar: wat zit waaraan vast, wat hoort bij je cloud, en wat staat anders dan je cloud het instelde.
 *  - bewaard.ts          de tabellen, ook wat er in de loop van de tijd veranderde. Voor wie alleen de lijst nodig heeft: `alles(svc)`.
 *  - prijs.ts            wat een onderdeel per maand kost, en voor Kosten wat er is achtergebleven.
 *  - ronde.ts            de leider haalt het elk uur op, en na werk aan je servers.
 *  - routes.ts           wat het scherm (web/features/onderdelen.js) vraagt.
 *
 * Van een sleutel of wachtwoord staat hier nooit de inhoud (schoon.ts).
 */
export const SOORTEN = ["server", "schijf", "kopie", "adres", "netwerk", "firewall", "opslag", "sleutel", "dns", "certificaat", "overig", "apparaat"] as const;
export type Soort = (typeof SOORTEN)[number];
/** aan/uit voor een server; vast/los voor iets wat ergens aan hangt; goed als het er gewoon is. */
export type Stand = "aan" | "uit" | "vast" | "los" | "goed" | "bezig" | "fout";
export type Waarde = string | number | boolean | string[];

/**
 * Wat we van een onderdeel in gewone woorden laten zien. De naam ervan staat in het scherm (web/features/onderdelen.js); een nieuw feit zet je
 * op allebei de plekken (test/onderdelen.test.ts let daarop).
 */
export const FEITEN = [
  "ipv4", "ipv6", "prive", "omgekeerd", "datacenter", "besturing", "start", "beveiligd", "versleuteld", "back-ups", "firewall", "regels", "bereik", "snelheid",
  "bron", "wis-mee", "vast-adres", "records", "naamservers", "vingerafdruk", "omschrijving", "verkeer-inbegrepen", "stand-daar",
  // Wat je cloud zelf weet.
  "rol", "stemsleutel", "versie", "status", "mail-open", "fw-stand", "eigen-machine", "cloudadres", "doel", "adres", "map", "bezet", "uitgever", "geldig-van", "geldig-tot", "namen",
  // Van een eigen apparaat; behalve wat het doet pas opgezocht als je kijkt (routes.ts).
  "taken", "gezien", "bereikbaar", "kopie-tot",
] as const;
export type Feit = (typeof FEITEN)[number];
export type Feiten = Partial<Record<Feit, Waarde>>;

/** Waar het aan vastzit, bij dezelfde aanbieder: het nummer zoals het daar heet. */
export interface Band { soort: Soort; nummer: string }
export interface RuwOnderdeel {
  soort: Soort;
  /** Het nummer bij de aanbieder. Van een server precies het nummer in de tabel nodes (`serverNummer`). */
  nummer: string;
  naam: string;
  regio?: string | null;
  stand?: Stand;
  /** Formaat of soort, zoals de aanbieder het noemt. */
  type?: string | null;
  cpus?: number | null; ramGb?: number | null; gb?: number | null;
  /** Euro per maand, alleen als de aanbieder dat bij dit onderdeel zelf zegt. */
  maand?: number | null;
  gemaakt?: number | null;
  /** Labels die je cloud erop zette, om te zien van wie het is. */
  labels?: Record<string, string>;
  aan?: Band[];
  feiten?: Feiten;
  /** Alles wat de aanbieder erover zegt. Gaat eerst langs schoon.ts. */
  ruw?: unknown;
}
/** Wat niet te lezen was: `mag-niet` = de sleutel mag het niet zien, `lukte-niet` = nu even niet. */
export interface Gemist { soort: Soort; waarom: "mag-niet" | "lukte-niet"; plek?: string }
/** `gevraagd`: welke soorten zijn nagekeken. Alleen daarvan weten we dat iets er niet meer is. */
export interface Gelezen { onderdelen: RuwOnderdeel[]; gevraagd: Soort[]; gemist: Gemist[] }

/** Eén lezend verzoek (GET). Gaat het mis, dan een fout met `status`. */
export type Haal = (pad: string) => Promise<any>;
/** Leest één soort. Mag dat niet of lukt het niet, dan gaat de rest gewoon door. */
export type Lees = (soort: Soort, haal: () => Promise<RuwOnderdeel[]>, plek?: string) => Promise<void>;

export class LeesFout extends Error { constructor(bericht: string, readonly status: number) { super(bericht); } }
/** De foutcode, ook van de adapters die hem alleen in de tekst zetten ("GET … → 403 …" of "403 …"). */
export function statusVan(e: unknown): number {
  const s = (e as { status?: unknown })?.status;
  if (typeof s === "number" && s) return s;
  return Number(/(?:^|→ )(\d{3})(?: |$)/.exec(String((e as Error)?.message ?? ""))?.[1] ?? 0);
}

/** Verzamelt wat een lezer vindt. Verschillende soorten gaan tegelijk, maar hooguit vier verzoeken naast elkaar. */
export async function verzamel(werk: (lees: Lees) => Promise<void> | void): Promise<Gelezen> {
  const uit: Gelezen = { onderdelen: [], gevraagd: [], gemist: [] }, lopend: Promise<void>[] = [], rij: (() => void)[] = [];
  let bezig = 0;
  const beurt = async () => { if (bezig >= 4) await new Promise<void>((r) => rij.push(r)); bezig++; };
  const lees: Lees = (soort, haal, plek) => {
    if (!uit.gevraagd.includes(soort)) uit.gevraagd.push(soort);
    const p = (async () => {
      await beurt();
      try { uit.onderdelen.push(...await haal()); } catch (e) {
        const s = statusVan(e);
        // 404, 405 en 501: dit onderdeel bestaat hier niet. Dat is geen gemis.
        if (![404, 405, 501].includes(s)) uit.gemist.push({ soort, waarom: s === 401 || s === 403 ? "mag-niet" : "lukte-niet", ...(plek ? { plek } : {}) });
      } finally { bezig--; rij.shift()?.(); }
    })();
    lopend.push(p); return p;
  };
  await werk(lees);
  // Er kan tijdens het wachten nog iets bij komen.
  for (let n = -1; n !== lopend.length;) { n = lopend.length; await Promise.all(lopend); }
  return uit;
}

/** Een server zoals hij in de tabel nodes staat. Bij Scaleway zit er ook het nummer van het adres achter; dat kan veranderen. */
export const serverNummer = (serverId: string) => serverId.split("/").slice(0, 2).join("/");

/** Labels als lijst ("cluster=x" of "cluster:x") of als object, naar één vorm. */
export function labelsVan(l: unknown): Record<string, string> {
  if (Array.isArray(l)) return Object.fromEntries(l.flatMap((x) => {
    if (x && typeof x === "object") { const o = x as Record<string, unknown>, k = o.key ?? o.Key; return typeof k === "string" ? [[k, String(o.value ?? o.Value ?? "")]] : []; }
    const m = /^([^=:]+)[=:](.*)$/s.exec(String(x)); return [m ? [m[1], m[2]] : [String(x), ""]];
  }));
  return l && typeof l === "object" ? Object.fromEntries(Object.entries(l).map(([k, v]) => [k, String(v)])) : {};
}
export const tijdstip = (t: unknown): number | null => { const n = typeof t === "number" ? (t > 1e11 ? t : t * 1000) : Date.parse(String(t ?? "")); return Number.isFinite(n) && n > 0 ? n : null; };
export const lijst = (x: unknown): any[] => (Array.isArray(x) ? x : []);
export const teksten = (...x: unknown[]) => (x.flat(4) as unknown[]).filter((t): t is string => typeof t === "string" && t !== "");
/** Eén regel van een firewall: "in|ja|tcp|443". Het scherm maakt er een zin van, in de taal van wie kijkt. Zonder poort en protocol is het wat er met de rest gebeurt. */
export const regel = (richting: "in" | "uit", mag: boolean, protocol?: unknown, poort?: unknown) => [richting, mag ? "ja" : "nee", protocol ?? "", poort ?? ""].map(String).join("|");
export const poorten = (van: unknown, tot: unknown) => (van === undefined || van === null || van === "" ? "" : String(tot ?? van) === String(van) ? String(van) : `${van}-${tot}`);
/** Alleen wat echt bekend is. */
export const bekend = (f: Record<string, unknown>): Feiten => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length))) as Feiten;
