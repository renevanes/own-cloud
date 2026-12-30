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
/** Alleen voor even: een back-up instellen, of oude back-ups weghalen. De sleutel gaat daarna weer weg. */
const BEHEER = "eigen-cloud-beheer";

/**
 * Wat je cloud met een back-up mag: lezen, zoeken en toevoegen. Wissen mag hij niet, ook geen oude versies, en aan de instellingen van de bucket kan hij niets
 * veranderen. Met versiebeheer aan blijft dus alles staan wat er ooit in kwam, ook als iemand er iets overheen schrijft. `ruim` leest ook oude versies; kent
 * UpCloud een van die namen niet, dan zijn dit de drie die in zijn uitleg staan (upcloud.com/docs/guides/restrict-user-access-managed-object-storage).
 */
const toevoegen = (bucket: string, ruim: boolean) => ({ Version: "2012-10-17", Statement: [
  { Effect: "Allow", Action: ["s3:ListBucket", ...(ruim ? ["s3:ListBucketVersions", "s3:ListBucketMultipartUploads", "s3:GetBucketVersioning", "s3:GetBucketLocation"] : [])], Resource: [`arn:aws:s3:::${bucket}`] },
  { Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject", ...(ruim ? ["s3:GetObjectVersion", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"] : [])], Resource: [`arn:aws:s3:::${bucket}/*`] },
] });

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

  /** De instantie waar dit adres bij hoort, of null als die niet in dit account staat. */
  async bij(endpoint: string): Promise<Dienst | null> {
    const host = new URL(endpoint).hostname, { json } = await this.call("GET", "?limit=100");
    return (json as Dienst[]).find((d) => !/^delete/.test(d.operational_state) && d.endpoints?.some((e) => e.domain_name === host)) ?? null;
  }

  /** Het recht om aan deze bucket alleen iets toe te voegen. Geeft de naam ervan. */
  async zorgVoorToevoegen(uuid: string, bucket: string): Promise<string> {
    const naam = `toevoegen-${bucket}`, pad = `/${uuid}/policies`, maak = (ruim: boolean) => this.call("POST", pad, { name: naam, document: encodeURIComponent(JSON.stringify(toevoegen(bucket, ruim))) });
    if ((await this.call("GET", `${pad}/${encodeURIComponent(naam)}`, undefined, [404])).status !== 404) return naam;
    try { await maak(true); } catch (e) { if (!/ → 4(00|22) /.test((e as Error).message)) throw e; await maak(false); }
    return naam;
  }
  /** De sleutel voor je cloud die alleen iets kan toevoegen. Elke bucket heeft een eigen gebruiker. */
  async toevoegSleutel(uuid: string, bucket: string, ernaast = false) { return this.nieuweSleutel(uuid, `toevoegen-${bucket}`, await this.zorgVoorToevoegen(uuid, bucket), ernaast); }
  /** Een sleutel die alles mag, voor even. */
  async evenBeheer(uuid: string) { return { ...(await this.nieuweSleutel(uuid, BEHEER)), klaar: () => this.sleutelsWeg(uuid, BEHEER) }; }

  /**
   * Gebruiker met toegang tot deze instantie (volledig, tenzij `recht` minder zegt) en één verse sleutel; andere rechten van die gebruiker vervallen, en eerdere
   * sleutels ook, tenzij `ernaast`: dan werken ze door tot je ze zelf weghaalt.
   */
  async nieuweSleutel(uuid: string, gebruiker: string, recht = BELEID, ernaast = false): Promise<{ accessKey: string; secretKey: string }> {
    const pad = `/${uuid}/users/${gebruiker}`;
    const { status } = await this.call("GET", pad, undefined, [404]);
    if (status === 404) await this.call("POST", `/${uuid}/users`, { username: gebruiker });
    const { json: beleid } = await this.call("GET", `${pad}/policies`);
    if (!(beleid as { name: string }[]).some((p) => p.name === recht)) await this.call("POST", `${pad}/policies`, { name: recht });
    for (const p of beleid as { name: string }[]) if (p.name !== recht) await this.call("DELETE", `${pad}/policies/${encodeURIComponent(p.name)}`, undefined, [404]);
    if (!ernaast) await this.sleutelsWeg(uuid, gebruiker);
    const { json: k } = await this.call("POST", `${pad}/access-keys`);
    return { accessKey: k.access_key_id, secretKey: k.secret_access_key };
  }

  /** Precies deze sleutel weg, van wie hij ook is. */
  async sleutelWeg(uuid: string, sleutel: string) {
    const { json: wie } = await this.call("GET", `/${uuid}/users?limit=100`);
    for (const { username } of wie as { username: string }[]) {
      const pad = `/${uuid}/users/${encodeURIComponent(username)}/access-keys`, { json, status } = await this.call("GET", pad, undefined, [404]);
      if (status !== 404 && (json as { access_key_id: string }[]).some((k) => k.access_key_id === sleutel)) await this.call("DELETE", `${pad}/${encodeURIComponent(sleutel)}`, undefined, [404]);
    }
  }
  /** Alle sleutels van deze gebruiker weg, behalve `blijft`. */
  async sleutelsWeg(uuid: string, gebruiker: string, blijft?: string) {
    const pad = `/${uuid}/users/${gebruiker}/access-keys`;
    const { json, status } = await this.call("GET", pad, undefined, [404]);
    if (status !== 404) for (const k of json as { access_key_id: string }[]) if (k.access_key_id !== blijft) await this.call("DELETE", `${pad}/${encodeURIComponent(k.access_key_id)}`, undefined, [404]);
  }
}

