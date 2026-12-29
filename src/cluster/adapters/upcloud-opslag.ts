import { api, sleep } from "./http.js";
import type { OpslagMaken } from "./types.js";
import { upcAuth, upcBase } from "./upcloud-api.js";

/**
 * Managed Object Storage bij UpCloud aanmaken met alleen het API-token (developers.upcloud.com/1.3/21-managed-object-storage):
 * instantie → bucket → gebruiker met toegangssleutel. Alles is herhaalbaar: wat er al is, wordt gebruikt.
 */

interface Dienst { uuid: string; name: string; region: string; operational_state: string; endpoints?: { domain_name: string; type: string; mode?: string }[] }

/** Voorkeur: Frankfurt (dicht bij Amsterdam, maar een ander land), daarna de andere regio's in de EU. */
const REGIOS: [string, string][] = [["europe-2", "DE"], ["europe-1", "FI"], ["europe-3", "SE"], ["europe-4", "DK"]];
const BELEID = "ECSS3FullAccess";
/** Voor een sleutel die niets kan veranderen of wissen. */
export const ALLEEN_LEZEN = "ECSS3ReadOnlyAccess";

export class UpCloudOpslag {
  private base: string;
  private headers: Record<string, string>;
  constructor(fields: Record<string, string>, private wachtMs = 5000) {
    this.base = `${upcBase(fields)}/object-storage-2`;
    this.headers = { authorization: upcAuth(fields), "content-type": "application/json" };
  }
  private async call(method: string, path: string, body?: unknown, okStatus: number[] = []) {
    for (let poging = 1; ; poging++) {
      try {
        return await api(`${this.base}${path}`, { method, headers: this.headers, body: body === undefined ? undefined : JSON.stringify(body), okStatus });
      } catch (e) {
        // UpCloud geeft tijdens het klaarzetten soms even een 5xx. Alleen lezen is veilig om te herhalen.
        const fout = (e as Error).message;
        if (method !== "GET" || poging >= 6 || / → 4\d\d /.test(fout)) throw e;
        await sleep(this.wachtMs * poging);
      }
    }
  }

  async zoek(naam: string): Promise<Dienst | null> {
    const { json } = await this.call("GET", "?limit=100");
    return (json as Dienst[]).find((d) => d.name === naam && !/^delete/.test(d.operational_state)) ?? null;
  }

  /** De instantie met deze naam, zo nodig nieuw (in `wens`, anders waar het kan); wacht tot hij draait en een openbaar adres heeft. */
  async zorgVoor(naam: string, maxMs = 35 * 60_000, wens?: string) {
    let d = await this.zoek(naam);
    const nieuw = !d;
    if (!d) {
      const { json } = await this.call("GET", "/regions");
      const er = new Set((json as { name: string }[]).map((r) => r.name));
      const regio = REGIOS.find(([r]) => er.has(r) && (!wens || r === wens));
      if (!regio) throw new Error(wens ? "UpCloud heeft op deze plek geen opslag voor je account. Kies een andere locatie." : "UpCloud heeft geen opslag in de EU voor dit account");
      d = (await this.call("POST", "", {
        name: naam, region: regio[0], configured_status: "started", termination_protection: false,
        networks: [{ name: "openbaar", type: "public", family: "IPv4" }], labels: [{ key: "gemaakt-door", value: "eigen-cloud" }],
      })).json as Dienst;
    }
    const tot = Date.now() + maxMs;
    for (;;) {
      const adres = d.endpoints?.find((e) => e.type === "public" && (e.mode ?? "api") === "api")?.domain_name;
      if (d.operational_state === "running" && adres) return { uuid: d.uuid, regio: d.region, land: REGIOS.find(([r]) => r === d!.region)?.[1] ?? "EU", adres, nieuw };
      if (Date.now() > tot) throw new Error(`De opslag bij UpCloud is nog niet klaar (stand: ${d.operational_state}). Probeer het later opnieuw.`);
      await sleep(this.wachtMs);
      d = (await this.call("GET", `/${d.uuid}`)).json as Dienst;
    }
  }

