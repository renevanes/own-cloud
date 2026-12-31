// taal: niet vertalen (namen om facturen te herkennen, geen tekst op het scherm)
/**
 * Facturen van gekoppelde aanbieders uit de mail, naast de berekening van Kosten.
 * Alles blijft in deze cloud: we lezen alleen wat al bij Facturen van leveranciers staat.
 * Een hoger factuurbedrag telt niet mee voor de grens: daar kan iets op staan dat niet bij deze cloud hoort.
 * Vaste kosten die steeds terugkomen, stellen we voor. Toevoegen doe je zelf.
 */
import { db } from "./db.js";
import { plat } from "./plat.js";
import { OWNER_ID } from "./users.js";
import { r2 } from "./cluster/costs.js";

const ALIAS: Record<string, string[]> = {
  hetzner: ["hetzner"], ovh: ["ovh", "ovhcloud"], ionos: ["ionos"], aws: ["amazon", "aws"],
  google: ["google cloud", "google"], azure: ["azure", "microsoft"], akamai: ["akamai", "linode"],
  upcloud: ["upcloud"], scaleway: ["scaleway"], transip: ["transip"], leaseweb: ["leaseweb"],
  digitalocean: ["digitalocean", "digital ocean"], vultr: ["vultr"], exoscale: ["exoscale"],
  infomaniak: ["infomaniak"], elastx: ["elastx"], cyso: ["cyso"], leafcloud: ["leafcloud"],
  syseleven: ["syseleven"], binero: ["binero"], safespring: ["safespring"], cloudscale: ["cloudscale"],
  stackit: ["stackit"], openprovider: ["openprovider"],
};
const DOMEIN = ["openprovider", "transip"];
const DAG = 864e5, RITMES: [number, number, "maand" | "jaar"][] = [[26, 35, "maand"], [80, 100, "maand"], [345, 385, "jaar"]];

export interface Factuurregel {
  id: string; naam: string; factuur: string | null; datum: string | null; maand: string | null;
  bedrag: number | null; gerekend: number; meer: boolean; nagekeken: boolean;
}
export interface Vastvoorstel { naam: string; bedrag: number; per: "maand" | "jaar"; factuur: string }

interface Rij { id: string; leverancier: string; datum: string; incl: number; btw: number | null; status: string }

const heeftInkoop = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'inkoop'").get();
const namenVan = (id: string, naam: string) => [...new Set([naam, id, ...(ALIAS[id] ?? [])].map(plat).filter((a) => a.length >= 3))];

/** Hoort deze leverancier bij deze aanbieder? De langste naam wint, zodat "google" geen andere factuur pakt. */
export function hoortBij(leverancier: string, id: string, naam: string): boolean {
  const n = plat(leverancier);
  return namenVan(id, naam).some((a) => n.includes(a));
}

function kiesAanbieder(leverancier: string, aanbieders: { id: string; naam: string }[]) {
  let beste: { id: string; naam: string; lang: number } | null = null;
  for (const p of aanbieders) {
    const lang = Math.max(0, ...namenVan(p.id, p.naam).filter((a) => plat(leverancier).includes(a)).map((a) => a.length));
    if (lang && (!beste || lang > beste.lang)) beste = { ...p, lang };
  }
  return beste;
}

/** Zonder btw als de factuur die noemt, anders het bedrag zoals het erop staat. Daarna dezelfde btw als de rest van Kosten. */
export function factuurBedrag(incl: number, btw: number | null, keer: number): number {
  if (btw != null && btw >= 0 && btw < incl) return r2(((incl - btw) / 100) * keer);
  return r2(incl / 100);
}

function rijen(): Rij[] {
  if (!heeftInkoop()) return [];
  return db.prepare(`SELECT id, leverancier, datum, incl, btw, status FROM inkoop
    WHERE user_id = ? AND status IN ('nieuw','goed') AND datum IS NOT NULL AND incl IS NOT NULL AND incl > 0 AND valuta = 'EUR'
    ORDER BY datum DESC, gemaakt DESC`).all(OWNER_ID) as Rij[];
}

function ritme(datums: string[]): "maand" | "jaar" | null {
  const per = [...new Set(datums)].sort();
  if (per.length < 2) return null;
  const tussen = per.slice(1).map((d, i) => (Date.parse(d) - Date.parse(per[i])) / DAG).slice(-4);
  for (const [van, tot, per] of RITMES) {
    if (!tussen.length || !tussen.every((n) => n >= van && n <= tot)) continue;
    return per;
  }
  return null;
}

const alVast = (naam: string, posten: { naam: string }[]) => posten.some((p) => plat(p.naam).includes(plat(naam)) || plat(naam).includes(plat(p.naam)));

/** Wat Kosten naast de berekening laat zien. Bedragen zoals het scherm: met btw als die aan staat. */
export function facturenBeeld(aanbieders: { id: string; naam: string; bedrag: number }[], posten: { naam: string }[], btw: number | null) {
  const keer = 1 + (btw ?? 0) / 100, alle = rijen();
  const facturen: Factuurregel[] = aanbieders.map((p) => {
    const rij = alle.find((r) => kiesAanbieder(r.leverancier, aanbieders)?.id === p.id);
    if (!rij) return { id: p.id, naam: p.naam, factuur: null, datum: null, maand: null, bedrag: null, gerekend: p.bedrag, meer: false, nagekeken: false };
    const bedrag = factuurBedrag(rij.incl, rij.btw, keer);
    return { id: p.id, naam: p.naam, factuur: rij.id, datum: rij.datum, maand: rij.datum.slice(0, 7), bedrag, gerekend: p.bedrag, meer: bedrag > p.bedrag + 0.02, nagekeken: rij.status === "goed" };
  });
  const gebruikt = new Set(alle.filter((r) => kiesAanbieder(r.leverancier, aanbieders)).map((r) => r.leverancier));
  const per = new Map<string, Rij[]>();
  for (const r of alle) if (!gebruikt.has(r.leverancier)) per.set(r.leverancier, [...(per.get(r.leverancier) ?? []), r]);
  const voorstellen: Vastvoorstel[] = [];
  for (const [naam, lijst] of per) {
    if (alVast(naam, posten)) continue;
    const laatste = lijst[0], hoe = ritme(lijst.map((r) => r.datum));
    const domein = DOMEIN.some((d) => plat(naam).includes(d)) || plat(naam).includes("domein");
    if (!hoe && !domein) continue;
    const perJaar = hoe === "jaar" || (!hoe && domein);
    voorstellen.push({ naam, bedrag: r2(laatste.incl / 100), per: perJaar ? "jaar" : "maand", factuur: laatste.id });
  }
  return { facturen, voorstellen: voorstellen.slice(0, 10) };
}
