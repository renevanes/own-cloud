import type { AccountCosts, CreateSpec, DnsProvider, OpslagPrijzen, Provider, ProviderAdapter, ServerInfo } from "./types.js";
import { api, getJson, parseMx, unquoteTxt } from "./http.js";
import { L, RIGHTS_HIDDEN, failText, good, look, loginFailed, row, type KeyCheck } from "./check.js";
import { grens } from "../../grens.js";
import { telPosten } from "./rekening.js";
import { slotSleutel } from "./slot.js";
import { scalewayMaakt } from "./scaleway-opslag.js";
import { scwApi } from "./scaleway-api.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesScaleway, leesScalewayDns } from "../onderdelen/bij/scaleway.js";
import { scalewaySchijf } from "../tarieven.js";

// ───────── Scaleway (Frankrijk, Nederland, Polen) ─────────

const ZONES = ["nl-ams-1", "nl-ams-2", "nl-ams-3", "fr-par-1", "fr-par-2", "fr-par-3", "pl-waw-1", "pl-waw-2", "pl-waw-3"];

/** Voor de kenmerken van een server die alleen nog bewaard wordt; zo vindt `list` hem niet. */
const BEWAARD = "bewaard:";

/** Zo heet de kopie van de schijf van een server die is vervangen. */
export const kopieNaam = (nodeId: string) => `eigen-cloud-oude-schijf-${nodeId}`;

