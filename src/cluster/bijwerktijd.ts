/**
 * Wanneer je cloud zichzelf bijwerkt, naast de uren die al bestonden (`update_window`). De eigenaar kiest:
 *  - op welke dagen, en tussen welke uren;
 *  - hoe lang een versie eerst uit moet zijn ("eerst even aankijken");
 *  - een pauze tot een datum, die vanzelf afloopt;
 *  - voor de versie die klaarstaat één keer een eigen moment: dat gaat voor de rest;
 *  - hoe lang de bijgewerkte reserve proefdraait als hoofdserver voordat de oude hoofdserver aan de beurt is (proef.ts);
 *  - of er tijdens het bijwerken een tijdelijke extra server bij komt, en hoe vaak hooguit (extraserver.ts);
 *  - hoe lang het na elke server goed moet gaan, en hoe lang een update wacht op een server die niet antwoordt.
 * Koos de eigenaar van een klantcloud geen eigen tijd, dan is die cloud ergens in de eerste dag aan de beurt (`beurt`).
 * Een dringende herstelversie wacht nergens op, tenzij de eigenaar dat uitzette: "dringendTot" en "tegenhouden" in rustig.json zeggen welke
 * versies zo snel mogelijk weg moeten. "Nu bijwerken" kan altijd. Tijden zijn in Nederlandse tijd.
 *
 * Eén instelling (`update_plan`) die een oudere server overslaat: die kent alleen de uren.
 */
import { createHash } from "node:crypto";
import { compareVersions } from "../version.js";
import type { Release } from "./updates.js";
import { magVersie } from "./vorige.js";
import { EXTRA_KEUZES, type ExtraKeuze } from "./extraserver.js";

