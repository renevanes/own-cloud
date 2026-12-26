/**
 * Koppelingen met diensten van buiten: boekhouden, betalen, videobellen. Eigen Cloud bouwt die niet zelf, maar werkt samen met wat iemand
 * al gebruikt.
 *
 * Een dienst meldt zich aan met registreerKoppeling (in een eigen bestand in deze map, en één regel in diensten.ts). Het scherm, het
 * bewaren, het testen en het bericht als een sleutel niet meer werkt gaan daarna vanzelf. Een onderdeel dat een dienst wil gebruiken:
 *
 *   const k = koppelingenVan(userId, "boekhouden")[0];            // wat deze persoon heeft ingesteld
 *   const r = await koppeling(userId, k.id).haal("https://…");    // het verzoek, met de sleutel erbij
 *
 * Wat iemand invult staat versleuteld in de database en gaat nooit terug naar het scherm. `haal` stuurt alleen naar de adressen die de
 * dienst zelf opgeeft, zodat een fout in een onderdeel geen sleutel ergens anders heen kan sturen.
 */
import crypto from "node:crypto";
import type { Readable } from "node:stream";
import { config } from "../config.js";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { isNotLeader } from "../cluster/fence.js";
import { openJson, sealJson } from "../cluster/crypto.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { registreerVertrek } from "../vertrek/index.js";
import { stuur, stuurStroom, veiligAdres, type Reactie } from "../veiligophalen.js";
import { zorgToegang } from "./aanmelden.js";

export const KOPPELINGEN_FEATURE = "koppelingen-v1";
export const SOORTEN = ["boekhouden", "betalen", "videobellen", "bestanden"] as const;
export type Soort = (typeof SOORTEN)[number];
export type Velden = Record<string, string>;

/** Iets wat iemand invult. `geheim` komt nooit terug op het scherm; `adres` moet een https-adres zijn. */
export interface Veld { id: string; naam: string; uitleg?: string; voorbeeld?: string; geheim?: boolean; adres?: boolean; optioneel?: boolean }
export interface Dienst {
  id: string; soort: Soort; naam: string; uitleg: string;
  /** Waar iemand een sleutel maakt of een account opent. */
  site?: string;
  /** Wat iemand daar moet doen, stap voor stap. */
  stappen?: string[];
  velden: Veld[];
  /** Waar `haal` naartoe mag: "moneybird.com", of "*.voorbeeld.nl" voor alles daaronder. Een functie als iemand zelf het adres invult. */
  hosts?: string[] | ((v: Velden) => string[]);
  /** Wat er in de kop van elk verzoek gaat, zoals de sleutel. */
  kop?: (v: Velden) => Record<string, string>;
  /** Iemand logt bij de dienst zelf in (aanmelden.ts). De velden heten dan `id` en `geheim`; in `kop` staat de toegang in `_toegang`. */
  oauth?: () => { aanmelden: string; token: string; /** Wat er verder in het adres van het aanmelden moet, zoals wat je wilt mogen. */ extra?: Record<string, string> };
  /** Alleen voor wie hem maakt: dan kan de eigenaar hem niet met iedereen in de cloud delen. */
  alleenJij?: boolean;
  /** Na het aanmelden, als alles klopt. */
  klaar?: (userId: number, id: string) => void;
  /** Klopt het wat er is ingevuld? Gooi een fout in gewone taal als het niet klopt. De tekst die terugkomt wordt de naam. */
  test?: (k: Koppeling) => Promise<string | void>;
  /** Videobellen: het adres voor een nieuwe vergadering. */
  vergaderlink?: (v: Velden) => string;
  /** Betalen: een link voor één factuur. */
  betalen?: Betalen;
}
export interface Betalen {
  /** `bedrag` in eurocenten. `eens` blijft gelijk zolang we geen antwoord kregen: zo maakt een herhaling geen tweede link. */
  maak: (k: Koppeling, b: { bedrag: number; nummer: string; tekst: string; eens: string }) => Promise<{ extern: string | null; adres: string }>;
  /** Wanneer en hoeveel er betaald is, of null. Zonder `stand` weten we het niet. */
  stand?: (k: Koppeling, extern: string) => Promise<{ dag: string; bedrag: number } | null>;
  /** Daarna kan er niet meer met deze link betaald worden. */
  stop?: (k: Koppeling, extern: string) => Promise<void>;
}