export class ScalewayProvider implements Provider {
  readonly name = "scaleway";
  constructor(private cfg: { secretKey: string; projectId: string; imageLabel?: string; disk?: string }) {}
  private h(ct = "application/json") {
    return { "x-auth-token": this.cfg.secretKey, "content-type": ct };
  }
  private base(zone: string) {
    return `${scwApi()}/instance/v1/zones/${zone}`;
  }
  country(region: string) {
    return region.startsWith("nl-") ? "NL" : region.startsWith("pl-") ? "PL" : "FR";
  }
  private async image(zone: string) {
    const label = this.cfg.imageLabel ?? "ubuntu_noble";
    const { json } = await api(`${scwApi()}/marketplace/v2/local-images?image_label=${label}&zone=${zone}&type=instance_sbs`, { headers: this.h() });
    const id = json.local_images?.[0]?.id;
    if (!id) throw new Error(`Scaleway: geen image ${label} in ${zone}`);
    return id as string;
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const zone = s.region;
    const ip = (await api(`${this.base(zone)}/ips`, { method: "POST", headers: this.h(), body: JSON.stringify({ project: this.cfg.projectId, type: "routed_ipv4", tags: [`cluster=${s.cluster}`, `node=${s.nodeId}`] }) })).json.ip;
    try {
      const { json } = await api(`${this.base(zone)}/servers`, {
        method: "POST", headers: this.h(),
        body: JSON.stringify({
          name: `${s.cluster}-${s.nodeId}`, commercial_type: s.size, image: await this.image(zone), project: this.cfg.projectId,
          public_ips: [ip.id], tags: [`cluster=${s.cluster}`, `node=${s.nodeId}`, `kind=${s.kind}`],
          // `disk` in GB; zonder deze keuze bepaalt Scaleway de grootte.
          ...(s.disk || this.cfg.disk ? { volumes: { 0: { size: (s.disk || Number(this.cfg.disk)) * 1e9, volume_type: "sbs_volume" } } } : {}),
        }),
      });
      const id = json.server.id as string;
      if (s.kind === "data") await this.nieuwSlot(zone, id);
      await api(`${this.base(zone)}/servers/${id}/user_data/cloud-init`, { method: "PATCH", headers: this.h("text/plain"), body: s.userData });
      await api(`${this.base(zone)}/servers/${id}/action`, { method: "POST", headers: this.h(), body: JSON.stringify({ action: "poweron" }) });
      return { serverId: `${zone}/${id}/${ip.id}`, ipv4: ip.address, country: this.country(zone) };
    } catch (e) {
      await api(`${this.base(zone)}/ips/${ip.id}`, { method: "DELETE", headers: this.h(), okStatus: [404] }).catch(() => {});
      throw e;
    }
  }
  destroy(serverId: string) { return this.weg(serverId); }
  destroyKeepDisk(serverId: string, naam: string) { return this.weg(serverId, naam); }
  /** De schijven met precies deze naam die nergens aan vastzitten, als "zone/id". */
  async looseDisks(naam: string): Promise<string[]> {
    const uit: string[] = [];
    for (const zone of ZONES) {
      const { json } = await api(`${scwApi()}/block/v1/zones/${zone}/volumes?name=${encodeURIComponent(naam)}&page_size=100`, { headers: this.h() });
      for (const v of (json.volumes ?? []) as { id: string; name: string; status: string }[]) if (v.name === naam && v.status === "available") uit.push(`${zone}/${v.id}`);
    }
    return uit;
  }
  async oudeKopieen(nodeIds: string[]): Promise<string[]> {
    const uit: string[] = [], namen = new Set(nodeIds.map(kopieNaam));
    for (const zone of ZONES) {
      const { json } = await api(`${scwApi()}/block/v1/zones/${zone}/snapshots?page_size=100`, { headers: this.h() });
      for (const k of (json.snapshots ?? []) as { id: string; name: string; status: string }[]) if (namen.has(k.name) && k.status === "available") uit.push(`${zone}/${k.id}/kopie`);
    }
    return uit;
  }
  deleteDisk(schijf: string) { const [zone, id, kopie] = schijf.split("/"); return api(`${scwApi()}/block/v1/zones/${zone}/${kopie ? "snapshots" : "volumes"}/${id}`, { method: "DELETE", headers: this.h(), okStatus: [404] }); }
  private async weg(serverId: string, bewaar?: string) {
    const [zone, id, ipId] = serverId.split("/");
    // 'terminate' laat schijven van Block Storage staan (en die kosten geld): eerst onthouden, straks zelf weghalen.
    const { json } = await api(`${this.base(zone)}/servers/${id}`, { headers: this.h(), okStatus: [404] });
    const schijven = Object.values((json.server?.volumes ?? {}) as Record<string, { id: string; volume_type: string }>).filter((v) => v.volume_type === "sbs_volume").map((v) => v.id);
    if (bewaar && json.server) {
      // Een schijf die in de server zelf zit, gaat altijd mee weg: dan blijft de server liever staan.
      if (Object.keys(json.server.volumes ?? {}).length !== schijven.length) throw new Error("De oude schijf kan niet los bewaard worden; de oude server blijft staan");
      for (const id of schijven) await api(`${scwApi()}/block/v1/zones/${zone}/volumes/${id}`, { method: "PATCH", headers: this.h(), body: JSON.stringify({ name: bewaar }) });
    }
    // Een server die uit staat, kan alleen worden gewist.
    if (json.server?.state === "stopped") await api(`${this.base(zone)}/servers/${id}`, { method: "DELETE", headers: this.h(), okStatus: [404] });
    else await api(`${this.base(zone)}/servers/${id}/action`, { method: "POST", headers: this.h(), body: JSON.stringify({ action: "terminate" }), okStatus: [404] });
    if (ipId) {
      // IP komt pas vrij als de server weg is.
      for (let i = 0; i < 30; i++) {
        const r = await api(`${this.base(zone)}/ips/${ipId}`, { method: "DELETE", headers: this.h(), okStatus: [404, 409, 412] });
        if (r.status < 300 || r.status === 404) break;
        await new Promise((res) => setTimeout(res, 5000));
      }
    }
    for (const schijf of bewaar ? [] : schijven) {
      // Zolang de server nog bezig is met weggaan, zit de schijf vast. Mag de sleutel dit niet (403), dan blijft hij staan.
      for (let i = 0; i < 30; i++) {
        const r = await api(`${scwApi()}/block/v1/zones/${zone}/volumes/${schijf}`, { method: "DELETE", headers: this.h(), okStatus: [403, 404, 409, 412] });
        if (r.status < 300 || r.status === 403 || r.status === 404) break;
        await new Promise((res) => setTimeout(res, 5000));
      }
    }
  }
  /** Uit en weer aan, met dezelfde schijf en hetzelfde IP-adres. */
  async restart(serverId: string) {
    const [zone, id] = serverId.split("/");
    await api(`${this.base(zone)}/servers/${id}/action`, { method: "POST", headers: this.h(), body: JSON.stringify({ action: "reboot" }) });
  }
  /** Uitzetten of aanzetten, en wachten tot het zover is. */
  async power(serverId: string, on: boolean) {
    const [zone, id] = serverId.split("/"), want = on ? "running" : "stopped";
    for (let i = 0; i < 100; i++) {
      const state = (await api(`${this.base(zone)}/servers/${id}`, { headers: this.h() })).json.server?.state;
      if (state === want) return;
      if (state === (on ? "stopped" : "running")) await api(`${this.base(zone)}/servers/${id}/action`, { method: "POST", headers: this.h(), body: JSON.stringify({ action: on ? "poweron" : "poweroff" }), okStatus: [400, 409] });
      await new Promise((res) => setTimeout(res, 3000));
    }
    throw new Error(`De server ging niet ${on ? "aan" : "uit"}`);
  }
  /** Een ander formaat, met dezelfde schijf en hetzelfde IP-adres; de server gaat er even voor uit. Lukt het niet, dan gaat hij weer aan zoals hij was. */
  async resize(serverId: string, size: string) {
    const [zone, id] = serverId.split("/");
    await this.power(serverId, false);
    try {
      await api(`${this.base(zone)}/servers/${id}`, { method: "PATCH", headers: this.h(), body: JSON.stringify({ commercial_type: size }) });
    } finally { await this.power(serverId, true); }
  }
  async size(serverId: string) {
    const [zone, id] = serverId.split("/");
    return (await api(`${this.base(zone)}/servers/${id}`, { headers: this.h() })).json.server.commercial_type as string;
  }
  /** De sleutel voor de versleutelde map (schijfslot in cloudinit.ts). Staat er al een, dan blijft die: anders gaat
   *  de schijf niet meer open. Ook nodig vóór een schone schijf op een server van voor januari 2027: die heeft er nog geen. */
  async zorgSlot(serverId: string) {
    const [zone, id] = serverId.split("/"), url = `${this.base(zone)}/servers/${id}/user_data`;
    if (((await api(url, { headers: this.h(), okStatus: [404] })).json?.user_data ?? []).includes("eigen-slot")) return;
    await this.nieuwSlot(zone, id);
  }
  private nieuwSlot(zone: string, id: string) {
    return api(`${this.base(zone)}/servers/${id}/user_data/eigen-slot`, { method: "PATCH", headers: this.h("text/plain"), body: slotSleutel() });
  }
  async setUserData(serverId: string, userData: string) {
    const [zone, id] = serverId.split("/");
    await api(`${this.base(zone)}/servers/${id}/user_data/cloud-init`, { method: "PATCH", headers: this.h("text/plain"), body: userData });
  }
  /**
   * Een schone schijf met behoud van het adres (types.ts). Scaleway kent geen "schijf vervangen", dus komt er een tweede server naast en
   * verhuist het IP-adres. Pas als die klaarstaat gaat de oude uit; daarna is terug alleen het adres terugzetten. De oude server blijft uit
   * bestaan tot `naRebuild`, met andere kenmerken: zo ziet de cloud hem niet als vergeten server die weg kan.
   */
  async rebuild(serverId: string, nodeId: string, userData: string): Promise<string> {
    const [zone, id, ipId] = serverId.split("/"), oud = (await api(`${this.base(zone)}/servers/${id}`, { headers: this.h() })).json.server;
    const schijf = await this.schijf(serverId), { size } = (await api(`${scwApi()}/block/v1/zones/${zone}/volumes/${schijf.split("/")[1]}`, { headers: this.h() })).json;
    if (!ipId || !size) throw new Error("De server of zijn schijf is bij Scaleway niet goed te lezen; er is niets veranderd");
    await this.opruimenNaast(zone, id);
    const nieuw = (await api(`${this.base(zone)}/servers`, { method: "POST", headers: this.h(), body: JSON.stringify({
      name: `${oud.name.split("-n-")[0]}-${nodeId}`, commercial_type: oud.commercial_type, image: await this.image(zone), project: this.cfg.projectId, public_ips: [], dynamic_ip_required: false,
      tags: [...(oud.tags as string[]).map((t) => t.replace(BEWAARD, "")).filter((t) => !/^(node|naast)=/.test(t)), `node=${nodeId}`, `naast=${id}`], volumes: { 0: { size, volume_type: "sbs_volume" } },
    }) })).json.server.id as string;
    try {
      await this.zorgSlot(`${zone}/${nieuw}`);
      await this.setUserData(`${zone}/${nieuw}`, userData);
      await this.power(serverId, false);
      await this.kenmerken(zone, id, (t) => `${BEWAARD}${t}`);
      await this.adresNaar(zone, ipId, nieuw);
      await this.power(`${zone}/${nieuw}`, true);
    } catch (e) {
      await this.restoreDisk(serverId).catch((t) => { throw new Error(`${(e as Error).message}. Ook de oude server terugzetten lukte niet: ${(t as Error).message}`); });
      throw e;
    }
    return schijf;
  }
  /** De server van vóór `rebuild` krijgt zijn adres terug en gaat weer aan; de nieuwe gaat weg. */
  async restoreDisk(serverId: string) {
    const [zone, id, ipId] = serverId.split("/"), nu = await this.opIp(zone, ipId);
    if (nu !== id) {
      if (nu) await this.power(`${zone}/${nu}`, false);
      await this.adresNaar(zone, ipId, id);
    }
    await this.kenmerken(zone, id, (t) => t.replace(BEWAARD, ""));
    await this.power(serverId, true);
    await this.opruimenNaast(zone, id);
  }
  /** De oude server weg; zijn schijf blijft los staan onder deze naam. Nog eens mag. */
  naRebuild(serverId: string, naam: string) { const [zone, id] = serverId.split("/"); return this.weg(`${zone}/${id}/`, naam); }
  /** De server die dit adres nu heeft; na `rebuild` is dat een andere. */
  async opAdres(serverId: string) { const [zone, , ipId] = serverId.split("/"), nu = await this.opIp(zone, ipId); return nu ? `${zone}/${nu}/${ipId}` : null; }
  /** De opstartschijf van de server die dit adres nu heeft. */
  async schijf(serverId: string) {
    const [zone] = serverId.split("/"), nu = await this.opAdres(serverId);
    const v = nu && (await api(`${this.base(zone)}/servers/${nu.split("/")[1]}`, { headers: this.h() })).json.server?.volumes?.["0"];
    if (!v?.id || v.volume_type !== "sbs_volume") throw new Error("Deze server heeft geen losse schijf op dit adres");
    return `${zone}/${v.id}`;
  }
  private async opIp(zone: string, ipId: string) { return ((await api(`${this.base(zone)}/ips/${ipId}`, { headers: this.h() })).json.ip?.server?.id ?? null) as string | null; }
  private async adresNaar(zone: string, ipId: string, server: string) {
    for (const s of [null, server]) await api(`${this.base(zone)}/ips/${ipId}`, { method: "PATCH", headers: this.h(), body: JSON.stringify({ server: s }) });
    if (await this.opIp(zone, ipId) !== server) throw new Error("Het adres verhuisde niet mee");
  }
  private async kenmerken(zone: string, id: string, om: (t: string) => string) {
    const { tags } = (await api(`${this.base(zone)}/servers/${id}`, { headers: this.h() })).json.server as { tags: string[] };
    await api(`${this.base(zone)}/servers/${id}`, { method: "PATCH", headers: this.h(), body: JSON.stringify({ tags: tags.map((t) => om(t.replace(BEWAARD, ""))) }) });
  }
  /** Wat een eerdere poging naast deze server liet staan. Heeft zo'n server een adres, dan blijft hij: dan doet hij mee. */
  private async opruimenNaast(zone: string, id: string) {
    const { json } = await api(`${this.base(zone)}/servers?tags=${encodeURIComponent(`naast=${id}`)}&per_page=100`, { headers: this.h() });
    for (const s of (json.servers ?? []) as { id: string; public_ips?: unknown[] }[]) if (s.id !== id && !s.public_ips?.length) await this.weg(`${zone}/${s.id}/`);
  }
  /** Hoe Scaleway de server zelf ziet: aan of uit, welke schijven, en of er nog een opdracht klaarstaat. */
  async kijk(serverId: string) {
    const [zone, id] = serverId.split("/"), s = (await api(`${this.base(zone)}/servers/${id}`, { headers: this.h() })).json.server ?? {};
    const u = (await api(`${this.base(zone)}/servers/${id}/user_data`, { headers: this.h(), okStatus: [403, 404] })).json;
    const schijven = await Promise.all(Object.values((s.volumes ?? {}) as Record<string, { id: string; size?: number }>).map(async (v) => {
      const b = (await api(`${scwApi()}/block/v1/zones/${zone}/volumes/${v.id}`, { headers: this.h(), okStatus: [403, 404] })).json;
      return Math.round((b?.size ?? v.size ?? 0) / 1e9);
    }));
    return { state: String(s.state ?? "?"), detail: String(s.state_detail ?? ""), boot: String(s.boot_type ?? ""), size: String(s.commercial_type ?? ""), schijven, opdrachten: ((u?.user_data ?? []) as string[]).filter((x) => x !== "eigen-slot") };
  }
  /** Een kopie van elke schijf van deze server, bij Scaleway zelf. Die blijft staan als de server en de schijf weg zijn. Geeft het aantal. */
  async bewaarSchijven(serverId: string, naam: string, wachtMs = 5000) {
    const [zone, id] = serverId.split("/"), blok = `${scwApi()}/block/v1/zones/${zone}/snapshots`;
    const volumes = Object.values(((await api(`${this.base(zone)}/servers/${id}`, { headers: this.h() })).json.server?.volumes ?? {}) as Record<string, { id: string; volume_type: string }>);
    if (volumes.some((v) => v.volume_type !== "sbs_volume")) throw new Error("Van deze schijf kan geen kopie worden gemaakt; er is niets veranderd");
    for (const v of volumes) {
      const k = (await api(blok, { method: "POST", headers: this.h(), body: JSON.stringify({ volume_id: v.id, name: naam, project_id: this.cfg.projectId, tags: ["eigen-cloud-oude-schijf"] }) })).json.id as string;
      for (let i = 0; ; i++) {
        const { status } = (await api(`${blok}/${k}`, { headers: this.h() })).json;
        if (status === "available") break;
        if (status === "error" || i >= 360) throw new Error("De kopie van de oude schijf lukte niet; de oude server blijft staan");
        await new Promise((res) => setTimeout(res, wachtMs));
      }
    }
    return volumes.length;
  }
  async clearUserData(serverId: string) {
    const [zone, id] = serverId.split("/");
    await api(`${this.base(zone)}/servers/${id}/user_data/cloud-init`, { method: "DELETE", headers: this.h(), okStatus: [404] });
  }
  async list(cluster: string) {
    const out: { serverId: string; nodeId: string }[] = [];
    for (const zone of ZONES) {
      const { json } = await api(`${this.base(zone)}/servers?tags=${encodeURIComponent(`cluster=${cluster}`)}&per_page=100`, { headers: this.h() }).catch(() => ({ json: {} as Record<string, never> }));
      for (const s of (json as { servers?: { id: string; tags: string[]; public_ips?: { id: string }[] }[] }).servers ?? []) {
        const node = s.tags.find((t) => t.startsWith("node="))?.slice(5) ?? "";
        out.push({ serverId: `${zone}/${s.id}/${s.public_ips?.[0]?.id ?? ""}`, nodeId: node });
      }
    }
    return out;
  }
}

