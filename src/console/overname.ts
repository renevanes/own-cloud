/**
 * 'overname-proef': echt uitproberen of je reserve het overneemt. Je hoofdcloud in Amsterdam gaat uit, de reserve moet binnen een
 * paar minuten zelf de leiding nemen, en daarna gaat Amsterdam weer aan en krijgt hij de leiding terug. Hij begint alleen als alle
 * servers klaar en bij zijn, en Amsterdam gaat altijd weer aan, ook als er onderweg iets misgaat.
 */
import { sleep } from "../cluster/adapters/http.js";
import type { HoofdStand } from "../cluster/reserve.js";

export async function proefOvername(x: {
  /** Stand van de servers, gevraagd aan de server op dit adres (hij stuurt het door naar de hoofdcloud); null: geen antwoord. */
  stand: (ip: string) => Promise<HoofdStand | null>;
  maakHoofd: (ip: string, nodeId: string) => Promise<boolean>;
  /** Antwoordt de webapp op dit adres? */
  leeft: (ip: string) => Promise<boolean>;
  power: (aan: boolean) => Promise<void>;
  /** De gewenste hoofdcloud en de reserve. */
  hoofd: { id: string; ip: string }; reserve: { id: string; ip: string };
  log: (s: string) => void; wachtMs: number; maxWachtMs: number;
}) {
  const { hoofd, reserve } = x, stap = (s: string) => x.log(`✓ ${s}`);
  const tot = async (klaar: () => Promise<boolean>, fout: string) => {
    for (const eind = Date.now() + x.maxWachtMs; !(await klaar()); await sleep(x.wachtMs)) if (Date.now() > eind) throw new Error(fout);
  };
  const klaar = (s: HoofdStand | null) => !!s && s.servers.some((n) => n.kind === "witness" && n.status === "ready")
    && [hoofd, reserve].every((y) => s.servers.some((n) => n.id === y.id && n.status === "ready" && n.bij));
  const leiding = async (fout: string) => tot(async () => {
    const s = await x.stand(reserve.ip);
    if (s?.hoofd === hoofd.id) return true;
    if (klaar(s)) await x.maakHoofd(reserve.ip, hoofd.id).catch(() => false);
    return false;
  }, fout);

  if (!klaar(await x.stand(reserve.ip))) throw new Error("Nog niet al je servers zijn klaar en bij; er is niets veranderd. Kies 'status'.");
  await leiding("Amsterdam kon de leiding niet krijgen; er is niets uitgezet");
  stap("Amsterdam is je hoofdcloud");

  x.log("  Amsterdam gaat nu uit");
  const begin = Date.now();
  try {
    await x.power(false);
    await tot(async () => (await x.stand(reserve.ip))?.hoofd === reserve.id && x.leeft(reserve.ip), "De reserve nam het niet over. Amsterdam gaat weer aan.");
    stap(`De reserve heeft het vanzelf overgenomen, binnen ${Math.ceil((Date.now() - begin) / 1000)} seconden nadat Amsterdam uit moest`);
  } finally { await x.power(true); }
  stap("Amsterdam staat weer aan");
  await tot(async () => klaar(await x.stand(reserve.ip)), "Amsterdam staat aan, maar is nog niet bij. Je cloud draait op de reserve; kies later 'status'.");
  await leiding("Amsterdam is weer bij, maar kreeg de leiding niet terug. Je cloud draait op de reserve.");
  stap("Amsterdam is weer je hoofdcloud, en alles is bij");
}