const diensten = new Map<string, Dienst>();
export function registreerKoppeling(d: Dienst) {
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(d.id)) throw new Error(`Ongeldige dienst: ${d.id}`);
  if (diensten.has(d.id)) throw new Error(`Dienst bestaat al: ${d.id}`);
  diensten.set(d.id, d);
}
export const alleDiensten = () => [...diensten.values()];
export const dienst = (id: string) => diensten.get(id);

registreerVertrek({ id: "koppelingen", naam: "Koppelingen", tabellen: ["koppelingen"], eigen: true });
registreerSoort({ id: "cloud.koppeling", onderdeel: "cloud", naam: "Een koppeling werkt niet meer", uitleg: "Bijvoorbeeld omdat een sleutel is ingetrokken of verlopen." });

export const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(KOPPELINGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Koppelingen instellen kan zodra alle dataservers de nieuwste versie draaien." : null);

// ───────── Bewaren ─────────

export interface Rij { id: string; user_id: number; dienst: string; naam: string; velden: string; gedeeld: number; gemaakt: number; gelukt: number | null; fout: string | null }
const sleutel = () => crypto.createHash("sha256").update(`koppelingen:${config.sessionSecret}`).digest();
export const dicht = (id: string, v: Velden) => sealJson(sleutel(), v, `koppeling:${id}`).toString("base64");
export const veldenVan = (r: Pick<Rij, "id" | "velden">): Velden => openJson<Velden>(sleutel(), Buffer.from(r.velden, "base64"), `koppeling:${r.id}`);

/** Van jezelf, en wat de eigenaar van de cloud met iedereen deelt. */
export const rijenVan = (userId: number) => db.prepare("SELECT * FROM koppelingen WHERE user_id = ? OR gedeeld = 1 ORDER BY user_id != ?, gemaakt, id").all(userId, userId) as Rij[];

/** Wat deze persoon heeft ingesteld, eigen koppelingen eerst. Zonder geheimen. */
export const koppelingenVan = (userId: number, soort?: Soort) => rijenVan(userId).flatMap((r) => {
  const d = dienst(r.dienst);
  return d && (!soort || d.soort === soort) ? [{ id: r.id, dienst: d.id, soort: d.soort, naam: r.naam, fout: r.fout, vanMij: r.user_id === userId }] : [];
});

/** Voor "Wie heeft toegang": alles in deze cloud, ook van diensten die deze versie niet meer kent. */
export const alleKoppelingen = () => (db.prepare("SELECT * FROM koppelingen ORDER BY gemaakt, id").all() as Rij[]).map((r) => ({ id: r.id, user_id: r.user_id, naam: r.naam, soort: dienst(r.dienst)?.soort ?? null, gedeeld: !!r.gedeeld, werkt: !r.fout }));

// ───────── Gebruiken ─────────

export interface Opties { methode?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; json?: unknown; formulier?: Record<string, string>; inhoud?: string | Uint8Array; kop?: Record<string, string>; max?: number; tijd?: number }
export interface Uitkomst extends Reactie { ok: boolean; tekst: string; json: <T = unknown>() => T }
export interface Koppeling { id: string; dienst: Dienst; velden: Velden; haal: (url: string, o?: Opties) => Promise<Uitkomst>;
  /** De inhoud van een groot bestand, als stroom. Lees hem uit of sluit hem af. */
  stroom: (url: string) => Promise<{ status: number; kop: Record<string, string>; inhoud: Readable }> }

const past = (host: string, lijst: string[]) => lijst.some((h) => (h.startsWith("*.") ? host.endsWith(h.slice(1)) : host === h));
export function maak(id: string, d: Dienst, velden: Velden, na?: (status: number) => void): Koppeling {
  const naar = async (url: string) => {
    const u = veiligAdres(url), mag = typeof d.hosts === "function" ? d.hosts(velden) : d.hosts ?? [];
    if (!past(u.hostname, mag)) throw new Error(`Koppeling ${d.id} mag niet naar ${u.hostname}`);
    if (d.oauth) await zorgToegang(id, d, velden);
    return u;
  };
  return { id, dienst: d, velden, async stroom(url) {
    const r = await stuurStroom((await naar(url)).href, { kop: d.kop?.(velden) }); na?.(r.status); return r;
  }, async haal(url, o = {}) {
    const u = await naar(url);
    const inhoud = o.json !== undefined ? JSON.stringify(o.json) : o.formulier ? new URLSearchParams(o.formulier).toString() : o.inhoud;
    const soort: Record<string, string> = o.json !== undefined ? { "Content-Type": "application/json" } : o.formulier ? { "Content-Type": "application/x-www-form-urlencoded" } : {};
    const r = await stuur(u.href, { methode: o.methode ?? (inhoud === undefined ? "GET" : "POST"), inhoud, kop: { Accept: "application/json", ...soort, ...o.kop, ...d.kop?.(velden) }, max: o.max, tijd: o.tijd });
    na?.(r.status);
    const tekst = r.data.toString("utf8");
    return { ...r, ok: r.status >= 200 && r.status < 300, tekst, json: <T>() => { try { return JSON.parse(tekst) as T; } catch { throw fout(`${d.naam} gaf geen leesbaar antwoord`, 502); } } };
  } };
}

const NIET_MEER = "De sleutel wordt niet meer aangenomen. Maak een nieuwe en vul die hier in.";
const OPNIEUW = "De aanmelding geldt niet meer. Meld je opnieuw aan.";
/** De eerste keer dat het niet meer werkt, hoort de eigenaar ervan het. */
export function afgewezen(r: Rij, d: Dienst) {
  const nieuw = db.prepare("UPDATE koppelingen SET fout = ? WHERE id = ? AND fout IS NULL").run(d.oauth ? OPNIEUW : NIET_MEER, r.id).changes;
  if (nieuw) meld(r.user_id, "cloud.koppeling", { titel: "Een koppeling werkt niet meer", tekst: r.naam, link: "instellingen/koppelingen", sleutel: `koppeling:${r.id}:${r.gelukt ?? r.gemaakt}` });
}
/** Onthoudt of het nog lukt. Na zelf inloggen betekent 403 dat je daar iets niet mag; de aanmelding is dan nog goed. */
function onthoud(r: Rij, d: Dienst, status: number) {
  const mis = status === 401 || (status === 403 && !d.oauth);
  if (!mis && (status >= 400 || (!r.fout && Date.now() - (r.gelukt ?? 0) < 36e5))) return;
  try {
    if (mis) afgewezen(r, d);
    else db.prepare("UPDATE koppelingen SET fout = NULL, gelukt = ? WHERE id = ?").run(Date.now(), r.id);
  } catch (e) { if (!isNotLeader(e)) throw e; }
}

/** Een koppeling die deze persoon mag gebruiken; anders een fout in gewone taal. */
export function koppeling(userId: number, id: string): Koppeling {
  const r = rijenVan(userId).find((x) => x.id === id), d = r && dienst(r.dienst);
  if (!r || !d) throw fout("Deze koppeling bestaat niet meer", 404);
  return maak(r.id, d, veldenVan(r), (status) => onthoud(r, d, status));
}

/** Een adres voor een videogesprek bij de eerste ingestelde dienst, of null als er geen is. */
export function vergaderlink(userId: number): string | null {
  for (const k of koppelingenVan(userId, "videobellen")) { const { dienst: d, velden } = koppeling(userId, k.id); if (d.vergaderlink) return d.vergaderlink(velden); }
  return null;
}
