/**
 * Hoe lang je cloud wacht als een server niet meer antwoordt: tot je bericht krijgt, tot hij de server opnieuw start en hoe vaak dat op een
 * dag mag (cluster/stil.ts), en tot er een nieuwe server komt (`autoReplaceAfterMin` in het beleid). Te kiezen per handeling bij Wat je cloud zelf doet.
 */
type Bron = { getSetting(k: string): string | undefined; setSettingRaw(k: string, v: string): void };
const INST = "onderhoud_grenzen", BELEID = "cluster_policy";
/** `meld`, `herstart` en `vervang` in minuten; `keren` per etmaal. */
export const GRENZEN = { meld: [5, 15, 30], herstart: [10, 30, 60], keren: [1, 3, 5], vervang: [60, 360, 1440, 4320, 10080] } as const;
export type Grens = keyof typeof GRENZEN;
export type Grenzen = Record<Grens, number>;
export const GRENS_STANDAARD: Omit<Grenzen, "vervang"> = { meld: 5, herstart: 10, keren: 3 };

function lees(s: string | undefined): Record<string, unknown> { try { return (JSON.parse(s || "{}") ?? {}) as Record<string, unknown>; } catch { return {}; } }
/** Wat er niet of onleesbaar staat, is de standaard. */
export function grenzen(b: Pick<Bron, "getSetting">): Omit<Grenzen, "vervang"> {
  const g = lees(b.getSetting(INST)), kies = (k: "meld" | "herstart" | "keren") => ((GRENZEN[k] as readonly unknown[]).includes(g[k]) ? g[k] as number : GRENS_STANDAARD[k]);
  return { meld: kies("meld"), herstart: kies("herstart"), keren: kies("keren") };
}
export function zetGrens(b: Bron, k: Grens, n: number) {
  if (k === "vervang") b.setSettingRaw(BELEID, JSON.stringify({ ...lees(b.getSetting(BELEID)), autoReplaceAfterMin: n }));
  else b.setSettingRaw(INST, JSON.stringify({ ...lees(b.getSetting(INST)), [k]: n }));
}
