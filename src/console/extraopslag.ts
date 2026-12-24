/**
 * Een aparte sleutel bij Scaleway voor de extra back-up (src/console/mijncloud.ts). De cloud mag daarmee lezen en toevoegen,
 * maar niets wissen: wie op de server inbreekt, kan de back-up dus niet weggooien. Alles is herhaalbaar.
 */
import crypto from "node:crypto";
import { sleep } from "../cluster/adapters/http.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { scw, scwProject } from "./extras.js";

const APP = "eigen-cloud-back-up";
/** Lezen en toevoegen, niet verwijderen (scaleway.com/en/docs/iam/reference-content/permission-sets/). */
const RECHTEN = ["ObjectStorageReadOnly", "ObjectStorageObjectsWrite"];

/** Kan deze sleutel lezen, zoeken en toevoegen? Een nieuwe sleutel werkt soms pas na even wachten. */
export async function sleutelWerkt(c: StoreConfig, wachtMs = 5000, keer = 1): Promise<boolean> {
  const s = makeStore(c);
  for (let i = 1; ; i++) {
    try {
      await s.put("test/sleutel", Buffer.from("eigen-cloud"));
      if ((await s.getBuffer("test/sleutel"))?.toString() !== "eigen-cloud") throw new Error("teruglezen gaf iets anders");
      await s.list("db/");
      if (await s.head(`test/${crypto.randomBytes(6).toString("hex")}`)) throw new Error("onverwacht bestand");
      return true;
    } catch { if (i >= keer) return false; await sleep(wachtMs); }
  }
}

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
    const apps = await scw("GET", `/iam/v1alpha1/applications?organization_id=${q(org)}&name=${APP}`, geheim);
    app = (apps?.applications ?? []).find((x: { name: string }) => x.name === APP)?.id
      ?? (await scw("POST", "/iam/v1alpha1/applications", geheim, { name: APP, organization_id: org, description: "Extra back-up van je eigen cloud" })).id;
    const beleid = await scw("GET", `/iam/v1alpha1/policies?organization_id=${q(org)}&application_ids=${q(app)}`, geheim);
    if (!(beleid?.policies ?? []).some((x: { application_id?: string }) => x.application_id === app)) {
      await scw("POST", "/iam/v1alpha1/policies", geheim, { name: APP, organization_id: org, application_id: app, description: "Alleen lezen en toevoegen, niet verwijderen", rules: [{ permission_set_names: RECHTEN, project_ids: [project] }] });
    }
    const k = await scw("POST", "/iam/v1alpha1/api-keys", geheim, { application_id: app, default_project_id: project, description: "Extra back-up van je eigen cloud" });
    store = { ...beheer, accessKey: k.access_key, secretKey: k.secret_key };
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
