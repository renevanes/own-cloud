/**
 * Meer dan één eigen bedrijf. Elke omgeving van het soort bedrijf is dan een zaak met eigen klanten, uren, facturen, btw en bewaarmap.
 *
 * Wat er al was, hoort bij je eerste bedrijf; dat verandert nooit. In `facturen.maker` (en bij offertes en logo's) staat welke zaak het
 * maakte: jij zelf voor je eerste bedrijf, en min het nummer van de omgeving voor elk ander. Zo telt elk bedrijf zijn eigen nummers door.
 * Klanten, bankrekeningen en facturen van leveranciers staan in `omgeving_plek`; uren en ritten horen bij het bedrijf van hun klant.
 *
 * Welk bedrijf er open staat, weet de server uit het verzoek (`inZaak`, in werkSetup). Een lijst of een totaal gebruikt `hier(…)` in zijn
 * SELECT. Wat over één ding gaat, zoals een factuur, kijkt altijd naar het bedrijf van dat ding en nooit naar wat er open staat.
 * Heeft iemand hooguit één bedrijf, dan verandert er niets.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting } from "../db.js";
import { eenmaal } from "../momentopname.js";
import { registreerVertrek } from "../vertrek/index.js";
import { omgevingen, zetPlek, type Omgeving } from "./index.js";

export const ZAKEN_FEATURE = "zaken-v1";
/** `klant` en de rest staan in omgeving_plek. */
export type ZaakDing = "klant" | "uur" | "rit" | "inkoop" | "inkoopsite" | "bank" | "koppeling";
export interface Zaak { id: number; maker: number; naam: string; kleur: string }

registreerVertrek({ id: "zaken", naam: "Gegevens per bedrijf", eigen: true, tabellen: ["factuur_zaken", "btw_zaken"],
  wissen: (wie) => { for (const w of ["administratie", "aanleveren", "boekhouden"]) db.prepare("DELETE FROM settings WHERE key LIKE ?").run(`${w}:${wie}:%`); } });

const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const eersteRij = (me: number) => db.prepare("SELECT omgeving_id FROM omgeving_plek WHERE user_id = ? AND soort = 'zaak' AND ding = '0'").pluck().get(me) as number | undefined;
/** Je bedrijven, het eerste vooraan. */
export const zaken = (me: number): Zaak[] => eenmaal(`zaken:${me}`, () => leesZaken(me));
function leesZaken(me: number): Zaak[] {
  const l = omgevingen(me).filter((o) => o.soort === "bedrijf").sort((a, b) => a.id - b.id); if (l.length < 2) return l.map((o) => ({ id: o.id, maker: me, naam: o.naam, kleur: o.kleur }));
  const vast = eersteRij(me), eerste = l.find((o) => o.id === vast) ?? l[0];
  return [eerste, ...l.filter((o) => o !== eerste)].map((o) => ({ id: o.id, maker: o === eerste ? me : -o.id, naam: o.naam, kleur: o.kleur }));
}
/** Alleen als er iets te kiezen valt: leeg bij hooguit één bedrijf. */
export const meerZaken = (me: number) => { const l = zaken(me); return l.length > 1 ? l : []; };
/** Vóór er een bedrijf bij komt: het bedrijf dat er al was, blijft het eerste. */
export function legEersteVast(me: number) { const [z] = zaken(me); if (z && eersteRij(me) !== z.id) zetPlek(me, "zaak", 0, z.id); }

// ───────── Wat er open staat ─────────

const als = new AsyncLocalStorage<{ me: number; omgeving: number | undefined }>();
/** Alles in `werk` gaat over deze omgeving. */
export const inZaak = <T>(me: number, omgeving: number | undefined, werk: () => T): T => als.run({ me, omgeving }, werk);
const omgevingNu = (me: number) => { const s = als.getStore(); return s?.me === me ? s.omgeving : undefined; };
/** Het bedrijf dat open staat, als er meer zijn. undefined: alles door elkaar. */
export const openZaak = (me: number): Zaak | undefined => { const id = omgevingNu(me); return id === undefined ? undefined : meerZaken(me).find((z) => z.id === id); };
/** De samenwerking die open staat: die heeft uren en ritten, maar geen facturen. */
export const openSamenwerking = (me: number): Omgeving | undefined => { const id = omgevingNu(me); return id === undefined ? undefined : omgevingen(me).find((o) => o.id === id && o.soort === "samenwerking"); };
/** Voor wat je nooit van twee bedrijven bij elkaar mag tellen, zoals de btw. */
export function moetZaak(me: number) { if (meerZaken(me).length && !openZaak(me)) throw fail(428, "Kies eerst een bedrijf."); }
/** Eén keer per bedrijf, of gewoon één keer als er een open staat of als er maar één is. */
export function perZaak(me: number, werk: (z?: Zaak) => void) { const l = meerZaken(me), nu = openZaak(me); if (l.length && !nu) for (const z of l) inZaak(me, z.id, () => werk(z)); else werk(nu); }
/** Een instelling die per bedrijf anders is. Je eerste bedrijf houdt de gewone. */
export const zaakSleutel = (me: number, wat: string, z = openZaak(me)) => (z && z.maker !== me ? `${wat}:${me}:${z.id}` : `${wat}:${me}`);

