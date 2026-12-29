/**
 * Wat de aanbieders vertellen en wat je cloud zelf weet bij elkaar leggen. Zuiver rekenwerk, zonder database of internet: zo is het goed na te
 * kijken (test/onderdelen.test.ts).
 *
 * Van wie is iets? "cloud": je cloud gebruikt het. "rest": het draagt de naam van deze cloud, maar niets gebruikt het meer. "account": het staat
 * in hetzelfde account en je cloud weet er niets van. Bij twijfel is het "account": dan noemen we het nooit een overblijfsel dat weg kan.
 */
import crypto from "node:crypto";
import { isOefening } from "../oefening/groep.js";
import type { Eigen } from "./eigen.js";
import { teksten, type RuwOnderdeel, type Soort, type Stand } from "./soorten.js";

export type Hoort = "cloud" | "rest" | "account";
export interface Anders { wat: "type" | "ipv4" | "regio" | "uit" | "weg"; hier: string; daar: string }
/** Wat een aanbieder zegt, zonder de technische gegevens; die staan apart. */
export type Daar = Omit<RuwOnderdeel, "ruw">;
export interface Rij {
  id: string; aanbieder: string; soort: Soort; nummer: string; naam: string; regio: string | null; type: string | null; stand: Stand | null; gb: number | null; maand: number | null;
  hoort: Hoort; los: boolean; daar: Daar | null; hier: Eigen | null; aan: string[]; anders: Anders[];
}
export interface Omgeving {
  cluster: string;
  daar: { aanbieder: string; item: Daar }[];
  eigen: Eigen[];
  /** Is deze soort bij deze aanbieder helemaal nagekeken? Alleen dan weten we dat iets er niet is. */
  gezien: (aanbieder: string, soort: Soort) => boolean;
  /** Er loopt werk aan de servers: een server die we nog niet kennen, is dan waarschijnlijk net gemaakt. */
  bezig?: boolean;
  /** Namen, nummers of vingerafdrukken van de sleutels die je cloud op een nieuwe server zet. */
  sleutels?: string[];
}

export const kenmerk = (aanbieder: string, soort: Soort, nummer: string) => crypto.createHash("sha256").update(`${aanbieder}|${soort}|${nummer}`).digest("hex").slice(0, 12);
const klein = (x: string) => x.toLowerCase();
/** Bij deze aanbieders heet een formaat in je cloud anders dan bij de server zelf. */
const ANDER_FORMAAT = new Set(["ionos"]);
/** Wat geld kost zolang het bestaat, ook als niets het gebruikt. */
const KOST = new Set<Soort>(["server", "schijf", "kopie", "adres", "overig"]);

