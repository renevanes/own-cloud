/**
 * De firewall van de aanbieder voor een tijdelijke server. Vlak na het maken neemt een aanbieder dat soms nog niet aan: bij UpCloud is de server dan even
 * "in onderhoud" (in het echt gezien op 29-12-2026). Daarom een paar keer opnieuw, naast de oefening: die wacht er niet op, want de firewall op de
 * server zelf staat dan al dicht. `loopt`: is deze oefening nog bezig? Daarna is de server weg en hoeft het niet meer.
 */
import { sleep } from "../adapters/http.js";
import type { Provider } from "../adapters/types.js";

export async function zetDicht(p: Provider, serverId: string, poort: number, loopt: () => boolean, wachtMs = 20_000, keren = 15): Promise<boolean> {
  if (!p.protect) return true;
  for (let i = 1; ; i++) {
    try { await p.protect(serverId, [poort]); return true; } catch (e) {
      if (!loopt()) return false;
      if (i >= keren) { console.error("oefening, firewall van de aanbieder:", (e as Error).message); return false; }
    }
    await sleep(wachtMs);
    if (!loopt()) return false;
  }
}
