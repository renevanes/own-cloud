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
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { isNotLeader } from "../cluster/fence.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { eisKoppelen, magKoppelen } from "../rechten/doen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { stuur, stuurIn, stuurStroom, veiligAdres } from "../veiligophalen.js";
import { zorgToegang } from "./aanmelden.js";
import { trekAllesIn } from "./intrekken.js";
import { type Soort, type Velden, type Dienst, dienst, fout, type Rij, veldenVan, type Koppeling, afgewezen } from "./basis.js";

export const KOPPELINGEN_FEATURE = "koppelingen-v1";

registreerVertrek({ id: "koppelingen", naam: "Koppelingen", tabellen: ["koppelingen"], wissen: trekAllesIn, eigen: true });
registreerSoort({ id: "cloud.koppeling", onderdeel: "cloud", naam: "Een koppeling werkt niet meer", uitleg: "Bijvoorbeeld omdat een sleutel is ingetrokken of verlopen.",
  doen: ["Open de koppeling. Daar staat wat er mis is.", "Meld je opnieuw aan, of vul een nieuwe sleutel in."], knop: "Naar Koppelingen",
  nu: ({ sleutel }) => {
    const r = db.prepare("SELECT fout FROM koppelingen WHERE id = ?").get(sleutel?.split(":")[1] ?? "") as { fout: string | null } | undefined;
    return r?.fout ? { klaar: false, tekst: r.fout } : { klaar: true, tekst: r ? "De koppeling werkt weer." : "Deze koppeling is er niet meer." };
  } });

export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(KOPPELINGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Koppelingen instellen kan zodra alle dataservers de nieuwste versie draaien." : null);

// ───────── Bewaren ─────────

/** Mag wie deze koppeling maakte geen diensten (meer) koppelen, dan staat hij stil: ook voor wie hem deelde. */
const magNiet = (r: Rij, d: Dienst) => !d.verborgen && !d.doorEigenaar && !magKoppelen(r.user_id);
/** Van jezelf, en wat de eigenaar van de cloud met iedereen deelt. */
export const rijenVan = (userId: number) => db.prepare("SELECT * FROM koppelingen WHERE user_id = ? OR gedeeld = 1 ORDER BY user_id != ?, gemaakt, id").all(userId, userId) as Rij[];

/** Wat deze persoon heeft ingesteld, eigen koppelingen eerst. Zonder geheimen. */
export const koppelingenVan = (userId: number, soort?: Soort) => rijenVan(userId).flatMap((r) => {
  const d = dienst(r.dienst);
  return d && !d.verborgen && !magNiet(r, d) && (!soort || d.soort === soort) ? [{ id: r.id, dienst: d.id, soort: d.soort, naam: r.naam, fout: r.fout, vanMij: r.user_id === userId }] : [];
});

/** Voor "Wie heeft toegang": alles in deze cloud, ook van diensten die deze versie niet meer kent. */
export const alleKoppelingen = () => (db.prepare("SELECT * FROM koppelingen ORDER BY gemaakt, id").all() as Rij[]).filter((r) => !dienst(r.dienst)?.verborgen).map((r) => ({ id: r.id, user_id: r.user_id, naam: r.naam, dienst: r.dienst, soort: dienst(r.dienst)?.soort ?? null, gedeeld: !!r.gedeeld, werkt: !r.fout }));

// ───────── Gebruiken ─────────

const past = (host: string, lijst: string[]) => lijst.some((h) => (h.startsWith("*.") ? host.endsWith(h.slice(1)) : host === h));
export function maak(id: string, d: Dienst, velden: Velden, na?: (status: number) => void): Koppeling {
  const naar = async (url: string) => {
    const u = veiligAdres(url), mag = typeof d.hosts === "function" ? d.hosts(velden) : d.hosts ?? [];
    if (!past(u.hostname, mag)) throw new Error(`Koppeling ${d.id} mag niet naar ${u.hostname}`);
    if (d.oauth) await zorgToegang(id, d, velden);
    await d.toegang?.(id, velden);
    return u;
  };
  return { id, dienst: d, velden, async stroom(url, kop) {
    const r = await stuurStroom((await naar(url)).href, { kop: { ...kop, ...d.kop?.(velden) } }); na?.(r.status); return r;
  }, async breng(url, inhoud, kop) {
    const r = await stuurIn((await naar(url)).href, inhoud, { ...kop, ...d.kop?.(velden) }); na?.(r.status); return r;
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

/** Onthoudt of het nog lukt. Na zelf inloggen betekent 403 dat je daar iets niet mag; de aanmelding is dan nog goed. */
function onthoud(r: Rij, d: Dienst, status: number) {
  const mis = status === 401 || (status === 403 && !d.oauth && !d.deels);
  if (!mis && (status >= 400 || (!r.fout && Date.now() - (r.gelukt ?? 0) < 36e5))) return;
  try {
    if (mis && d.geweigerd) d.geweigerd(veldenVan(r), r.id); else if (mis) afgewezen(r, d);
    else db.prepare("UPDATE koppelingen SET fout = NULL, gelukt = ? WHERE id = ?").run(Date.now(), r.id);
  } catch (e) { if (!isNotLeader(e)) throw e; }
}

/** Een koppeling die deze persoon mag gebruiken; anders een fout in gewone taal. */
export function koppeling(userId: number, id: string): Koppeling {
  const r = rijenVan(userId).find((x) => x.id === id), d = r && dienst(r.dienst);
  if (!r || !d) throw fout("Deze koppeling bestaat niet meer", 404);
  if (magNiet(r, d)) eisKoppelen(r.user_id);
  return maak(r.id, d, veldenVan(r), (status) => onthoud(r, d, status));
}

/** Een adres voor een videogesprek bij de eerste ingestelde dienst, of null als er geen is. */
export function vergaderlink(userId: number): string | null {
  for (const k of koppelingenVan(userId, "videobellen")) { const { dienst: d, velden } = koppeling(userId, k.id); if (d.vergaderlink) return d.vergaderlink(velden); }
  return null;
}