/** Zegt in gewone taal dat het token dit niet mag. */
const eerlijk = async <T>(fn: () => Promise<T>, zin: string): Promise<T> => { try { return await fn(); } catch (e) { throw / → 40[13] /.test((e as Error).message) ? new Error(zin) : e; } };
const hier = async (o: UpCloudOpslag, endpoint: string) => { const d = await o.bij(endpoint); if (!d) throw new Error("Deze opslag staat niet in dit account bij UpCloud. Vul een token in van het account waar hij wel staat."); return d.uuid; };

/** Een eigen instantie per plek. In een back-up kan je cloud alleen iets toevoegen; in een werkopslag mag hij alles. Het token voor je servers mag dit bij UpCloud ook. */
export const upcloudMaakt: OpslagMaken = {
  velden: [{ key: "token", label: "API-token", secret: true }],
  metServers: true, traag: true,
  plekken: [["europe-2", "Frankfurt", "DE"], ["europe-1", "Helsinki", "FI"], ["europe-3", "Stockholm", "SE"], ["europe-4", "Kopenhagen", "DK"]].map(([id, label, country]) => ({ id, label, country, endpoint: "" })),
  maak: (velden, w) => eerlijk(async () => {
    const opslag = new UpCloudOpslag(velden, w.wachtMs), p = await opslag.zorgVoor(w.naam, undefined, w.plek.id), waar = { endpoint: `https://${p.adres}`, region: p.regio };
    await opslag.zorgVoorBucket(p.uuid, w.bucket);
    if (w.doel === "replica") return { ...waar, ...(await opslag.nieuweSleutel(p.uuid, "eigen-cloud")) };
    const sleutel = await opslag.toevoegSleutel(p.uuid, w.bucket), { klaar, ...beheer } = await opslag.evenBeheer(p.uuid);
    return { ...waar, ...sleutel, beheer, klaar, alleenToevoegen: true };
  }, "UpCloud weigert deze sleutel voor opslag. Vul een token in van je hoofdaccount. Er is niets gekoppeld."),
  weg: (velden, w) => new UpCloudOpslag(velden).dienstWeg(w.naam),
  eigenaar: (velden, _sleutel, endpoint) => eerlijk(async () => { const opslag = new UpCloudOpslag(velden); return opslag.evenBeheer(await hier(opslag, endpoint!)); }, "UpCloud weigert deze sleutel voor opslag. Vul een token in van je hoofdaccount. Er is niets weggehaald."),
  opSlot: (velden, w) => eerlijk(async () => {
    const opslag = new UpCloudOpslag(velden, w.wachtMs), uuid = await hier(opslag, w.endpoint), nieuw = await opslag.toevoegSleutel(uuid, w.bucket, true), { klaar, ...beheer } = await opslag.evenBeheer(uuid);
    return { ...nieuw, beheer, beheerWeg: klaar, klaar: async () => { await opslag.sleutelWeg(uuid, w.accessKey); await opslag.sleutelsWeg(uuid, `toevoegen-${w.bucket}`, nieuw.accessKey); }, terug: () => opslag.sleutelWeg(uuid, nieuw.accessKey) };
  }, "UpCloud weigert deze sleutel voor opslag. Vul een token in van je hoofdaccount. Er is niets veranderd."),
};
