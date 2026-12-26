import { listChain } from "../cluster/backup.js";
import type { ObjectStore } from "../cluster/stores.js";
import { sleep } from "../cluster/adapters/http.js";

type Vraag = (ip: string, host: string, pad: string, body?: unknown, token?: string) => Promise<{ status: number; json: any }>;

/**
 * Laat de hoofdcloud een volledige back-up maken en wacht tot die in een opslag staat. Een server die daarna start en zijn database moet
 * terughalen, hoeft dan geen duizenden losse delen te lezen. `false`: het lukte niet op tijd; er is dan niets stuk.
 */
export async function verseBackup(o: { vraag: Vraag; ip: string; host: string; wachtwoord: string; stores: ObjectStore[]; wachtMs: number; maxWachtMs: number }): Promise<boolean> {
  const eind = Date.now() + o.maxWachtMs, vraag = (pad: string, body?: unknown, token?: string) => o.vraag(o.ip, o.host, pad, body, token).catch(() => null);
  const nieuwste = async (s: ObjectStore) => (await listChain(s).catch(() => null))?.snapshots[0]?.ts ?? 0;
  const eerst = await Promise.all(o.stores.map(nieuwste));
  // Zonder bereikbare reserve bevestigt de hoofdcloud traag (503). Inloggen mag dan een paar keer; een fout wachtwoord proberen we niet nog eens.
  let token: string | undefined;
  for (let i = 0; i < 8 && !token; i++) {
    if (i) await sleep(o.wachtMs);
    const a = await vraag("/api/login", { password: o.wachtwoord });
    token = a?.json?.token;
    if (!token && a && a.status < 500) return false;
  }
  if (!token) return false;
  try {
    // Eén keer vragen: ook na een 503 staat de opdracht er, en een tweede zou nog een back-up maken.
    const a = await vraag("/api/cluster/jobs", { type: "snapshot" }, token);
    if (a && a.status !== 503 && a.status >= 400) return false;
    for (;;) {
      const nu = await Promise.all(o.stores.map(nieuwste));
      if (nu.some((ts, i) => ts > eerst[i] && eerst[i] > 0) || (eerst.every((ts) => !ts) && nu.some(Boolean))) return true;
      if (Date.now() > eind) return false;
      await sleep(o.wachtMs);
    }
  } finally { await vraag("/api/logout", {}, token); }
}