  async heeftBucket(uuid: string, naam: string) {
    const { json } = await this.call("GET", `/${uuid}/buckets`);
    return (json as { name: string }[]).some((b) => b.name === naam);
  }
  async zorgVoorBucket(uuid: string, naam: string) {
    if (await this.heeftBucket(uuid, naam)) return;
    await this.call("POST", `/${uuid}/buckets`, { name: naam });
  }

  /** Verwijdert de bucket met alles wat erin staat. */
  async bucketWeg(uuid: string, naam: string) {
    if (await this.heeftBucket(uuid, naam)) await this.call("DELETE", `/${uuid}/buckets/${encodeURIComponent(naam)}`, undefined, [404]);
  }

  /**
   * De hele instantie met deze naam weg, met de buckets, de gebruikers en de sleutels erin. UpCloud doet dat na `force` op zijn eigen moment; zolang hij er
   * mee bezig is telt hij niet meer mee. true = er staat er geen meer.
   */
  async dienstWeg(naam: string): Promise<boolean> {
    const { json } = await this.call("GET", "?limit=100"), er = (json as Dienst[]).filter((d) => d.name === naam && !/^delete/.test(d.operational_state));
    for (const d of er) await this.call("DELETE", `/${d.uuid}?force=true`, undefined, [404]);
    return !er.length;
  }

  /** Gebruiker met toegang tot deze instantie (volledig, tenzij `recht` minder zegt) en één verse sleutel; eerdere sleutels van die gebruiker vervallen. */
  async nieuweSleutel(uuid: string, gebruiker: string, recht = BELEID): Promise<{ accessKey: string; secretKey: string }> {
    const pad = `/${uuid}/users/${gebruiker}`;
    const { status } = await this.call("GET", pad, undefined, [404]);
    if (status === 404) await this.call("POST", `/${uuid}/users`, { username: gebruiker });
    const { json: beleid } = await this.call("GET", `${pad}/policies`);
    if (!(beleid as { name: string }[]).some((p) => p.name === recht)) await this.call("POST", `${pad}/policies`, { name: recht });
    await this.sleutelsWeg(uuid, gebruiker);
    const { json: k } = await this.call("POST", `${pad}/access-keys`);
    return { accessKey: k.access_key_id, secretKey: k.secret_access_key };
  }

  async sleutelsWeg(uuid: string, gebruiker: string) {
    const pad = `/${uuid}/users/${gebruiker}/access-keys`;
    const { json, status } = await this.call("GET", pad, undefined, [404]);
    if (status !== 404) for (const k of json as { access_key_id: string }[]) await this.call("DELETE", `${pad}/${encodeURIComponent(k.access_key_id)}`, undefined, [404]);
  }
}

/** Een eigen instantie per plek, met een gebruiker die alleen daar iets mag. Het token voor je servers mag dit bij UpCloud ook. */
export const upcloudMaakt: OpslagMaken = {
  velden: [{ key: "token", label: "API-token", secret: true }],
  metServers: true, traag: true,
  plekken: [["europe-2", "Frankfurt", "DE"], ["europe-1", "Helsinki", "FI"], ["europe-3", "Stockholm", "SE"], ["europe-4", "Kopenhagen", "DK"]].map(([id, label, country]) => ({ id, label, country, endpoint: "" })),
  async maak(velden, w) {
    const opslag = new UpCloudOpslag(velden, w.wachtMs);
    try {
      const p = await opslag.zorgVoor(w.naam, undefined, w.plek.id), sleutel = await opslag.nieuweSleutel(p.uuid, "eigen-cloud");
      await opslag.zorgVoorBucket(p.uuid, w.bucket);
      return { endpoint: `https://${p.adres}`, region: p.regio, ...sleutel };
    } catch (e) {
      if (/ → 40[13] /.test((e as Error).message)) throw new Error("UpCloud weigert deze sleutel voor opslag. Vul een token in van je hoofdaccount. Er is niets gekoppeld.");
      throw e;
    }
  },
  weg: (velden, w) => new UpCloudOpslag(velden).dienstWeg(w.naam),
};
