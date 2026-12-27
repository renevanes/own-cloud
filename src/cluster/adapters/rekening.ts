/** Wat een aanbieder als verbruik opgeeft, in dezelfde paar soorten kosten: elke aanbieder noemt ze anders. */
import type { AccountCosts, Kostenpost } from "./types.js";

/** Volgorde telt: "managed object storage" is opslag, "block storage" een schijf. */
const SOORTEN: [RegExp, string][] = [
  [/object|\bs3\b|bucket|glacier/i, "Opslag"],
  [/\bip(v4|v6)?\b|address/i, "Internetadressen"],
  [/egress|traffic|bandwidth|transfer|network/i, "Netwerk en verkeer"],
  [/block|volume|snapshot|disk|storage|ssd|image|backup/i, "Schijven"],
  [/instance|server|compute|virtual machine|cpu/i, "Servers"],
];
export const soortKost = (tekst: string) => SOORTEN.find(([re]) => re.test(tekst.replace(/_/g, " ")))?.[1] ?? "Overig";

const cent = (n: number) => Math.round(n * 100) / 100;
/** Losse regels bij elkaar tellen per soort, duurste eerst. `spent` is de som van alles, ook van bedragen onder een cent. */
export function telPosten(regels: { wat: string; bedrag: number }[]): Pick<AccountCosts, "spent" | "posten"> {
  const per = new Map<string, number>();
  for (const r of regels) per.set(soortKost(r.wat), (per.get(soortKost(r.wat)) ?? 0) + r.bedrag);
  const posten: Kostenpost[] = [...per].map(([naam, bedrag]) => ({ naam, bedrag: cent(bedrag) })).filter((p) => p.bedrag > 0).sort((a, b) => b.bedrag - a.bedrag);
  return { spent: cent([...per.values()].reduce((a, b) => a + b, 0)), posten };
}

/** De dag na de laatste van een maand ("2026-12" → "2027-01-01"). */
export function eindeMaand(maand: string) {
  const [j, m] = maand.split("-").map(Number);
  return new Date(Date.UTC(j, m, 1)).toISOString().slice(0, 10);
}
