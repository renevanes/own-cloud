/**
 * Terug naar een eerdere versie van Eigen Cloud, als een update tegenvalt.
 *
 * De grens: alleen versies die op déze cloud al goed draaiden. De laatste drie (hooguit 30 dagen geleden), en van de afgelopen
 * week ook de laatste van elke dag. Een versie met een lek of een ernstige fout valt af: de nieuwste uitgave zegt in zijn label
 * tot waar je terug mag (scripts/terug.py maakt dat uit rustig.json).
 *
 * De gegevens gaan niet terug in de tijd. Dat kan omdat migraties alleen iets toevoegen (test/vorige.test.ts bewaakt dat): een
 * oudere versie laat nieuwere tabellen met rust. Vooraf komt er een volledige back-up, ook zodat een nieuwe server die daarna met
 * de oudere versie begint alle tabellen al heeft.
 *
 * Daarna wacht het automatisch bijwerken een week, anders stond de nieuwe versie er na vijf minuten weer op. Nu bijwerken kan altijd,
 * en een versie die niet meer mag wordt meteen vervangen. Lukt het teruggaan niet, dan vervalt het wachten.
 *
 * Er is altijd een uitweg, juist als de nieuwe versie iets stillegt: een server die niet antwoordt houdt het teruggaan niet tegen en volgt
 * zodra hij weer meedoet, en lukt de back-up vooraf niet, dan kan het daarna zonder.
 */
import { compareVersions } from "../version.js";
import type { ClusterService } from "./service.js";

const DAG = 86400_000;
export const WACHT_MS = 7 * DAG;
/** Het label op het image; de waarde is "<oudste versie> <van>-<tot> …", bijvoorbeeld "1.172 1.180-1.183". */
export const TERUG_LABEL = "nl.eigencloud.terug";
/** Tot en met welke versie bijwerken haast heeft ("dringendTot" in rustig.json); leeg als er niets dringends is. */
export const DRINGEND_LABEL = "nl.eigencloud.dringend";

export interface Gedraaid { version: string; image: string | null; caddyImage: string | null; /** Sinds wanneer alle servers hem draaien. */ at: number; /** Deze versie kan geheimen in de nieuwe vorm lezen (src/sloten.ts). */ slot?: boolean; /** Van deze versie is er ook een image voor ARM. */ arm?: boolean; /** Deze versie kent een eigen sleutel per scheidsrechter (getuigesleutel.ts). */ getuige?: boolean }
export interface Wacht { van: string; naar: string; job: string; tot: number }

export function lees<T>(s: string | undefined): T | null { try { return s ? (JSON.parse(s) as T) : null; } catch { return null; } }
const ouder = (a: string, b: string) => compareVersions(a, b) === -1;

/** Mag een cloud (nog) op deze versie draaien, volgens het label van de nieuwste uitgave? Zonder label mag alles. */
export function magVersie(label: string | null | undefined, versie: string): boolean {
  return (label ?? "").split(/\s+/).filter(Boolean).every((deel) => {
    const [van, tot] = deel.split("-");
    return tot ? ouder(versie, van) || ouder(tot, versie) : !ouder(versie, van);
  });
}

export const gedraaid = (svc: ClusterService) => lees<Gedraaid[]>(svc.getSetting("versies_gedraaid")) ?? [];

/** De lijst met wat hier draaide, met `nu` erbij als nieuwste. Geeft null als er niets verandert. */
export function erbij(lijst: Gedraaid[], nu: Omit<Gedraaid, "at">, at = Date.now()): Gedraaid[] | null {
  if (compareVersions(nu.version, nu.version) !== 0) return null; // ontwikkelversie
  const laatste = lijst.at(-1), oud = lijst.find((g) => g.version === nu.version);
  const nieuw: Gedraaid = { version: nu.version, image: nu.image ?? oud?.image ?? null, caddyImage: nu.image ? nu.caddyImage : oud?.caddyImage ?? null, at: laatste?.version === nu.version ? laatste.at : at, slot: true, arm: true, getuige: true };
  if (laatste && JSON.stringify(laatste) === JSON.stringify(nieuw)) return null;
  return [...lijst.filter((g) => g.version !== nu.version), nieuw].slice(-60);
}

/** Naar welke versies kan deze cloud terug, de nieuwste eerst. `laatst` is wanneer hij hem voor het laatst draaide. */
export function keuzes(lijst: Gedraaid[], nu: string, label: string | null | undefined, now = Date.now()): (Gedraaid & { laatst: number })[] {
  const kan = lijst.map((g, i) => ({ ...g, laatst: lijst[i + 1]?.at ?? now }))
    .filter((g) => ouder(g.version, nu) && magVersie(label, g.version) && now - g.laatst <= 30 * DAG)
    .sort((a, b) => compareVersions(b.version, a.version) ?? 0);
  const dagen = new Set<string>();
  return kan.filter((g, i) => {
    const dag = new Date(g.laatst).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }), eerste = !dagen.has(dag);
    dagen.add(dag);
    return i < 3 || (eerste && now - g.laatst <= 7 * DAG);
  });
}

/** Kan elke versie waar deze cloud naar terug kan geheimen in de nieuwe vorm lezen? Zolang we het niet weten: nee. */
export const slotOveral = (lijst: Gedraaid[], nu: string, now = Date.now()) => !!lijst.at(-1)?.slot && keuzes(lijst, nu, null, now).every((g) => g.slot);

/** Wacht het automatisch bijwerken omdat iemand terugging? */
export function terugWacht(svc: ClusterService, now = Date.now()): Wacht | null {
  const w = lees<Wacht>(svc.getSetting("terug_wacht"));
  if (!w || w.tot <= now) return null;
  const job = svc.db!.prepare("SELECT status FROM cluster_jobs WHERE id = ?").get(w.job) as { status: string } | undefined;
  return job?.status === "failed" ? null : w;
}
