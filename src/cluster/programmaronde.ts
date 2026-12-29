/**
 * Bijhouden dat het programma zelf in elke eigen opslagplaats staat (programma.ts). Op de leider, elk uur even kijken.
 *
 * Niet bij elke uitgave: een versie is bijna een halve gigabyte, en in een back-up op slot blijft alles een tijd staan. Een kopie die een week oud is
 * is goed genoeg, want een oudere versie kan met de gegevens van een nieuwere overweg (vorige.ts) en werkt zichzelf daarna bij. Eerder komt er een
 * nieuwe als er nog geen is, als er iets mist, als die versie niet meer mag, of als je cloud terugging naar een oudere.
 */
import { adem, zwaarRonde } from "../druk.js";
import type { Check } from "../health.js";
import { compareVersions, VERSION } from "../version.js";
import { isNotLeader } from "./fence.js";
import { bronnen, compleet, haalCode, leesKopie, PROGRAMMA, samenstellen, sleutelsVan, zetIn, type Programma } from "./programma.js";
import type { ClusterService } from "./service.js";
import { opVolgorde } from "./startopslag.js";
import type { ObjectStore } from "./stores.js";
import { vanOns } from "./uitgave.js";
import { haalWeg, slotVan } from "./uitdunnen.js";
import { latestKnown, openUpdateJob } from "./updates.js";
import { gedraaid, lees, magVersie } from "./vorige.js";

const UUR = 3600_000, DAG = 24 * UUR;
export const VERS_MS = 7 * DAG;
/** Zo oud mag de kopie worden voordat Gezondheid er iets van zegt. */
const OUD_MS = 21 * DAG;
const SETTING = "programma_kopie";

/** Wat er per opslagplaats staat, voor het scherm en Gezondheid. */
export interface KopieStand { versie: string | null; /** Wanneer die kopie gemaakt is. */ at: number | null; code?: boolean; /** Waarom het de laatste keer niet lukte, en sinds wanneer. */ fout?: string; sinds?: number }
export const kopieStand = (svc: Pick<ClusterService, "getSetting">) => lees<Record<string, KopieStand>>(svc.getSetting(SETTING)) ?? {};
/** Doet deze cloud dit? Een eigen bouw niet: die staat niet onder onze handtekening. */
export const metKopie = (svc: Pick<ClusterService, "cfg">) => vanOns(svc.cfg.image?.ref) && process.env.EIGEN_ECHTHEID !== "uit";

/** Moet er een nieuwe kopie komen? */
export function aanDeBeurt(is: Programma | null, versie: string, terug: string | null | undefined, nu: number): boolean {
  if (!is) return true;
  if (is.versie === versie) return !is.code && nu - is.at >= DAG;
  return nu - is.at >= VERS_MS || !magVersie(terug, is.versie) || compareVersions(is.versie, versie) === 1;
}

/** Wat bij geen van beide hoort weghalen: een vorige versie, en de kopieën zoals ze vroeger bij elke uitgave werden bewaard. Wat nog op slot staat of net nog gebruikt kan worden blijft. */
export async function ruimOp(store: ObjectStore, p: Programma, nu = Date.now()): Promise<number> {
  if (store.config.eigen) return 0; // daar kan de cloud niets wissen; die machine ruimt zelf op (opslag/main.ts)
  const houd = sleutelsVan(p), grens = nu - ((await slotVan(store)) + 1) * DAG;
  const oud = async (map: string, mag: (key: string) => boolean) => (await store.list(map)).filter((o) => mag(o.key) && (o.at ?? nu) < grens).map((o) => o.key);
  const delen = await oud(PROGRAMMA, (k) => !houd.has(k)), vroeger = await oud("images/", (k) => /^images\/eigen-(cloud|caddy)\.tar\.gz$/.test(k));
  let n = delen.length && (await haalWeg(store, delen)) ? delen.length : 0;
  // Van elke uitgave kwam hier een hele kopie over de vorige heen: in een opslag met oude versies staan ze er allemaal nog.
  if (vroeger.length) { if (!store.wisVersies) for (const k of vroeger) await store.delete(k); if (!store.wisVersies || (await store.wisVersies("images/eigen-", new Set(vroeger)))) n += vroeger.length; }
  return n;
}

/** Eén opslagplaats nakijken en zo nodig bijwerken. `maak` geeft de versie die erin moet, met waar de delen vandaan komen. */
async function werkBij(svc: ClusterService, store: ObjectStore, versie: string, maak: () => Promise<{ p: Programma; code?: Buffer }>, nu: number): Promise<Programma> {
  let is = await leesKopie(store);
  if (aanDeBeurt(is, versie, latestKnown(svc)?.terug, nu) || !(await compleet(store, is!))) {
    const { p, code } = await maak();
    await zetIn(store, p, bronnen(svc.stores.filter((s) => s.name !== store.name), code), async () => { await adem(() => !svc.raft.isLeader()); if (!svc.raft.isLeader() || openUpdateJob(svc)) throw new Gestopt(); });
    is = p;
  }
  await ruimOp(store, is!, nu).catch((e) => console.warn(`programma, opruimen in ${store.name}:`, (e as Error).message));
  return is!;
}
/** De leiding is weg of er begint een update: straks verder. Dat is geen fout. */
class Gestopt extends Error {}

