/**
 * De servers geven hun logboek aan elkaar door. Elke dataserver vraagt elke minuut aan de andere wat hij nog niet heeft, ook aan de kleine server
 * die alleen meekijkt. Los van wie er leidt en van de database: ook als dat hapert, gaat dit door.
 */
import type { Member } from "../cluster/config.js";
import type { Pakket, Stand } from "./opslag.js";
import { logdoos } from "./vang.js";

const ELKE_MS = 60_000, MAX_PAKKETTEN = 40;
/** Wanneer elke server voor het laatst zijn regels gaf. */
export const gehoord = new Map<string, number>();

export interface Deelt { self: { id: string }; members: () => Member[]; vraag: (m: Member, bericht: unknown) => Promise<unknown> }

/** Het antwoord op de vraag van een andere server. */
export function antwoord(heeft: unknown): Pakket {
  const d = logdoos(), stand: Stand = heeft && typeof heeft === "object" ? heeft as Stand : {};
  return d ? d.geef(stand) : { regels: [], bronnen: {}, meer: false };
}

export async function haalOp(s: Deelt, nu = Date.now()) {
  const d = logdoos(); if (!d) return;
  await Promise.all(s.members().filter((m) => m.id !== s.self.id).map(async (m) => {
    try {
      for (let i = 0; i < MAX_PAKKETTEN; i++) {
        const p = await s.vraag(m, { type: "logboek", heeft: d.stand() }) as Partial<Pakket> | null;
        // Een server met een oudere versie kent deze vraag nog niet.
        if (!p || !Array.isArray(p.regels)) return;
        gehoord.set(m.id, nu); d.neem(p as Pakket);
        if (!p.meer || !p.regels.length) return;
      }
    } catch { /* even weg: de volgende minuut weer. Dat hij weg is, meldt het cluster zelf al. */ }
  }));
}

export function startDelen(s: Deelt) {
  let loopt = false;
  setInterval(() => {
    if (loopt) return;
    loopt = true;
    void haalOp(s).catch(() => { /* volgende keer */ }).finally(() => { loopt = false; });
  }, process.env.CLUSTER_FAST === "1" ? 2000 : ELKE_MS).unref();
}