/** Is het nu (Nederlandse tijd) binnen deze uren? */
export function inWindow(win: [number, number], now = new Date()) {
  const h = Number(new Intl.DateTimeFormat("nl-NL", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/Amsterdam" }).format(now));
  return win[0] <= win[1] ? h >= win[0] && h < win[1] : h >= win[0] || h < win[1];
}

const DAG = 86400_000, UUR = 3600_000;
/** 1 = maandag … 7 = zondag. */
export interface Plan { dagen: number[]; wacht: number; pauze: number; keer: number; dringend: boolean; proef: number; extra: ExtraKeuze; extraElke: number; rust: number; alleen: number }
export const WACHTEN = [0, 1, 3, 7, 14], /** In minuten. */ PROEVEN = [0, 10, 60, 1440], /** In dagen. Vaker dan eens per drie dagen past niet bij de grens van Let's Encrypt (extraserver.ts). */ EXTRA_ELKE = [30, 7, 3],
  /** In minuten. */ RUST = [1, 5, 15], /** In minuten. Altijd een einde: anders blijft een kapotte cloud op een kapotte versie. */ ALLEEN = [30, 120, 720, 1440], PAUZE_MAX = 35 * DAG, KEER_MAX = 30 * DAG;
export const LEEG: Plan = { dagen: [1, 2, 3, 4, 5, 6, 7], wacht: 0, pauze: 0, keer: 0, dringend: true, proef: 0, extra: "", extraElke: 7, rust: 1, alleen: 30 };

/**
 * Wat bij een profiel past (afweging.ts), volgens de tabel van René. De extra server is alleen een voorstel: die gaat nooit vanzelf aan.
 * Dagen, uren, pauze en een eigen moment blijven van de eigenaar.
 */
export const PAST_BIJ: Record<string, { wacht: number; proef: number; rust: number; alleen: number; extra: ExtraKeuze }> = {
  goedkoopst: { wacht: 0, proef: 0, rust: 1, alleen: 30, extra: "" },
  zuinig: { wacht: 0, proef: 0, rust: 1, alleen: 30, extra: "" },
  voordelig: { wacht: 1, proef: 10, rust: 1, alleen: 120, extra: "" },
  gewoon: { wacht: 1, proef: 10, rust: 5, alleen: 120, extra: "zelfde" },
  veilig: { wacht: 3, proef: 60, rust: 5, alleen: 720, extra: "zelfde" },
  altijd: { wacht: 3, proef: 60, rust: 15, alleen: 1440, extra: "ander" },
};
/** De velden die een profiel invult. De extra server hoort er niet bij: die vraagt een apart ja. */
export const BIJ_PROFIEL = ["wacht", "proef", "rust", "alleen"] as const;

type Bron = { getSetting(k: string): string | undefined };
function json<T>(s: string | undefined): T | null { try { return s ? JSON.parse(s) as T : null; } catch { return null; } }
/** Wat er niet of onleesbaar staat, is de standaard: zo blijft een cloud nooit stil op een oude versie staan. */
export function plan(b: Bron): Plan {
  const p = json<Partial<Plan>>(b.getSetting("update_plan")) ?? {}, dagen = Array.isArray(p.dagen) ? LEEG.dagen.filter((d) => p.dagen!.includes(d)) : [];
  const getal = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  return { dagen: dagen.length ? dagen : LEEG.dagen, wacht: WACHTEN.includes(p.wacht!) ? p.wacht! : 0, pauze: getal(p.pauze), keer: getal(p.keer), dringend: p.dringend !== false, proef: PROEVEN.includes(p.proef!) ? p.proef! : 0, extra: EXTRA_KEUZES.includes(p.extra!) ? p.extra! : "",
    extraElke: EXTRA_ELKE.includes(p.extraElke!) ? p.extraElke! : LEEG.extraElke, rust: RUST.includes(p.rust!) ? p.rust! : LEEG.rust, alleen: ALLEEN.includes(p.alleen!) ? p.alleen! : LEEG.alleen };
}
/** Controleert een wijziging. Geeft het nieuwe plan, of een zin die zegt wat er niet klopt. */
export function wijzig(oud: Plan, w: Partial<Record<keyof Plan, unknown>>, nu = Date.now()): Plan | string {
  const p = { ...oud }, moment = (x: unknown, max: number) => x === 0 || (typeof x === "number" && Number.isFinite(x) && x > nu && x <= nu + max);
  if (w.dagen !== undefined) {
    if (!Array.isArray(w.dagen) || !w.dagen.length || w.dagen.some((d) => !LEEG.dagen.includes(d))) return "Kies minstens één dag";
    p.dagen = LEEG.dagen.filter((d) => (w.dagen as number[]).includes(d));
  }
  if (w.wacht !== undefined) { if (!WACHTEN.includes(w.wacht as number)) return "Kies hoe lang je cloud wacht"; p.wacht = w.wacht as number; }
  if (w.pauze !== undefined) { if (!moment(w.pauze, PAUZE_MAX)) return "Pauzeren kan tot hooguit vijf weken vooruit"; p.pauze = w.pauze as number; }
  if (w.keer !== undefined) { if (!moment(w.keer, KEER_MAX)) return "Kies een moment binnen dertig dagen"; p.keer = w.keer as number; }
  if (w.dringend !== undefined) { if (typeof w.dringend !== "boolean") return "Kies aan of uit"; p.dringend = w.dringend; }
  if (w.proef !== undefined) { if (!PROEVEN.includes(w.proef as number)) return "Kies hoe lang de reserve proefdraait"; p.proef = w.proef as number; }
  if (w.extra !== undefined) { if (!EXTRA_KEUZES.includes(w.extra as ExtraKeuze)) return "Kies waar je cloud zich bijwerkt"; p.extra = w.extra as ExtraKeuze; }
  if (w.extraElke !== undefined) { if (!EXTRA_ELKE.includes(w.extraElke as number)) return "Kies hoe vaak er een extra server mag komen"; p.extraElke = w.extraElke as number; }
  if (w.rust !== undefined) { if (!RUST.includes(w.rust as number)) return "Kies hoe lang je cloud na elke server wacht"; p.rust = w.rust as number; }
  if (w.alleen !== undefined) { if (!ALLEEN.includes(w.alleen as number)) return "Kies hoe lang een update op een stille server wacht"; p.alleen = w.alleen as number; }
  return p;
}

const dagVan = (t: number) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/Amsterdam" }).format(t)) + 1;
/** Valt dit moment in de gekozen dagen en uren? Loopt het door na middernacht, dan hoort de nacht bij de dag waarop hij begon. */
export function past(p: Plan, win: [number, number], nu: number): boolean {
  if (!inWindow(win, new Date(nu))) return false;
  const uur = Number(new Intl.DateTimeFormat("nl-NL", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/Amsterdam" }).format(nu)), dag = dagVan(nu);
  return p.dagen.includes(win[0] > win[1] && uur < win[1] ? (dag + 5) % 7 + 1 : dag);
}

/** Draait er nog een versie met een lek of ernstige fout, die de nieuwste uitgave verhelpt? */
export const isDringend = (rel: Pick<Release, "terug" | "dringend">, draait: string[]) =>
  draait.some((v) => (!!rel.dringend && (compareVersions(v, rel.dringend) ?? 1) <= 0) || !magVersie((rel.terug ?? "").split(/\s+/).filter((x) => x.includes("-")).join(" "), v));

/** Uitgaven die hier zijn langsgekomen, met wanneer; voor wie eerst even wil aankijken. Hooguit twee per dag, anders wordt de lijst te lang. */
export type Gezien = Release & { at: number };
export function onthoud(lijst: Gezien[], rel: Release, nu: number): Gezien[] | null {
  if (lijst.some((g) => g.version === rel.version) || (lijst.length && nu - lijst.at(-1)!.at < 12 * UUR)) return null;
  return [...lijst.filter((g) => nu - g.at < 30 * DAG), { ...rel, at: nu }];
}
/** De nieuwste uitgave die lang genoeg uit is. Wat intussen is teruggetrokken, valt af. */
export function rijp(lijst: Gezien[], nieuwste: Release, wacht: number, nu: number): Release | null {
  if (!wacht) return nieuwste;
  return lijst.filter((g) => nu - g.at >= wacht * DAG && magVersie(nieuwste.terug, g.version)).sort((a, b) => compareVersions(b.version, a.version) ?? 0)[0] ?? null;
}

/** Mag het nu, en zo nee, wanneer dan? `versie` staat klaar sinds `sinds` (alleen van belang als je eerst wilt aankijken). */
export function wanneer(p: Plan, win: [number, number], sinds: number, dringend: boolean, nu: number): number {
  if (dringend && p.dringend) return nu;
  if (p.keer) return Math.max(p.keer, nu);
  let t = Math.max(nu, p.pauze, p.wacht ? sinds + p.wacht * DAG : 0);
  if (past(p, win, t)) return t;
  // Naar het begin van het volgende uur, tot het past; na een week is alles langs geweest.
  for (let i = 0; i < 8 * 24; i++) { t = (Math.floor(t / UUR) + 1) * UUR; if (past(p, win, t)) return t; }
  return t;
}

/**
 * Clouds van klanten krijgen een versie op hetzelfde moment aangeboden. Begonnen ze dan ook allemaal tegelijk, dan raakt een fout meteen iedereen.
 * Daarom heeft elke cloud bij elke versie een eigen plek in de eerste dag. Wie zelf een tijd koos, houdt die.
 */
export function beurt(p: Plan, win: [number, number], cloud: string, versie: string, sinds: number): number {
  const eigenTijd = p.dagen.length < 7 || p.wacht > 0 || win[0] % 24 !== win[1] % 24;
  return eigenTijd ? 0 : sinds + Math.floor((createHash("sha256").update(`${cloud} ${versie}`).digest().readUInt32BE(0) / 2 ** 32) * DAG);
}

/** De keuzes zoals het scherm ze noemt, voor wie wat koos (onderhoud/herkomst.ts). Een pauze en een eigen moment gaan vanzelf voorbij. */
export const alsKeuzes = (p: Plan, win: [number, number]) => ({ "update.tijd": `${p.dagen.join("")} ${win.join("-")}`, "update.wacht": p.wacht, "update.dringend": p.dringend, "update.proef": p.proef,
  "update.extra": p.extra, "update.extraElke": p.extraElke, "update.rust": p.rust, "update.alleen": p.alleen, "update.pauze": p.pauze, "update.keer": p.keer });
export const STANDAARD_KEUZES = alsKeuzes(LEEG, [0, 24]);