/**
 * Scaleway Domains and DNS (domain/v2beta1). Records per naam+type vervangen met één PATCH ("set").
 * ⚠️ Niet tegen een live account getest: notatie van MX (data + priority) en TXT (zonder aanhalingstekens) volgt de
 *    API-documentatie, zie PROVIDERS.md.
 */
export class ScalewayDns implements DnsProvider {
  constructor(readonly name: string, private cfg: { secretKey: string; zone: string }) {}
  async setRecords(sub: string, type: string, values: string[], ttl: number) {
    const id_fields = { name: sub, type };
    const records = values.map((v) => type === "MX"
      ? { name: sub, type, ttl, data: `${parseMx(v).host}.`, priority: parseMx(v).priority }
      : { name: sub, type, ttl, data: type === "TXT" ? unquoteTxt(v) : v });
    const change = values.length ? { set: { id_fields, records } } : { delete: { id_fields } };
    await api(`${scwApi()}/domain/v2beta1/dns-zones/${encodeURIComponent(this.cfg.zone)}/records`, {
      method: "PATCH", headers: { "x-auth-token": this.cfg.secretKey, "content-type": "application/json" },
      body: JSON.stringify({ changes: [change], return_all_records: false }),
      okStatus: values.length ? [] : [404],
    });
  }
}

