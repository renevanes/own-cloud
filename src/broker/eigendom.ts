/**
 * Van wie is een domeinnaam? De DNS van alle klanten, en van de Dienst zelf, staat in één account bij deSEC, en alle geregistreerde
 * domeinen in één account bij Openprovider. Bij het klaarzetten, vrijgeven of verhuizen is "het bestaat al" dus geen bewijs dat het van
 * deze klant is. Een bestelling mag alleen bij een zone of een domein die zij zelf aanmaakte, of een eerdere bestelling van dezelfde klant.
 *
 * `zoneBegonnen` en `domeinBegonnen` staan in de bestelling vlak voordat we iets aanmaken: valt de Dienst daarna even weg, dan herkent
 * hij het bij de volgende poging als eigen werk.
 */
import { type Db, type OrderRow, getOrder, orderState, patchState } from "./db.js";
import type { Ctx } from "./context.js";
import { ApiError } from "./aanroep.js";
import { APART } from "./apart/soort.js";

/** De domeinnaam is al van iemand anders. Opnieuw proberen helpt niet; een medewerker kijkt ernaar. */
export class BezetError extends ApiError {
  constructor(domein: string) { super("Dienst", 409, `${domein} is bij ons al in gebruik. Is deze domeinnaam van jou? Neem dan contact met ons op.`); }
}

/** De naam zelf en wat erboven ligt: wie "cloud.x.nl" krijgt, neemt een stukje over van wie "x.nl" heeft. */
const metBoven = (domein: string) => { const d = domein.split("."); return d.slice(0, -1).map((_, i) => d.slice(i).join(".")); };

/** Andere bestellingen (niet alleen hulp) voor precies dit domein. */
const andere = (db: Db, domein: string, niet: string | null) =>
  db.prepare("SELECT * FROM orders WHERE domain = ? AND bundle <> ? AND id <> ?").all(domein, APART, niet ?? "") as OrderRow[];
const maakteZone = (o: OrderRow) => { const s = orderState(o); return !!(s.zone || s.zoneBegonnen); };

/** Heeft een andere klant nu de zone van dit domein? Dan is die van deze bestelling (een oude, of een overgestapte) voorbij. */
export const zoneVanAnder = (db: Db, o: OrderRow) =>
  andere(db, o.domain, o.id).some((x) => x.customer_id !== o.customer_id && !["awaiting_payment", "cancelled"].includes(x.status) && !!orderState(x).zone);

/** Welke van deze namen heeft al een zone die niet van deze klant is? Ook te vragen bij het bestellen, vóór er betaald wordt. */
export async function domeinBezet(ctx: Ctx, klant: string, domein: string, namen = metBoven(domein)): Promise<string | null> {
  for (const naam of namen) {
    const eigen = andere(ctx.db, naam, null).some((x) => x.customer_id === klant && maakteZone(x));
    if (!eigen && await ctx.apis.desec.bestaat(naam)) return naam;
  }
  return null;
}

/** Kan er al een zone van deze klant zijn: van deze bestelling, of van een eerdere voor hetzelfde domein? */
export const kentZone = (db: Db, o: OrderRow) => maakteZone(getOrder(db, o.id)!) || andere(db, o.domain, o.id).some((x) => x.customer_id === o.customer_id && maakteZone(x));

/** Vlak voor het ophalen of aanmaken van de zone: gooit als hij van iemand anders is, en legt anders vast dat wij hem gaan maken. */
export async function claimZone(ctx: Ctx, o: OrderRow) {
  if (zoneVanAnder(ctx.db, o)) throw new BezetError(o.domain);
  if (maakteZone(getOrder(ctx.db, o.id)!)) return;
  // Een gratis adres hoort juist onder de zone van de Dienst.
  const naam = await domeinBezet(ctx, o.customer_id, o.domain, o.domain_mode === "sub" ? [o.domain] : undefined);
  if (naam) throw new BezetError(naam);
  patchState(ctx.db, o.id, { zoneBegonnen: true });
}
/** Mag deze bestelling de zone weghalen? Alleen als zij hem maakte en niemand anders hem nu gebruikt. */
export const magZoneWeg = (db: Db, o: OrderRow) => maakteZone(o) && !andere(db, o.domain, o.id).some((x) => !["awaiting_payment", "cancelled"].includes(x.status) && maakteZone(x));

/** Hoort dit geregistreerde domein bij deze bestelling, of bij een eerdere van dezelfde klant? */
export function eigenDomein(db: Db, o: OrderRow, id: number | string) {
  const s = orderState(o), rest = andere(db, o.domain, o.id).filter((x) => String(orderState(x).opDomainId ?? "") === String(id));
  if (s.opDomainId) return String(s.opDomainId) === String(id);
  return rest.length ? rest.every((x) => x.customer_id === o.customer_id) : !!s.domeinBegonnen;
}
/** Het domein van deze bestelling in ons account, of null als het er niet is of van iemand anders is. */
export async function zoekEigenDomein(ctx: Ctx, o: OrderRow): Promise<number | string | null> {
  const st = orderState(o);
  if (st.opDomainId) return st.opDomainId;
  const id = await ctx.apis.openprovider.findDomainId(o.domain);
  if (!id || !eigenDomein(ctx.db, o, id)) return null;
  patchState(ctx.db, o.id, { opDomainId: id });
  return id;
}

/** Kan deze Dienst domeinnamen registreren en verhuizen? Zonder Openprovider niet: dan neemt een klant een adres van de Dienst of zijn eigen domeinnaam. */
export const domeinenKan = (ctx: Ctx) => !!ctx.cfg.openprovider.username;
export const GEEN_DOMEINEN = "Deze aanbieder registreert geen domeinnamen. Kies een adres van de aanbieder, of een domeinnaam die je al hebt.";