// ───────── Waar iets bij hoort ─────────

/** Wie de volgende factuur maakt. */
export const maakt = (me: number) => openZaak(me)?.maker ?? me;
/** Van iemand overgenomen, of van een bedrijf dat er niet meer is: dan maak jij hem. */
export const makerVoor = (me: number, maker: number) => (meerZaken(me).some((z) => z.maker === maker) ? maker : me);
export const zaakVanMaker = (me: number, maker: number) => { const l = meerZaken(me); return l.find((z) => z.maker === maker) ?? l[0]; };
/** Bij welk bedrijf hoort dit? undefined bij hooguit één bedrijf. */
export function zaakVan(me: number, soort: ZaakDing, ding: string): Zaak | undefined {
  const l = meerZaken(me); if (!l.length) return undefined;
  const id = db.prepare("SELECT omgeving_id FROM omgeving_plek WHERE user_id = ? AND soort = ? AND ding = ?").pluck().get(me, soort, ding) as number | undefined;
  return l.find((z) => z.id === id) ?? l[0];
}
/** Hetzelfde voor een hele lijst, met één vraag aan de database. */
export function zakenPer(me: number, soort: ZaakDing): (ding: string) => Zaak | undefined {
  const l = meerZaken(me); if (!l.length) return () => undefined;
  const plek = new Map(db.prepare("SELECT ding, omgeving_id FROM omgeving_plek WHERE user_id = ? AND soort = ?").raw().all(me, soort) as [string, number][]);
  return (ding) => { const id = plek.get(ding); return l.find((z) => z.id === id) ?? l[0]; };
}
/** Zet iets nieuws bij een bedrijf: `id` als iemand het koos, anders wat er open staat. Bij je eerste bedrijf hoort het vanzelf. */
export function zetZaak(me: number, soort: ZaakDing, ding: string, id = openZaak(me)?.id) {
  if (id === undefined) return;
  const z = meerZaken(me).find((x) => x.id === id); if (!z) throw fail(400, "Dit bedrijf bestaat niet meer");
  zetPlek(me, soort, ding, z.id);
}

const plek = (me: number, soort: ZaakDing, kolom: string) => `COALESCE((SELECT omgeving_id FROM omgeving_plek WHERE user_id = ${Number(me)} AND soort = '${soort}' AND ding = ${kolom}), 0)`;
const gelijk = (links: string, rechts: number) => [" AND", links, "=", rechts].join(" ");
/** Achter een WHERE: alleen wat bij het bedrijf hoort dat open staat. `kolom` en `klant` zijn kolommen, nooit invoer. */
export function hier(me: number, soort: ZaakDing | "maker", kolom: string, klant?: string): string {
  const samen = klant ? openSamenwerking(me) : undefined; if (samen && soort !== "maker") return gelijk(plek(me, soort, kolom), samen.id);
  const z = openZaak(me); if (!z) return "";
  const anders = meerZaken(me).filter((x) => x.id !== z.id), eerste = z.maker === me;
  if (soort === "maker") return eerste ? ` AND ${kolom} NOT IN (${anders.map((x) => x.maker).join(",")})` : gelijk(kolom, z.maker);
  const waar = klant ? `CASE WHEN ${klant} IS NULL THEN ${plek(me, soort, kolom)} ELSE ${plek(me, "klant", klant)} END` : plek(me, soort, kolom);
  return eerste ? ` AND ${waar} NOT IN (${anders.map((x) => x.id).join(",")})` : gelijk(waar, z.id);
}
/** Uren en ritten zonder klant horen waar je ze schreef; in een samenwerking onthouden we dat ook met een klant erbij. */
export function plaatsUur(me: number, soort: "uur" | "rit", id: string, klant: string | null) {
  const o = openSamenwerking(me)?.id ?? (klant ? undefined : openZaak(me)?.id); if (o !== undefined) zetPlek(me, soort, id, o);
}