// ───────── Sleutels controleren (alleen lezen) ─────────

const SCW_KEY = "Scaleway herkent deze geheime sleutel niet. Maak een nieuwe: Console → IAM → API-sleutels.";

/**
 * Rechten van de sleutel via IAM (alleen met de toegangssleutel, SCW…, erbij; die staat niet bij Servers maar wel
 * bij opslag van Scaleway): API-sleutel → gebruiker (eigenaar = alles) of applicatie → groepen → beleid → regels met
 * hun permission sets. Mag de sleutel IAM niet lezen, dan is het onbekend.
 */
async function scwRights(f: Record<string, string>, sets: string[], need: string, label: string, project: string): Promise<KeyCheck> {
  if (!f.accessKey) return row("rights", label, null, RIGHTS_HIDDEN);
  const h = { "x-auth-token": f.secretKey };
  const iam = `${scwApi()}/iam/v1alpha1`;
  const k = await look(`${iam}/api-keys/${encodeURIComponent(f.accessKey)}`, h);
  if (!good(k.status) || (k.json?.secret_key && k.json.secret_key !== f.secretKey)) return row("rights", label, null, RIGHTS_HIDDEN);
  const [param, id] = k.json?.user_id ? ["user_ids", k.json.user_id as string] : ["application_ids", (k.json?.application_id ?? "") as string];
  const who = await look(`${iam}/${param === "user_ids" ? "users" : "applications"}/${encodeURIComponent(id)}`, h);
  if (!good(who.status)) return row("rights", label, null, RIGHTS_HIDDEN);
  if (who.json?.type === "owner") return row("rights", label, true, "De sleutel hoort bij de eigenaar van het account en mag alles");
  const org = encodeURIComponent(who.json?.organization_id ?? "");
  const g = await look(`${iam}/groups?organization_id=${org}&${param}=${encodeURIComponent(id)}&page_size=100`, h);
  if (!good(g.status)) return row("rights", label, null, RIGHTS_HIDDEN);
  const owners = [`${param}=${encodeURIComponent(id)}`, ...((g.json?.groups ?? []) as { id: string }[]).map((x) => `group_ids=${encodeURIComponent(x.id)}`)];
  const policies: string[] = [];
  for (const o of owners) {
    const p = await look(`${iam}/policies?organization_id=${org}&${o}&page_size=100`, h);
    if (!good(p.status)) return row("rights", label, null, RIGHTS_HIDDEN);
    for (const x of (p.json?.policies ?? []) as { id: string }[]) if (!policies.includes(x.id)) policies.push(x.id);
  }
  for (const pid of policies) {
    const r = await look(`${iam}/rules?policy_id=${encodeURIComponent(pid)}&page_size=100`, h);
    if (!good(r.status)) return row("rights", label, null, RIGHTS_HIDDEN);
    for (const rule of (r.json?.rules ?? []) as { permission_set_names?: string[]; project_ids?: string[]; organization_id?: string; account_root_user_id?: string }[]) {
      const hit = (rule.permission_set_names ?? []).find((n) => sets.includes(n));
      if (hit && (rule.organization_id || rule.account_root_user_id || !project || (rule.project_ids ?? []).includes(project))) return row("rights", label, true, `Recht ${hit} gevonden`);
    }
  }
  return row("rights", label, false, `De sleutel mist het recht ${need}. Voeg het toe: Console → IAM → Beleid → je beleid → regel met ${need}${project ? " voor dit project" : ""}.`);
}

