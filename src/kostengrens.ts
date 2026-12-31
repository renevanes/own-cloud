/**
 * Je grens per maand: één bedrag voor alles wat je cloud kost (servers, opslag, verkeer, vaste kosten, en btw als je die invulde). Tot 2027 waren het er
 * twee: het budget bij Kosten, dat alleen waarschuwde, en de grens bij Profiel. Die blijven bestaan, zodat een server met een oudere versie ze begrijpt.
 *
 * Bevestigd is een grens alleen als de eigenaar er zelf ja op zei en er daarna niets aan veranderde: `cost_grens` moet hetzelfde bedrag hebben als de
 * twee oude. Verhoogt een oudere server of de beheerconsole er een, dan vraagt je cloud het dus opnieuw. Verschillen ze, dan telt de laagste.
 *
 * Dit bestand opent geen database: wie de grens wil weten geeft mee hoe je een instelling leest.
 */
import { euro, parseBudget } from "./cluster/costs.js";

export type Lees = (key: string) => string | null | undefined;
export interface Kostengrens { bedrag: number | null; bevestigd: boolean; /** De twee oude bedragen, als ze verschillen. */ botst: { kosten: number; profiel: number } | null }

const BEVESTIGD = "cost_grens", PROFIEL = "plaats_voorkeur";
/** Wie "zelf uitvoeren" aan had staan, kreeg hierover één bericht (cluster/profiel.ts). */
export const GEVRAAGD = "cost_grens_gevraagd";

function json<T>(lees: Lees, key: string): T | null {
  try { return JSON.parse(lees(key) || "null") as T | null; } catch { return null; }
}

/** De grens die nu telt. */
export function kostenGrens(lees: Lees): Kostengrens {
  const kosten = parseBudget(lees("cost_budget") ?? lees("budget_month") ?? ""), v = json<{ max?: number | null }>(lees, PROFIEL), profiel = parseBudget(v?.max ?? "");
  const ja = parseBudget(json<{ bedrag?: number }>(lees, BEVESTIGD)?.bedrag ?? ""), bekend = [kosten, profiel].filter((x) => x !== null);
  return { bedrag: bekend.length ? Math.min(...bekend) : null, bevestigd: ja !== null && ja === kosten && (!v || ja === profiel), botst: kosten !== null && profiel !== null && kosten !== profiel ? { kosten, profiel } : null };
}

/**
 * Wat er in de instellingen verandert als iemand een bedrag kiest. `ja`: de eigenaar bevestigt het zelf. Lager dan wat hij al bevestigde mag ook zonder.
 * Zonder grens voert je cloud het advies van Profiel niet meer zelf uit.
 */
export function kiesGrens(lees: Lees, keuze: number | null, ja: boolean, nu = Date.now()): Record<string, string> {
  const was = kostenGrens(lees), bedrag = parseBudget(keuze), goed = bedrag !== null && (ja || (was.bevestigd && bedrag <= was.bedrag!)), v = json<Record<string, unknown>>(lees, PROFIEL);
  return {
    cost_budget: String(bedrag ?? ""), [BEVESTIGD]: goed ? JSON.stringify({ bedrag, at: nu }) : "", ...(goed ? { [GEVRAAGD]: "" } : {}),
    ...(v ? { [PROFIEL]: JSON.stringify({ ...v, max: bedrag, ...(bedrag === null ? { zelf: false } : {}) }) } : {}),
  };
}

/** `straks`: wat je hele cloud daarna per maand kost, met alles erbij. null = van iets is de prijs in euro's niet bekend. */
export interface Uitgave { straks: number | null; eenmalig?: number | null; /** In `straks` zit een prijsverhoging die al is aangekondigd (cluster/aangekondigd.ts). */ stijgt?: true }
export const STIJGT = "De aangekondigde prijsverhoging telt daarin mee.";
/** Waarom je cloud dit niet uit zichzelf mag betalen, of null als het mag. */
export function waaromNietUitgeven(g: Kostengrens, u: Uitgave): string | null {
  if (g.bedrag === null) return "Je hebt nog geen grens per maand. Daarom beslis jij.";
  if (!g.bevestigd) return g.botst ? "Bij Kosten en bij Profiel staat een andere grens. Kies welke geldt. Tot dan beslis jij." : "Je hebt je grens per maand nog niet bevestigd. Tot dan beslis jij.";
  if (u.straks === null || u.eenmalig === null) return "Niet van alles is de prijs in euro's bekend. Daarom beslis jij.";
  if (u.straks > g.bedrag + 0.005) return "Je cloud komt hiermee boven je grens per maand. Daarom beslis jij.";
  return u.straks + (u.eenmalig ?? 0) > g.bedrag + 0.005 ? "Met de eenmalige kosten erbij komt je cloud deze maand boven je grens. Daarom beslis jij." : null;
}

/** De eigenaar tikt zelf op Doorvoeren en het gaat over zijn grens: dat mag, maar hij ziet vooraf met welk bedrag. Zijn grens verandert daar niet van. */
export function bovenGrens(g: Kostengrens, u: Uitgave): string | null {
  if (g.bedrag === null) return null;
  // Elke zin apart, zodat hij ook midden in een langere tekst te vertalen is (taal/berichten.ts).
  const meer = `Dat is meer dan je grens van ${euro(g.bedrag)}.`;
  if (u.straks === null || u.eenmalig === null) return ["Niet van alles is de prijs in euro's bekend.", `Je cloud kan dus boven je grens van ${euro(g.bedrag)} per maand komen.`].join(" ");
  if (u.straks > g.bedrag + 0.005) return [`Je hele cloud kost daarna ongeveer ${euro(u.straks)} per maand.`, ...(u.stijgt ? [STIJGT] : []), meer].join(" ");
  const nu = u.straks + (u.eenmalig ?? 0);
  return nu > g.bedrag + 0.005 ? [`Deze maand kan je cloud ongeveer ${euro(nu)} kosten, omdat oude en nieuwe servers even naast elkaar draaien.`, meer].join(" ") : null;
}

/** Een voorstel: wat je cloud nu kost met een kwart erbij, en minstens € 10, naar boven afgerond op tien euro. */
export const stelVoor = (bedrag: number) => Math.ceil((bedrag + Math.max(10, bedrag / 4)) / 10 - 1e-9) * 10;
