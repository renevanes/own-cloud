/**
 * Iets weghalen bij een aanbieder wat niets meer gebruikt: een losse schijf, een kopie, een los adres, of een server van voor een storing
 * (../oudeservers.ts). Weg is weg, dus:
 *  - alleen de eigenaar, met zijn wachtwoord (aanpassen.ts);
 *  - vlak ervoor vraagt je cloud het account opnieuw op. Is het intussen in gebruik, of is niet te zien of dat zo is, dan gebeurt er niets;
 *  - nooit iets van je cloud zelf, van een andere Eigen Cloud in dit account, of wat bij de aanbieder beschermd is;
 *  - nooit tijdens werk aan je servers: dan hangt een schijf soms even nergens aan.
 */
import { getAdapter } from "../adapters.js";
import { fout } from "../clouds.js";
import type { ClusterService } from "../service.js";
import { isOefening } from "../oefening/groep.js";
import { haalWeg, oudeVan } from "../oudeservers.js";
import { alles, merkWeg, type Bewaard } from "./bewaard.js";
import { leesNu, stand } from "./ronde.js";
import { statusVan, type Soort } from "./soorten.js";

const MAG = new Set<Soort>(["schijf", "kopie", "adres"]);
const wie = (r: Bewaard) => getAdapter(r.aanbieder)?.name ?? r.aanbieder;
const opdracht = (r: Bewaard) => getAdapter(r.aanbieder)?.servers?.opruimen?.plek(r) ?? null;
/** Is dit iets om op te ruimen? Zo niet, dan staat de knop er ook niet. */
export const isRest = (svc: ClusterService, r: Bewaard) => !r.weg && !r.hier && !!oudeVan(svc, r) || !r.weg && r.los && !r.hier && r.hoort !== "cloud" && MAG.has(r.soort) && r.stand !== "bezig";

/** Waarom het niet weg kan, in een zin. null = het kan. */
export function waaromBlijft(svc: ClusterService, r: Bewaard): string | null {
  const cluster = r.daar?.labels?.cluster;
  if (!isRest(svc, r)) return "Dit is in gebruik. Je cloud haalt het niet weg.";
  if (cluster && cluster !== svc.cfg.cluster && !isOefening(cluster, svc.cfg.cluster)) return "Dit is van een andere Eigen Cloud in dit account.";
  if (r.daar?.feiten?.beveiligd === true) return `Dit is bij ${wie(r)} beschermd tegen weghalen. Haal die bescherming daar eerst weg.`;
  if (!svc.cfg.providers[r.aanbieder] || svc.cfg.providers[r.aanbieder].api || !opdracht(r) && !oudeVan(svc, r)) return `Je cloud kan dit niet weghalen. Doe het in je account bij ${wie(r)}.`;
  if (svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type != 'drill'").get()) return "Je servers zijn nog ergens mee bezig. Probeer het over een paar minuten opnieuw.";
  return null;
}

export async function ruimOp(svc: ClusterService, id: string, nu = Date.now()): Promise<Bewaard> {
  const zoek = () => alles(svc).find((x) => x.id === id), eerst = zoek();
  const mag = (r: Bewaard | undefined) => { if (!r) throw fout(409, "Dit is er al niet meer."); const nee = waaromBlijft(svc, r); if (nee) throw fout(409, nee); return r; };
  const r = mag(eerst), van = wie(r);
  await leesNu(svc, r.aanbieder, nu);
  // Van deze plek moeten de servers en deze soort zelf net gelezen zijn, anders weten we niet of iets het gebruikt.
  const b = stand(svc).bij[r.aanbieder], gemist = b?.gemist.some((m) => (m.soort === r.soort || m.soort === "server") && (!m.plek || !r.regio || r.regio.startsWith(m.plek)));
  if (!b || b.at < nu || b.dicht || gemist || !b.gevraagd.includes(r.soort) || !b.gevraagd.includes("server")) throw fout(409, `Je cloud kon nu niet nakijken bij ${van} of iets dit nog gebruikt. Er is niets weggehaald.`);
  if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
  const vers = mag(zoek());
  try {
    const oud = oudeVan(svc, vers);
    if (oud) await haalWeg(svc, oud); else await getAdapter(vers.aanbieder)!.servers!.opruimen!.weg(svc.cfg.providers[vers.aanbieder], opdracht(vers)!);
  } catch (e) {
    const s = statusVan(e);
    if (s === 401 || s === 403) throw fout(409, `De sleutel van je cloud mag dit niet weghalen. Doe het in je account bij ${van}.`);
    if (s !== 404) { console.warn(`opruimen bij ${vers.aanbieder}: ${(e as Error).message}`); throw fout(409, `Weghalen lukte niet. Kijk in je account bij ${van} wat er aan de hand is.`); }
  }
  merkWeg(svc, id, nu);
  return vers;
}
