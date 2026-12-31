/**
 * Wat elke soort opslag bij een aanbieder echt kost: bewaren, eruit halen, verzoeken, en de tijd en grootte die je minstens betaalt. Eén lijst, met bij
 * elke prijs waar hij vandaan komt en wanneer hij is nagekeken. Zonder btw. Verkeer naar buiten is in elke klasse gelijk en staat in tarieven.ts.
 *
 * Wie hier niet staat heeft één klasse (Hetzner, UpCloud) of geeft de andere nog niet vrij (Exoscale, 24-12-2026). Of een klasse ook voordeliger is,
 * rekent klassekosten.ts uit.
 */
export interface Klasse {
  /** Zo noemt de opslag hem zelf. */
  naam: string;
  /** Per GB per maand; null = dat weten we niet. */
  prijs: number | null;
  /** Per GB die je eruit haalt; null = dat weten we niet. */
  ophalen: number | null;
  /** Zoveel dagen betaal je minstens, ook als het bestand eerder weg is. */
  dagen: number;
  /** Een kleiner bestand telt als zoveel bytes. */
  minstens: number;
  /** Per 1000 keer erin zetten, en per 1000 keer lezen. */
  zetten: number; lezen: number;
  /** Staat in één gebouw: alleen als het ook in een andere stad staat. */
  gebouw?: true;
  bron: string; op: string;
}
/** `waar`: bij welke regio's dit hoort; de eerste die past geldt. */
interface Plaats { waar?: RegExp; munt: "euro" | "dollar"; gewoon: number | null; zuinig?: Klasse; archief?: Klasse }

const GIB = 1.073741824, OP = "2026-12-31", GRATIS = { dagen: 0, minstens: 0, zetten: 0, lezen: 0 };
const SCW = "https://www.scaleway.com/en/pricing/storage/", OVH = "https://www.ovhcloud.com/en-ie/public-cloud/prices/", AWS = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-central-1/index.json";
/** One Zone kost € 0,000011 per GB per uur. Een minimale tijd staat nergens in hun uitleg. */
const ONEZONE: Klasse = { naam: "ONEZONE_IA", prijs: 0.00803, ophalen: 0, ...GRATIS, gebouw: true, bron: SCW, op: OP };
const ovhZuinig = (gib: number): Klasse => ({ naam: "STANDARD_IA", prijs: gib / GIB, ophalen: 0.004 / GIB, ...GRATIS, dagen: 30, bron: OVH, op: OP });

const LIJST: Record<string, Plaats[]> = {
  // Glacier is er alleen in Parijs en Amsterdam (https://www.scaleway.com/en/docs/object-storage/concepts/).
  scaleway: [
    { waar: /^(nl-ams|fr-par)$/, munt: "euro", gewoon: 0.01606, zuinig: ONEZONE, archief: { naam: "GLACIER", prijs: 0.00254, ophalen: 0.009, ...GRATIS, bron: SCW, op: OP } },
    { munt: "euro", gewoon: 0.01606, zuinig: ONEZONE },
  ],
  // Parijs en Milaan staan in drie gebouwen, de rest in één. Beide klassen staan dan in hetzelfde gebouw, dus dat verandert niet.
  ovh: [
    { waar: /^eu-(west-par|south-mil)/i, munt: "euro", gewoon: 0.0139941 / GIB, zuinig: ovhZuinig(0.0094973) },
    { munt: "euro", gewoon: 0.0070956 / GIB, zuinig: ovhZuinig(0.0040004) },
  ],
  // Frankfurt. Elders zijn de bedragen anders, maar niet welke van de twee het voordeligst is.
  aws: [{
    munt: "dollar", gewoon: 0.0245, zuinig: { naam: "STANDARD_IA", prijs: 0.0135, ophalen: 0.01, dagen: 30, minstens: 128 * 1024, zetten: 0.01, lezen: 0.001, bron: AWS, op: OP },
    archief: { naam: "GLACIER", prijs: 0.00405, ophalen: null, dagen: 90, minstens: 0, zetten: 0, lezen: 0, bron: AWS, op: OP },
  }],
};

/** Wat er bij deze aanbieder in deze regio is; zonder regio wat er meestal geldt. */
export const plaats = (id: string | null, regio?: string): Plaats | undefined => LIJST[id ?? ""]?.find((p) => !p.waar || p.waar.test(regio ?? ""));
/** De gewone prijs in euro als die in deze regio een eigen bedrag is. */
export const regioPrijs = (id: string, regio?: string): number | null => { const p = LIJST[id]?.find((x) => x.waar?.test(regio ?? "")); return p?.munt === "euro" ? p.gewoon : null; };
/** De prijzen van een aanbieder los van een regio, alleen in euro. */
export const inEuro = (id: string, laag: "zuinig" | "archief"): Klasse | undefined => LIJST[id]?.find((p) => p.munt === "euro" && p[laag])?.[laag];
export const alleKlassen = () => Object.entries(LIJST).flatMap(([id, l]) => l.flatMap((p) => [p.zuinig, p.archief].flatMap((k) => (k ? [{ id, gewoon: p.gewoon, ...k }] : []))));