const wanneer = new WeakMap<ClusterService, Map<string, number>>();
export async function programmaRonde(svc: ClusterService, nu = Date.now()): Promise<void> {
  const versie = VERSION(), stand = kopieStand(svc);
  // Pas als alle servers deze versie goed draaien.
  if (!metKopie(svc) || !svc.stores.length || svc.getSetting("cluster_mode") === "sleeping" || gedraaid(svc).at(-1)?.version !== versie || openUpdateJob(svc)) return;
  const keer = wanneer.get(svc) ?? new Map<string, number>(); wanneer.set(svc, keer);
  const plek = (s: ObjectStore) => `${s.name} ${s.config.endpoint ?? ""} ${s.config.bucket ?? s.config.dir ?? ""}`;
  if (svc.stores.every((s) => (keer.get(plek(s)) ?? 0) > nu)) return;
  let klaar: Promise<{ p: Programma; code?: Buffer }> | null = null;
  const maak = () => (klaar ??= (async () => {
    try {
      const p = await samenstellen(versie, svc.cfg.image.ref!, nu), c = await haalCode(p).catch((e) => { console.warn("programma, de code ophalen:", (e as Error).message); return null; });
      return c ? { p: { ...p, code: c.code }, code: c.inhoud } : { p };
    } catch (e) {
      // GitHub doet het niet: dan de kopie die al ergens anders van jezelf staat.
      const er = (await Promise.all(svc.stores.map((s) => leesKopie(s).catch(() => null)))).filter((x) => x !== null).sort((a, b) => b.at - a.at)[0];
      if (er) return { p: er };
      throw e;
    }
  })());
  await zwaarRonde("programma", async () => {
    const nieuw: Record<string, KopieStand> = {};
    for (const s of opVolgorde(svc.stores, svc.opslagStil)) {
      const was = stand[s.name];
      if ((keer.get(plek(s)) ?? 0) > nu) { if (was) nieuw[s.name] = was; continue; }
      try {
        const p = await werkBij(svc, s, versie, maak, nu);
        nieuw[s.name] = { versie: p.versie, at: p.at, ...(p.code ? { code: true } : {}) }; keer.set(plek(s), nu + DAG);
      } catch (e) {
        if (e instanceof Gestopt || isNotLeader(e)) return;
        console.warn(`programma in ${s.name} bewaren:`, (e as Error).message);
        nieuw[s.name] = { ...(was ?? { versie: null, at: null }), fout: (e as Error).message.slice(0, 200), sinds: was?.sinds ?? nu }; keer.set(plek(s), nu + UUR);
      }
    }
    if (svc.raft.isLeader() && JSON.stringify(nieuw) !== JSON.stringify(stand)) svc.setSettingRaw(SETTING, JSON.stringify(nieuw));
  });
}

/** Voor Waar alles staat: in hoeveel opslagplaatsen het staat, en welke versie. Zonder namen, want iedereen in de cloud ziet dit. */
export function programmaStaat(svc: ClusterService) {
  if (!metKopie(svc) || !svc.stores.length) return null;
  const stand = kopieStand(svc), er = svc.stores.map((s) => stand[s.name]).filter((x) => x?.at), nieuwste = [...er].sort((a, b) => b.at! - a.at!)[0];
  return { in: er.length, van: svc.stores.length, versie: nieuwste?.versie ?? null, at: nieuwste?.at ?? null, code: er.some((x) => x.code) };
}

/** Voor Gezondheid. Zolang er ergens een verse kopie staat is het goed: een nieuwe server heeft er één nodig. */
export function programmaCheck(svc: ClusterService, nu = Date.now()): Check | null {
  if (!metKopie(svc) || !svc.stores.length) return null;
  const stand = kopieStand(svc), er = svc.stores.map((s) => stand[s.name]).filter((x) => x?.at), basis = { id: "programma", group: "Back-up" as const, title: "Het programma in je eigen opslag" };
  const nieuwste = Math.max(0, ...er.map((x) => x.at!)), begon = Math.min(nu, ...Object.values(stand).map((x) => x.sinds ?? nu));
  if (!nieuwste) return nu - begon < 2 * DAG ? null : { ...basis, status: "warn", detail: "Er staat nog geen kopie van het programma in je opslag. Is GitHub er niet, dan kan er zolang geen nieuwe server bij." };
  if (nu - nieuwste > OUD_MS && nu - begon >= 2 * DAG) return { ...basis, status: "warn", detail: "De kopie van het programma in je opslag is al een paar weken niet bijgewerkt. Je cloud blijft het proberen." };
  return { ...basis, status: "ok", detail: er.length === svc.stores.length ? "Staat in al je opslagplaatsen. Een nieuwe server kan beginnen, ook als GitHub er niet is." : `Staat in ${er.length} van je ${svc.stores.length} opslagplaatsen. Een nieuwe server kan beginnen, ook als GitHub er niet is.` };
}
