/**
 * De extra back-up van "Mijn cloud" bij een andere aanbieder (Scaleway, Amsterdam). Met één API-sleutel van de eigenaar:
 * een eigen bucket waarin niets binnen 30 dagen te wissen is, en een aparte sleutel voor de cloud die alleen mag lezen
 * en toevoegen. Wie op de server inbreekt, kan de back-up dus niet weggooien. Alles is herhaalbaar.
 */
import crypto from "node:crypto";
import { prepareStore } from "../cluster/admin.js";
import { getAdapter } from "../cluster/adapters.js";
import { sleep } from "../cluster/adapters/http.js";
import { S3Store, makeStore, type StoreConfig } from "../cluster/stores.js";
import { scw, scwKeys, scwProject } from "./extras.js";

export interface ScalewaySleutels { accessKey: string; secretKey: string }
const VOORVOEGSEL = "mijn-cloud-backup-";
const APP = "eigen-cloud-back-up";
/** Lezen en toevoegen, niet verwijderen (scaleway.com/en/docs/iam/reference-content/permission-sets/). */
const RECHTEN = ["ObjectStorageReadOnly", "ObjectStorageObjectsWrite"];

export class ExtraOpslag {
  readonly regio = getAdapter("scaleway")!.storage!.regions[0];
  readonly naam = `scaleway-${this.regio.id}-backup`;
  private k: ScalewaySleutels;
  constructor(sleutels: ScalewaySleutels, private log: (s: string) => void, private wachtMs = 5000, private url?: () => string) { this.k = scwKeys(sleutels); }

  private config(bucket: string, k = this.k): StoreConfig {
    return { name: this.naam, type: "s3", purpose: "backup", country: this.regio.country, endpoint: this.url?.() ?? this.regio.endpoint, region: this.regio.id, bucket, ...k };
  }

  /** De bestaande back-upbucket, met de sleutel van de eigenaar. */
  async zoek(): Promise<StoreConfig | null> {
    const buckets = (await (makeStore(this.config("x")) as S3Store).listBuckets()).filter((b) => b.startsWith(VOORVOEGSEL)).sort();
    if (buckets.length > 1) throw new Error("Bij Scaleway staan meer back-ups van een eigen cloud. Haal de oude weg, of gebruik een sleutel van het juiste project.");
    return buckets.length ? this.config(buckets[0]) : null;
  }

  /** Bucket klaarzetten en een werkende sleutel voor de cloud; `huidig` is wat de cloud nu gebruikt. */
  async zorgVoor(huidig?: StoreConfig): Promise<StoreConfig> {
    const gevonden = await this.zoek();
    const beheer = gevonden ?? this.config(VOORVOEGSEL + crypto.randomBytes(5).toString("hex"));
    if (!gevonden) {
      const stappen = await prepareStore(beheer);
      const mis = stappen.filter((s) => !s.ok);
      const slot = mis.find((s) => /Onveranderbaar|Versiebeheer/.test(s.label));
      if (mis.some((s) => s !== slot && !/Onveranderbaar|Versiebeheer/.test(s.label))) throw new Error(`De opslag bij Scaleway kon niet worden klaargezet: ${mis.map((s) => s.detail ?? s.label).join(", ")}`);
      this.log(slot ? "! Scaleway kon de bescherming tegen wissen niet aanzetten; de cloud zelf wist er nooit iets" : "✓ Opslag gemaakt bij Scaleway in Amsterdam; wat erin staat is 30 dagen niet te wissen");
    } else this.log("✓ Opslag bij Scaleway in Amsterdam gevonden");
    if (huidig && huidig.bucket === beheer.bucket && await this.werkt(huidig, 1)) return huidig;
    return this.config(beheer.bucket!, await this.eigenSleutel(beheer));
  }

  /** Kan deze sleutel lezen, zoeken en toevoegen? Een nieuwe sleutel werkt soms pas na even wachten. */
  private async werkt(c: StoreConfig, keer = 24): Promise<boolean> {
    const s = makeStore(c);
    for (let i = 1; ; i++) {
      try {
        await s.put("test/sleutel", Buffer.from("eigen-cloud"));
        if ((await s.getBuffer("test/sleutel"))?.toString() !== "eigen-cloud") throw new Error("teruglezen gaf iets anders");
        await s.list("db/");
        if (await s.head(`test/${crypto.randomBytes(6).toString("hex")}`)) throw new Error("onverwacht bestand");
        return true;
      } catch { if (i >= keer) return false; await sleep(this.wachtMs); }
    }
  }

  private async eigenSleutel(beheer: StoreConfig): Promise<ScalewaySleutels> {
    const geheim = this.k.secretKey, q = encodeURIComponent;
    let nieuw: ScalewaySleutels, app: string;
    try {
      const project = await scwProject(this.k.accessKey, geheim);
      const org = (await scw("GET", `/account/v3/projects/${q(project)}`, geheim))?.organization_id as string;
      const apps = await scw("GET", `/iam/v1alpha1/applications?organization_id=${q(org)}&name=${APP}`, geheim);
      app = (apps?.applications ?? []).find((x: { name: string }) => x.name === APP)?.id
        ?? (await scw("POST", "/iam/v1alpha1/applications", geheim, { name: APP, organization_id: org, description: "Extra back-up van je eigen cloud" })).id;
      const beleid = await scw("GET", `/iam/v1alpha1/policies?organization_id=${q(org)}&application_ids=${q(app)}`, geheim);
      if (!(beleid?.policies ?? []).some((x: { application_id?: string }) => x.application_id === app)) {
        await scw("POST", "/iam/v1alpha1/policies", geheim, { name: APP, organization_id: org, application_id: app, description: "Alleen lezen en toevoegen, niet verwijderen", rules: [{ permission_set_names: RECHTEN, project_ids: [project] }] });
      }
      const k = await scw("POST", "/iam/v1alpha1/api-keys", geheim, { application_id: app, default_project_id: project, description: "Extra back-up van je eigen cloud" });
      nieuw = { accessKey: k.access_key, secretKey: k.secret_key };
    } catch (e) {
      if ((e as { status?: number }).status !== 403 && !/project van deze sleutel/.test((e as Error).message)) throw e;
      this.log("! Je sleutel mag geen aparte sleutel voor de cloud maken; de cloud gebruikt nu jouw sleutel");
      return this.k;
    }
    if (!(await this.werkt({ ...beheer, ...nieuw }))) throw new Error("De nieuwe sleutel voor de extra back-up werkt nog niet. Kies over een paar minuten opnieuw 'back-up'.");
    this.log("✓ Aparte sleutel voor je cloud gemaakt: die kan lezen en toevoegen, niet wissen");
    this.opruimen = async () => {
      const lijst = await scw("GET", `/iam/v1alpha1/api-keys?application_id=${q(app)}`, geheim);
      for (const x of (lijst?.api_keys ?? []) as { access_key: string; application_id?: string }[]) {
        if (x.application_id === app && x.access_key !== nieuw.accessKey) await scw("DELETE", `/iam/v1alpha1/api-keys/${q(x.access_key)}`, geheim);
      }
    };
    return nieuw;
  }

  /** Eerdere sleutels van de cloud weghalen; pas aanroepen als de cloud de nieuwe gebruikt. */
  opruimen: () => Promise<void> = async () => {};
}