// ───────── Een klant naar een ander bedrijf ─────────

/** Reken de concepten van een maker opnieuw uit: een ander bedrijf kan andere btw-regels hebben (src/facturen, src/offertes). */
export const naVerhuizen: ((me: number, maker: number) => void)[] = [];
/** Wat al een nummer heeft, blijft bij het bedrijf dat het maakte. Open uren en concepten gaan mee. */
export function verhuisKlant(me: number, klant: string, id: number) {
  zetZaak(me, "klant", klant, id); const maker = zaakVan(me, "klant", klant)!.maker;
  db.prepare("UPDATE facturen SET maker = ? WHERE user_id = ? AND klant_id = ? AND definitief IS NULL AND soort = 'factuur'").run(maker, me, klant);
  db.prepare("UPDATE offertes SET maker = ? WHERE user_id = ? AND klant_id = ? AND nummer IS NULL").run(maker, me, klant);
  for (const f of naVerhuizen) f(me, maker);
}

/** Waarom deze omgeving nu niet weg kan of geen bedrijf meer kan zijn, of null. */
export function zaakBlijft(me: number, omgeving: number): string | null {
  const l = meerZaken(me), z = l.find((x) => x.id === omgeving); if (!z) return null;
  if (z.maker === me) return `${z.naam} is je eerste bedrijf. Dat kan pas weg als je andere bedrijven weg zijn. Je kunt het wel een andere naam geven.`;
  const er = db.prepare(`SELECT 1 FROM facturen WHERE maker = ? AND definitief IS NOT NULL UNION ALL SELECT 1 FROM offertes WHERE maker = ? AND nummer IS NOT NULL UNION ALL SELECT 1 FROM btw_zaken WHERE maker = ?
    UNION ALL SELECT 1 FROM inkoop i WHERE i.user_id = ? AND i.status = 'goed' AND ${plek(me, "inkoop", "i.id")} = ? LIMIT 1`).get(z.maker, z.maker, z.maker, me, z.id);
  return er ? `${z.naam} heeft een eigen administratie met facturen, offertes of btw. Die moet je bewaren en kan niet bij een ander bedrijf. Je kunt ${z.naam} wel een andere naam geven.` : null;
}
/** Een bedrijf zonder eigen administratie verdwijnt: klanten en concepten gaan naar `naar`, of anders naar je eerste bedrijf. */
export function ruimZaakOp(me: number, omgeving: number, naar?: number) {
  const l = meerZaken(me), z = l.find((x) => x.id === omgeving), doel = l.find((x) => x.id === naar) ?? l[0]; if (!z || z === doel) return;
  for (const t of ["facturen", "offertes", "bestelformulieren", "bestellingen"]) db.prepare(`UPDATE ${t} SET maker = ? WHERE maker = ?`).run(doel.maker, z.maker);
  db.prepare(`UPDATE omgeving_plek SET omgeving_id = ? WHERE user_id = ? AND omgeving_id = ? AND soort IN ('klant','uur','rit','inkoop','inkoopsite','bank','koppeling')`).run(doel.id, me, z.id);
  db.prepare("DELETE FROM factuur_zaken WHERE maker = ?").run(z.maker);
  for (const f of naVerhuizen) f(me, doel.maker);
}

/** Waar de administratie van dit bedrijf in Bestanden staat, als die er al is. */
export const mapSleutel = (me: number, z: Zaak) => `administratie:${me}:${z.id}`;
export const mapNummer = (me: number, z: Zaak) => Number(getSetting(mapSleutel(me, z))) || null;
export const zakenDicht = () => (runtime.featureMissing(ZAKEN_FEATURE) ? "Je servers worden nog bijgewerkt. Een tweede bedrijf kan zodra alle dataservers de nieuwste versie draaien." : null);
/** Mag dit bedrijf deze koppeling gebruiken? Geld en boekingen gaan zo nooit naar het verkeerde bedrijf. Wat de eigenaar deelt, is voor je eerste bedrijf. */
export function koppelingBij(me: number, k: { id: string; vanMij: boolean }, maker: number): boolean {
  if (!meerZaken(me).length) return true;
  return k.vanMij ? zaakVan(me, "koppeling", k.id)!.maker === makerVoor(me, maker) : makerVoor(me, maker) === me;
}