/** Servers bekijken (instance-API, Amsterdam 1), formaten en prijzen, en de rechten via IAM. */
async function scalewayCheck(f: Record<string, string>): Promise<KeyCheck[]> {
  const h = { "x-auth-token": f.secretKey };
  const base = `${scwApi()}/instance/v1/zones/nl-ams-1`;
  const s = await look(`${base}/servers?per_page=1${f.projectId ? `&project=${encodeURIComponent(f.projectId)}` : ""}`, h);
  const rest: [string, string][] = [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]];
  if (s.status === 401) return loginFailed(SCW_KEY, rest);
  if (!good(s.status) && s.status !== 403) return loginFailed(failText(s), rest);
  const out = [row("login", L.login, true)];
  out.push(good(s.status) ? row("servers", L.servers, true) : row("servers", L.servers, false, "De sleutel mag geen servers bekijken. Geef hem het recht InstancesFullAccess: Console → IAM → Beleid."));
  const t = await look(`${base}/products/servers?per_page=100`, h);
  out.push(good(t.status) ? row("sizes", L.sizes, true, `${Object.keys(t.json?.servers ?? {}).length} formaten`) : row("sizes", L.sizes, false, failText(t)));
  out.push(await scwRights(f, ["AllProductsFullAccess", "InstancesFullAccess"], "InstancesFullAccess", L.rights, f.projectId ?? ""));
  return out;
}

