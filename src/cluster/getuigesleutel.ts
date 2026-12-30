/**
 * Elke scheidsrechter zijn eigen sleutel. Daarmee leest en beantwoordt hij alleen berichten die voor hem bedoeld zijn: niet wat je servers elkaar sturen, en niet wat een
 * andere scheidsrechter krijgt. Elke server met je gegevens leidt die sleutel zelf af uit de hoofdsleutel (transport.ts), dus hij staat verder nergens.
 *
 * Een scheidsrechter van voor deze versie kreeg de clustersleutel, die voor iedereen gelijk is. De leider geeft hem een eigen sleutel zodra elke server met gegevens dit
 * kent, en ook elke versie waar je cloud nog naar terug kan: een oudere versie zou zijn scheidsrechter anders niet meer verstaan. Hij houdt de oude tot het eerste
 * bericht met de nieuwe binnen is, zodat een antwoord dat wegvalt hem niet buitensluit. Daarna vergeet hij de oude.
 */
import { parseKey } from "./crypto.js";
import { writeClusterConfig, type ClusterConfig } from "./config.js";
import type { ClusterService } from "./service.js";
import { alsLid, lidVan, nuEigen, openMsg, rpc, sleutelVanLid } from "./transport.js";
import { featureMissing, FEATURES, leerKennen, nodeInfos } from "./updates.js";
import { gedraaid, keuzes } from "./vorige.js";
import { VERSION } from "../version.js";

export const GETUIGE_FEATURE = "getuige-sleutel-v1";
FEATURES.push(GETUIGE_FEATURE);

export type Bericht = { type: string } & Record<string, unknown>;
/** Een binnengekomen bericht, met de sleutel waarmee het antwoord teruggaat. `lid`: het komt van een scheidsrechter, met zijn eigen sleutel. */
export interface Binnen { m: Bericht; key: Buffer; lid: string | null }

/** Voor een server met je gegevens. Van een scheidsrechter met een eigen sleutel is er maar één bericht: dat hij zich aansluit. */
export function vanAnder(cluster: Buffer, body: Buffer, koppen: Record<string, unknown>): Binnen {
  const lid = lidVan(koppen), zijn = lid && sleutelVanLid(cluster, lid);
  return zijn ? { m: openMsg<Bericht>(zijn, body), key: zijn, lid } : { m: openMsg<Bericht>(cluster, body), key: cluster, lid: null };
}
export const magLid = (b: Binnen) => !b.lid || (b.m.type === "join" && b.m.nodeId === b.lid);

/** De kant van de scheidsrechter: zijn sleutel, en zolang nodig de vorige. */
export class Getuigeslot {
  constructor(private cfg: ClusterConfig, private file: string, private key: Buffer) {}
  get eigen() { return !!this.cfg.eigenSleutel; }
  open(body: Buffer): Binnen {
    try {
      const m = openMsg<Bericht>(this.key, body);
      if (this.cfg.vorigeSleutel) { delete this.cfg.vorigeSleutel; writeClusterConfig(this.file, this.cfg); }
      return { m, key: this.key, lid: null };
    } catch (e) {
      if (!this.cfg.vorigeSleutel) throw e;
      const oud = parseKey(this.cfg.vorigeSleutel); return { m: openMsg<Bericht>(oud, body), key: oud, lid: null };
    }
  }
  /** Van de leider. Eerst op de schijf, dan pas ja zeggen. Heeft hij er al een, dan verandert er niets meer. */
  krijg(sleutel: unknown): { ok: boolean } {
    if (this.eigen) return { ok: true };
    const nieuw = parseKey(String(sleutel)), was = this.cfg.clusterKey!;
    const cfg = { ...this.cfg, clusterKey: nieuw.toString("hex"), eigenSleutel: true, vorigeSleutel: was };
    writeClusterConfig(this.file, cfg); Object.assign(this.cfg, cfg); this.key = alsLid(nieuw, this.cfg.nodeId);
    return { ok: true };
  }
}

/** Mag een scheidsrechter hier al een eigen sleutel? */
export const magEigen = (svc: ClusterService) => !featureMissing(svc, GETUIGE_FEATURE) && keuzes(gedraaid(svc), VERSION(), null).every((g) => g.getuige);

/** Wat een nieuwe scheidsrechter in zijn configuratie krijgt. */
export const sleutelVoorNieuwe = (svc: ClusterService, id: string): Pick<ClusterConfig, "clusterKey" | "eigenSleutel"> =>
  magEigen(svc) ? { clusterKey: sleutelVanLid(svc.keys.cluster, id)!.toString("hex"), eigenSleutel: true } : { clusterKey: svc.keys.cluster.toString("hex") };

/** Op de leider: een scheidsrechter die er al was krijgt zijn eigen sleutel. Antwoordt hij niet, dan de volgende ronde weer. */
export async function sleutelRonde(svc: ClusterService) {
  if (!magEigen(svc)) return;
  for (const n of svc.nodes("status = 'ready' AND kind = 'witness'")) {
    const info = nodeInfos(svc)[n.id];
    if (!n.cluster_url || !info?.features?.includes(GETUIGE_FEATURE) || info.eigenSleutel) continue;
    const r = await rpc<{ ok?: boolean }>(svc.keys.cluster, n.cluster_url, { type: "eigenSleutel", sleutel: sleutelVanLid(svc.keys.cluster, n.id)!.toString("hex") }, 3000, n).catch(() => null);
    if (!r?.ok) continue;
    nuEigen(n.cluster_url, n.id); await leerKennen(svc, n);
    svc.event("node", "Je scheidsrechter heeft nu een eigen sleutel. Daarmee kan hij alleen stemmen.");
  }
}
