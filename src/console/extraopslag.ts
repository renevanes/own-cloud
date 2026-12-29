/**
 * Een aparte sleutel bij Scaleway voor de extra back-up (src/console/mijncloud.ts). De cloud mag daarmee lezen en toevoegen,
 * maar niets wissen: wie op de server inbreekt, kan de back-up dus niet weggooien. Alles is herhaalbaar.
 */
import { scw, scwProject } from "../cluster/adapters/scaleway-api.js";
import { beperkteSleutel } from "../cluster/adapters/scaleway-opslag.js";
import { sleutelWerkt } from "../cluster/opslagmaken.js";
import type { StoreConfig } from "../cluster/stores.js";

const APP = "eigen-cloud-back-up";
/** Lezen en toevoegen, niet verwijderen (scaleway.com/en/docs/iam/reference-content/permission-sets/). */
const RECHTEN = ["ObjectStorageReadOnly", "ObjectStorageObjectsWrite"];

/**
 * `beheer`: de back-upplek met de sleutel van de eigenaar. Geeft dezelfde plek met een eigen sleutel voor de cloud, en
 * `opruimen` om eerdere sleutels weg te halen; roep dat pas aan als de cloud de nieuwe gebruikt.
 */
export async function eigenSleutel(beheer: StoreConfig, log: (s: string) => void, wachtMs = 5000): Promise<{ store: StoreConfig; opruimen: () => Promise<void> }> {
  const geheim = beheer.secretKey!, q = encodeURIComponent;
  let store: StoreConfig, app: string;
  try {
    const project = await scwProject(beheer.accessKey!, geheim);
    const org = (await scw("GET", `/account/v3/projects/${q(project)}`, geheim))?.organization_id as string;
    const k = await beperkteSleutel(geheim, org, { naam: APP, regel: APP, over: "Extra back-up van je eigen cloud", beleid: "Alleen lezen en toevoegen, niet verwijderen", rechten: RECHTEN, project });
    app = k.app;
    store = { ...beheer, accessKey: k.accessKey, secretKey: k.secretKey };
  } catch (e) {
    if ((e as { status?: number }).status !== 403 && !/project van deze sleutel/.test((e as Error).message)) throw e;
    log("! Je sleutel mag geen aparte sleutel voor de cloud maken; de cloud gebruikt nu jouw sleutel");
    return { store: beheer, opruimen: async () => {} };
  }
  if (!(await sleutelWerkt(store, wachtMs, 24))) throw new Error("De nieuwe sleutel voor de extra back-up werkt nog niet. Kies het over een paar minuten opnieuw.");
  log("✓ Aparte sleutel voor je cloud gemaakt: die kan lezen en toevoegen, niet wissen");
  return { store, opruimen: async () => {
    const lijst = await scw("GET", `/iam/v1alpha1/api-keys?bearer_id=${q(app)}&page_size=100`, geheim);
    for (const x of (lijst?.api_keys ?? []) as { access_key: string; application_id?: string }[]) {
      if (x.application_id === app && x.access_key !== store.accessKey) await scw("DELETE", `/iam/v1alpha1/api-keys/${q(x.access_key)}`, geheim);
    }
  } };
}