const perMaand = (uur: number | undefined) => (uur ? Math.round(uur * 730 * 100) / 100 : null);
/**
 * Uurprijzen per formaat uit de openbare prijslijst. De lijst met formaten geeft (gezien op 24-12-2026) overal 0 als prijs; 0 is
 * dus onbekend en nooit gratis. Lukt de prijslijst niet, dan blijft de prijs onbekend.
 */
async function uurprijzen(base: string, zone: string): Promise<Map<string, number>> {
  const uit = new Map<string, number>();
  try {
    for (let p = 1, n = 100; n === 100; p++) {
      const { products = [] } = await getJson(`${base}/product-catalog/v2alpha1/public-catalog/products?product_types=instance&zone=${zone}&page_size=100&page=${p}`, {});
      n = products.length;
      for (const x of products) {
        const g = x.price?.retail_price, uur = (Number(g?.units) || 0) + (Number(g?.nanos) || 0) / 1e9;
        if (x.properties?.instance?.offer_id && uur > 0 && g.currency_code === "EUR" && x.unit_of_measure?.unit === "hour" && Number(x.unit_of_measure.size) === 1) uit.set(x.properties.instance.offer_id, uur);
      }
    }
  } catch { /* prijs onbekend */ }
  return uit;
}

/**
 * Wat elke soort opslag nu kost, uit dezelfde openbare prijslijst (scaleway.com/en/developers/api/product-catalog/public-catalog-api),
 * omgerekend naar GB per maand. Verkeer naar internet en ophalen uit het archief zijn per GB, zonder tijd erbij.
 */
const OPSLAG_SOORT: Record<string, keyof OpslagPrijzen> = { standard: "gewoon", onezone_ia: "zuinig", glacier: "archief" };
async function opslagprijzen(region: string): Promise<OpslagPrijzen> {
  const uit: OpslagPrijzen = {};
  for (let p = 1, n = 100; n === 100; p++) {
    const { products = [] } = await getJson(`${scwApi()}/product-catalog/v2alpha1/public-catalog/products?product_types=object_storage&region=${region}&page_size=100&page=${p}`, {});
    n = products.length;
    for (const x of products) {
      const g = x.price?.retail_price, prijs = (Number(g?.units) || 0) + (Number(g?.nanos) || 0) / 1e9, o = x.properties?.object_storage, laag = OPSLAG_SOORT[o?.class?.storage_class];
      const keer = { gigabyte_hour: 730, gigabyte_day: 365 / 12, gigabyte_month: 1 }[x.unit_of_measure?.unit as string], per = Number(x.unit_of_measure?.size) || 1;
      if (!(prijs > 0) || g.currency_code !== "EUR") continue;
      if (laag && keer) uit[laag] = Math.max(uit[laag] ?? 0, (prijs * keer) / per);
      const los = o?.internet_traffic?.traffic_type === "egress" ? "verkeer" : o?.restore ? "ophalen" : null;
      if (los && x.unit_of_measure?.unit === "gigabyte") uit[los] = Math.max(uit[los] ?? 0, prijs / per);
    }
  }
  return uit;
}

/**
 * Verbruik in een maand (scaleway.com/en/developers/api/billing, "consumptions"), zonder btw en vóór kortingen. Vraagt het recht
 * BillingReadOnly, dat voor de hele organisatie geldt; 'verbruik-lezen' in Mijn cloud zet het erbij.
 */
