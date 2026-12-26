import { clusterStatus, sendJob } from "../cluster/admin.js";
import type { ClusterConfig } from "../cluster/config.js";
import type { ObjectStore } from "../cluster/stores.js";
import { sleep } from "../cluster/adapters/http.js";

/** Rechtstreeks met de leider praten over de clusterpoort (verzegeld, opdrachten ondertekend met de hoofdsleutel). Vervangbaar in tests. */
export interface Overleg { stand(c: ClusterConfig): Promise<{ leaderUrl: string | null; live: any }>; opdracht(c: ClusterConfig, url: string, soort: string, params?: Record<string, unknown>): Promise<{ ok: boolean; id?: string; error?: string }>; leeft(url: string): Promise<string> }
export const overleg: Overleg = {
  stand: clusterStatus,
  opdracht: (c, url, soort, params) => sendJob(c, url, soort, params),
  leeft: (url) => fetch(`${url}/cluster/health`, { signal: AbortSignal.timeout(5000) }).then(async (r) => `${r.status} ${(await r.text()).slice(0, 120)}`, () => "geen antwoord"),
};

/**
 * Laat de hoofdcloud een volledige back-up maken en wacht tot die in een opslag staat. Een server die daarna start en zijn database moet
 * terughalen, hoeft dan geen duizenden losse delen te lezen. `false`: het lukte niet op tijd; er is dan niets stuk.
 */
export async function verseBackup(o: { c: ClusterConfig; stores: ObjectStore[]; met: Overleg; wachtMs: number; maxWachtMs: number }): Promise<boolean> {
  const eind = Date.now() + o.maxWachtMs;
  // Een opslag die nu niet te lezen is, telt niet mee: anders lijkt een oude back-up straks nieuw.
  const nieuwste = async (s: ObjectStore) => { try { return (await s.list("db/snapshots/")).reduce((m, x) => Math.max(m, Number(/-(\d+)\.snap$/.exec(x.key)?.[1] ?? 0)), 0); } catch { return null; } };
  const eerst = await Promise.all(o.stores.map(nieuwste));
  // Niet via het webadres: zonder reserve bevestigt de hoofdcloud traag, en dan lukt inloggen niet.
  const { leaderUrl } = await o.met.stand(o.c).catch(() => ({ leaderUrl: null }));
  if (!leaderUrl || !(await o.met.opdracht(o.c, leaderUrl, "snapshot").catch(() => null))?.ok) return false;
  for (;;) {
    const nu = await Promise.all(o.stores.map(nieuwste));
    if (nu.some((ts, i) => ts !== null && eerst[i] !== null && ts > eerst[i]!)) return true;
    if (Date.now() > eind) return false;
    await sleep(o.wachtMs);
  }
}
