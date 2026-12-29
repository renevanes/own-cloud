/**
 * Wat jouw cloud al weet voor een verwerkersovereenkomst met een klant (artikel 28 van de AVG): welke bedrijven je helpen, en hoe de gegevens beveiligd zijn. De tekst
 * zelf staat bij Ondertekenen (src/tekenen/contract.ts). Alleen wat nu echt klopt komt erin: een onderwerp waar iets open staat, noemen we niet.
 */
import { db } from "../db.js";
import { vertaalBericht } from "../taal/berichten.js";
import type { Bijlage, Maatregel } from "../tekenen/contract.js";
import { OWNER_ID } from "../users.js";
import type { T } from "./basis.js";
import { alles } from "./stand.js";

export async function bijlageVoor(wie: number, taal: string): Promise<Bijlage | undefined> {
  if (wie !== OWNER_ID) return undefined; // welke bedrijven er helpen, ziet alleen de eigenaar
  const t: T = (s) => vertaalBericht(taal, s, { los: true }), a = await alles(t, undefined, taal), goed = (id: string) => !a.onderwerpen.find((o) => o.id === id)?.feiten.some((f) => f.stand === "let"), schijven = a.meting.cluster?.schijven ?? [];
  const zo: [Maatregel, boolean][] = [["stap", !a.meting.zonderStap], ["account", !!a.meting.zonderStap], ["verkeer", goed("versleuteling")], ["schijf", schijven.length > 0 && schijven.every((s) => s === "ja")], ["backup", !!a.meting.cluster && goed("backup")], ["uitval", (a.meting.cluster?.plekken ?? 0) > 1 && goed("uitval")], ["updates", goed("bijwerken")], ["lekken", a.meting.lekken.gevoelig !== "niet"], ["logboek", true], ["europa", a.europa && !!a.lijsten.leveranciers.length]];
  return {
    maatregelen: zo.filter(([, klopt]) => klopt).map(([id]) => id),
    bedrijven: a.lijsten.leveranciers.filter((r) => r.waarden.contract !== "nvt").map((r) => { const w = (id: string) => String(r.waarden[id] ?? "").trim(); return `${w("naam")}${w("land") ? ` (${w("land")})` : ""}${w("doet") ? `: ${w("doet")}` : ""}`; }),
  };
}
/** Hoeveel klanten er al een tekenden, van de stukken van de eigenaar. */
export const getekend = () => db.prepare("SELECT COUNT(*) FROM teken_stukken WHERE user_id = ? AND status = 'klaar' AND json_extract(contract, '$.soort') = 'verwerker'").pluck().get(OWNER_ID) as number;