export const SCW_GEEN_REKENING = "De sleutel van je cloud mag je verbruik bij Scaleway niet lezen. Maak daar bij IAM een policy voor deze sleutel, met BillingReadOnly voor je hele organisatie.";
async function scalewayAccount(f: Record<string, string>, month: string): Promise<AccountCosts> {
  if (f.api) return { spent: null, balance: null };
  const regels: { wat: string; bedrag: number }[] = [], per = new Map<string, { id: string; naam: string; bedrag: number }>();
  for (let p = 1, klaar = false; !klaar && p <= 50; p++) {
    const r = await look(`${scwApi()}/billing/v2beta1/consumptions?project_id=${encodeURIComponent(f.projectId ?? "")}&billing_period=${month}&page=${p}&page_size=100`, { "x-auth-token": f.secretKey });
    if (r.status === 403) return { spent: null, balance: null, uitleg: SCW_GEEN_REKENING, magNiet: true };
    if (!good(r.status)) throw new Error(failText(r));
    const l = (r.json?.consumptions ?? []) as { value?: { currency_code?: string; units?: number; nanos?: number }; product_name?: string; category_name?: string; resource_name?: string; consumer_id?: string }[];
    for (const x of l) if (x.value?.currency_code === "EUR") {
      const bedrag = (Number(x.value.units) || 0) + (Number(x.value.nanos) || 0) / 1e9;
      regels.push({ wat: `${x.product_name ?? ""} ${x.category_name ?? ""}`, bedrag });
      const id = x.consumer_id || x.resource_name;
      if (id) { const oud = per.get(id); per.set(id, { id, naam: x.resource_name || x.product_name || id, bedrag: (oud?.bedrag ?? 0) + bedrag }); }
    }
    klaar = l.length < 100;
  }
  const delen = [...per.values()].map((d) => ({ ...d, bedrag: Math.round(d.bedrag * 100) / 100 })).filter((d) => d.bedrag > 0).sort((a, b) => b.bedrag - a.bedrag);
  return { ...telPosten(regels), ...(delen.length ? { delen } : {}), balance: null };
}

/** DNS-zone bekijken (Domains and DNS) en de rechten via IAM. */
async function scalewayDnsCheck(f: Record<string, string>, zone: string): Promise<KeyCheck[]> {
  const r = await look(`${scwApi()}/domain/v2beta1/dns-zones?${zone ? `dns_zone=${encodeURIComponent(zone)}` : "page_size=1"}`, { "x-auth-token": f.secretKey });
  const label = zone ? L.zone : L.zones;
  const rest: [string, string][] = [["zone", label], ["rights", L.dnsRights]];
  if (r.status === 401) return loginFailed(SCW_KEY, rest);
  if (!good(r.status) && r.status !== 403) return loginFailed(failText(r), rest);
  const out = [row("login", L.login, true)];
  if (r.status === 403) out.push(row("zone", label, false, "De sleutel mag DNS niet bekijken. Geef hem het recht DomainsDNSFullAccess: Console → IAM → Beleid."));
  else if (!zone) out.push(row("zone", label, true));
  else if (((r.json?.dns_zones ?? []) as { domain: string; subdomain: string }[]).some((x) => (x.subdomain ? `${x.subdomain}.${x.domain}` : x.domain) === zone)) out.push(row("zone", label, true, `${zone} gevonden`));
  else out.push(row("zone", label, false, `Zet ${zone} eerst bij Scaleway: Console → Domains and DNS → domein toevoegen`));
  out.push(await scwRights(f, ["AllProductsFullAccess", "DomainsDNSFullAccess"], "DomainsDNSFullAccess", L.dnsRights, ""));
  return out;
}