export function leg(o: Omgeving): Rij[] {
  const rijen = new Map<string, Rij>(), van = (aanbieder: string, soort: Soort, nummer: string) => rijen.get(kenmerk(aanbieder, soort, nummer));
  for (const { aanbieder, item } of o.daar) {
    const id = kenmerk(aanbieder, item.soort, item.nummer);
    rijen.set(id, { id, aanbieder, soort: item.soort, nummer: item.nummer, naam: item.naam, regio: item.regio ?? null, type: item.type ?? null, stand: item.stand ?? null, gb: item.gb ?? null, maand: item.maand ?? null, hoort: "account", los: false, daar: item, hier: null, aan: [], anders: [] });
  }
  const alles = () => [...rijen.values()];
  for (const e of o.eigen) {
    const zelfde = (r: Rij) => r.aanbieder === e.aanbieder && r.soort === e.soort && (klein(r.nummer) === klein(e.nummer) || (e.soort === "dns" && klein(r.naam) === klein(e.naam)));
    const r = alles().find(zelfde), id = kenmerk(e.aanbieder, e.soort, e.nummer);
    if (r) { Object.assign(r, { hoort: "cloud", hier: e, naam: e.soort === "server" || e.soort === "opslag" ? e.naam : r.naam, regio: r.regio ?? e.regio, type: r.type ?? e.type, gb: r.gb ?? e.gb ?? null }); continue; }
    rijen.set(id, { id, aanbieder: e.aanbieder, soort: e.soort, nummer: e.nummer, naam: e.naam, regio: e.regio, type: e.type, stand: e.stand ?? null, gb: e.gb ?? null, maand: null, hoort: "cloud", los: false, daar: null, hier: e, aan: [],
      anders: e.soort === "server" && e.stand === "aan" && o.gezien(e.aanbieder, "server") ? [{ wat: "weg", hier: e.naam, daar: "" }] : [] });
  }

  // ───── Wat zit waaraan vast ─────
  const band = (a: Rij, b: Rij | undefined) => { if (!b || a === b) return; if (!a.aan.includes(b.id)) a.aan.push(b.id); if (!b.aan.includes(a.id)) b.aan.push(a.id); };
  const adressen = (r: Rij) => [r.daar?.feiten, r.hier?.feiten].flatMap((f) => teksten(f?.ipv4, f?.ipv6)).map(klein);
  const servers = alles().filter((r) => r.soort === "server"), opIp = new Map(servers.flatMap((s) => adressen(s).map((ip) => [ip, s] as const)));
  for (const r of alles()) {
    for (const b of r.daar?.aan ?? []) band(r, van(r.aanbieder, b.soort, b.nummer));
    if (r.soort === "adres") for (const ip of adressen(r)) { const s = opIp.get(ip); if (s?.aanbieder === r.aanbieder) { band(r, s); if (r.stand === "los") r.stand = "vast"; } }
    // Een DNS-regel wijst naar een server, ook als die bij een ander staat.
    if (r.soort === "dns") for (const t of teksten(r.daar?.feiten?.records)) for (const deel of t.split(/[\s,]+/)) band(r, opIp.get(klein(deel)));
    if (r.soort === "opslag") for (const s of alles()) if (s !== r && s.soort === "opslag" && s.aanbieder === r.aanbieder && !s.hier && r.hier && teksten(r.hier.feiten.adres).some((h) => teksten(s.daar?.feiten?.adres).includes(h))) band(r, s);
    if (r.soort === "certificaat") for (const z of alles()) if (z.soort === "dns" && (r.naam === z.naam || r.naam.endsWith(`.${z.naam}`))) band(r, z);
  }

  // ───── Van wie is het ─────
  const metNaam = (r: Rij) => {
    const l = r.daar?.labels ?? {}, wie = l.cluster ?? "";
    if (wie === o.cluster || isOefening(wie, o.cluster)) return true;
    return r.naam === `${o.cluster} oude schijf` || r.naam.startsWith("eigen-cloud-oude-schijf-");
  };
  const buren = (r: Rij) => r.aan.map((id) => rijen.get(id)!).filter(Boolean);
  for (const r of alles()) if (r.hoort !== "cloud" && r.soort === "server" && metNaam(r)) r.hoort = o.bezig && r.daar?.labels?.bewaard !== "ja" ? "cloud" : "rest";
  // Eén stap vanaf de server: een schijf of adres hoort bij de server waar het aan zit. Een netwerk kan van meer servers zijn, dus dat geeft niets door.
  for (const soorten of [["schijf", "adres", "firewall", "netwerk", "sleutel", "overig", "opslag"], ["kopie"]] as Soort[][]) for (const r of alles()) {
    if (r.hoort === "cloud" || !soorten.includes(r.soort)) continue;
    const bij = buren(r).filter((b) => b.soort === "server" || (r.soort === "kopie" && b.soort === "schijf") || (r.soort === "opslag" && b.soort === "opslag"));
    if (bij.some((b) => b.hoort === "cloud")) r.hoort = "cloud";
    else if (bij.some((b) => b.hoort === "rest") || metNaam(r)) r.hoort = "rest";
  }
  for (const r of alles()) {
    if (r.hoort === "account" && r.soort === "sleutel" && (o.sleutels ?? []).some((k) => k && [r.naam, r.nummer, r.daar?.feiten?.vingerafdruk].includes(k))) r.hoort = "cloud";
    // Alles heet bij je cloud "eigen-cloud"; een firewall en netwerk maakt hij één keer en blijven staan voor de volgende server.
    if (r.hoort === "account" && ["firewall", "netwerk"].includes(r.soort) && /^eigen-cloud(\b|-)/.test(r.naam)) r.hoort = "cloud";
    // Een oude schijf of kopie die je cloud bewaart, zit nergens meer aan vast.
    if (r.hoort === "cloud" && r.soort === "kopie" && metNaam(r) && /oude.schijf/.test(r.naam)) r.hoort = "rest";
    r.los = KOST.has(r.soort) && (r.stand === "los" || r.hoort === "rest" || (r.soort === "kopie" && r.hoort === "account" && !buren(r).length));
    if (r.soort === "server" && r.hier && r.daar) r.anders = anders(r.hier, r.daar);
    r.aan.sort();
  }
  return alles();
}

/** Wat staat bij de aanbieder anders dan je cloud denkt? Alleen als allebei iets zeggen. */
function anders(hier: Eigen, daar: Daar): Anders[] {
  const uit: Anders[] = [], ip = teksten(daar.feiten?.ipv4);
  if (hier.stand === "aan" && daar.stand === "uit") uit.push({ wat: "uit", hier: "", daar: "" });
  if (hier.type && daar.type && !ANDER_FORMAAT.has(hier.aanbieder) && klein(hier.type) !== klein(daar.type)) uit.push({ wat: "type", hier: hier.type, daar: daar.type });
  if (hier.ipv4 && ip.length && !ip.includes(hier.ipv4)) uit.push({ wat: "ipv4", hier: hier.ipv4, daar: ip.join(", ") });
  const regio = (x: string) => klein(x.split("@")[0]);
  if (hier.regio && daar.regio && regio(hier.regio) !== regio(daar.regio)) uit.push({ wat: "regio", hier: hier.regio, daar: daar.regio });
  return uit;
}