export const scaleway: ProviderAdapter = {
  id: "scaleway",
  name: "Scaleway",
  owner: "Scaleway SAS (Frankrijk)",
  home: "FR",
  signupUrl: "https://console.scaleway.com",
  keyHelp: "Console → IAM → API-sleutels → sleutel maken. Kopieer de geheime sleutel; het project-ID staat bij Project → Instellingen.",
  fields: [{ key: "secretKey", label: "Geheime API-sleutel", secret: true }, { key: "projectId", label: "Project-ID" }],
  servers: {
    regions: [
      { id: "nl-ams-1", label: "Amsterdam 1", country: "NL", city: "Amsterdam" },
      { id: "nl-ams-2", label: "Amsterdam 2", country: "NL", city: "Amsterdam" },
      { id: "nl-ams-3", label: "Amsterdam 3", country: "NL", city: "Amsterdam" },
      { id: "fr-par-1", label: "Parijs 1", country: "FR", city: "Parijs" },
      { id: "pl-waw-1", label: "Warschau 1", country: "PL", city: "Warschau" },
    ],
    create: (f) => new ScalewayProvider(f as never),
    opruimen: { plek: WEG.scaleway, weg: (f, plek) => api(`${scwApi()}${plek}`, { method: "DELETE", headers: { "x-auth-token": f.secretKey } }) },
    onderdelen: (f, lees) => leesScaleway((pad) => getJson(`${scwApi()}${pad}`, { "x-auth-token": f.secretKey }), lees, ZONES),
    async fetchSizes(cfg, region) {
      // `api`: een ander basisadres (de Eigen Cloud Dienst gebruikt zijn eigen SCW_API_URL).
      const base = (cfg.api || scwApi()).replace(/\/+$/, ""), h = { "x-auth-token": cfg.secretKey };
      const url = `${base}/instance/v1/zones/${region}/products/servers?per_page=100`;
      const alle = { ...((await getJson(url, h)).servers as Record<string, any>) };
      for (let p = 2, n = Object.keys(alle).length; n === 100; p++) {
        const meer = (await getJson(`${url}&page=${p}`, h)).servers as Record<string, any>;
        n = Object.keys(meer).length;
        Object.assign(alle, meer);
      }
      const lijst = Object.entries(alle).filter(([name, s]) => /^(DEV1|PLAY2|PRO2|GP1|STARDUST|POP2)/i.test(name) && s.arch === "x86_64");
      const prijs = lijst.some(([, s]) => !s.monthly_price && !s.hourly_price) ? await uurprijzen(base, region) : new Map<string, number>();
      return lijst.map(([name, s]) => ({ size: name, label: `${s.ncpus} vCPU, ${Math.round(s.ram / 1024 ** 3)} GB`, ramGb: Math.round(s.ram / 1024 ** 3), cpus: s.ncpus, monthly: s.monthly_price || perMaand(s.hourly_price || prijs.get(name)) }))
        .sort((a, b) => (a.monthly ?? 999) - (b.monthly ?? 999));
    },
    schijf: { kies: true, get prijsGb() { return scalewaySchijf(); } },
    check: scalewayCheck,
    account: scalewayAccount,
  },
  storage: {
    name: "Scaleway Object Storage",
    regions: [
      { id: "nl-ams", label: "Amsterdam", country: "NL", endpoint: "https://s3.nl-ams.scw.cloud" },
      { id: "fr-par", label: "Parijs", country: "FR", endpoint: "https://s3.fr-par.scw.cloud" },
      { id: "pl-waw", label: "Warschau", country: "PL", endpoint: "https://s3.pl-waw.scw.cloud" },
    ],
    keyHelp: "Console → IAM → API-sleutels. Toegangssleutel en geheime sleutel.",
    maken: scalewayMaakt,
    // Standard Multi-AZ (de standaardklasse): € 0,000022 per GB per uur ≈ € 0,01606 per GB per maand, excl. btw.
    // Nagekeken op 12-10-2026 (prijslijst toont Parijs; Amsterdam en Warschau gaan we uit van hetzelfde).
    pricePerGbMonth: 0.01606,
    fetchPrijzen: opslagprijzen,
    priceInfo: { vat: "excl", checked: "2026-10-12", source: "https://www.scaleway.com/en/pricing/storage/", note: "Standard Multi-AZ, prijs voor Parijs" },
  },
  dns: {
    name: "Scaleway DNS",
    fields: [{ key: "secretKey", label: "Geheime API-sleutel", secret: true }],
    keyHelp: "Console → IAM → API-sleutels; de sleutel heeft het recht DomainsDNSFullAccess nodig. Zet je domein eerst in Domains and DNS (bij Scaleway geregistreerd, of als extern domein toegevoegd).",
    async connect(fields, zone) {
      const r = await fetch(`${scwApi()}/domain/v2beta1/dns-zones?dns_zone=${encodeURIComponent(zone)}`, { signal: grens(), headers: { "x-auth-token": fields.secretKey } });
      if (r.status === 401 || r.status === 403) throw new Error("Scaleway accepteert deze sleutel niet voor DNS (recht DomainsDNSFullAccess nodig)");
      if (!r.ok) throw new Error(`Scaleway DNS: ${r.status} ${(await r.text()).slice(0, 160)}`);
      const j = (await r.json()) as { dns_zones?: { domain: string; subdomain: string; ns?: string[]; ns_default?: string[]; project_id?: string }[] };
      const z = (j.dns_zones ?? []).find((x) => (x.subdomain ? `${x.subdomain}.${x.domain}` : x.domain) === zone);
      if (!z) throw new Error(`Zet ${zone} eerst bij Scaleway: Console → Domains and DNS → domein toevoegen`);
      // Caddy (DNS-01) wil ook het organisatie-ID; zoek het op via het project van de zone. De console bewaart alle
      // velden ná connect (geen apart invulveld nodig, de sleutel blijft gedeeld met servers). Lukt het niet: HTTP-01.
      if (!fields.organizationId && z.project_id) {
        const p = await fetch(`${scwApi()}/account/v3/projects/${encodeURIComponent(z.project_id)}`, { signal: grens(), headers: { "x-auth-token": fields.secretKey } }).catch(() => null);
        const org = p?.ok ? ((await p.json().catch(() => ({}))) as { organization_id?: string }).organization_id : undefined;
        if (org) fields.organizationId = org;
      }
      return { nameservers: z.ns?.length ? z.ns : z.ns_default?.length ? z.ns_default : ["ns0.dom.scw.cloud", "ns1.dom.scw.cloud"] };
    },
    create: (name, f, zone) => new ScalewayDns(name, { secretKey: f.secretKey, zone }),
    onderdelen: (f, lees) => leesScalewayDns((pad) => getJson(`${scwApi()}${pad}`, { "x-auth-token": f.secretKey }), lees),
    check: scalewayDnsCheck,
    // github.com/caddy-dns/scaleway; die wil secret_key én organization_id. Zonder organisatie-ID: HTTP-01.
    caddy: (f) => f.secretKey && f.organizationId
      ? `dns scaleway {\n\t\t\tsecret_key ${f.secretKey}\n\t\t\torganization_id ${f.organizationId}\n\t\t}`
      : "",
  },
  quick: { title: "Eén sleutel bij Scaleway", signupUrl: "https://account.scaleway.com/register", keysUrl: "https://console.scaleway.com/iam/api-keys" },
};
