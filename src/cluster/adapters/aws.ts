import crypto from "node:crypto";
import zlib from "node:zlib";
import type { CreateSpec, Provider, ProviderAdapter, ServerInfo, SizeOption } from "./types.js";
import { OPEN_PORTS, send, sleep } from "./http.js";
import { L, RIGHTS_HIDDEN, failText, good, look, loginFailed, row, type KeyCheck } from "./check.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesAws } from "../onderdelen/bij/groot.js";

/**
 * Amazon Web Services: servers via de EC2 Query API (versie 2016-11-15, antwoorden in XML) en opslag via S3.
 * Alleen regio's in de EU die in elk account aanstaan. Lezen gaat met GET, wijzigen met POST; elk verzoek is ondertekend met
 * Signature Version 4 (docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html).
 */
export const AWS_REGIONS = ["eu-central-1", "eu-west-1", "eu-west-3", "eu-north-1"];
const COUNTRY: Record<string, string> = { "eu-central-1": "DE", "eu-west-1": "IE", "eu-west-3": "FR", "eu-north-1": "SE" };

export const awsBase = (region: string) => (process.env.EIGEN_AWS_API ?? "https://ec2.{region}.amazonaws.com").replace("{region}", region).replace(/\/+$/, "");
/** Wachttijd tussen het opvragen van een startende server (tests zetten hem op 0). */
export const awsTiming = { pollMs: 2000, polls: 90 };

const GROUP = "eigen-cloud";
/** Canonical, de maker van Ubuntu (documentation.ubuntu.com/aws). */
const CANONICAL = "099720109477";
const IMAGE = "ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*";
/** Formaten die de console aanbiedt: t3 (gedeelde processor, voordelig) en m7i. */
const TYPES = ["t3.*", "m7i.large", "m7i.xlarge", "m7i.2xlarge"];

// ───────── Ondertekenen en XML ─────────

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const sha = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const hmac = (k: Buffer | string, d: string) => crypto.createHmac("sha256", k).update(d, "utf8").digest();

/** Parameters als query of formulier, op naam gesorteerd (zoals de handtekening ze wil). */
export const awsQuery = (p: Record<string, string>) => Object.keys(p).sort().map((k) => `${enc(k)}=${enc(p[k])}`).join("&");

/** Headers met een Signature V4. `date` als JJJJMMDDTuummssZ. De header `host` telt mee maar wordt door fetch zelf gezet. */
export function awsSign(method: string, url: string, body: string, k: { accessKey: string; secretKey: string }, region: string, service: string, date: string): Record<string, string> {
  const u = new URL(url);
  const signed: Record<string, string> = { host: u.host, "x-amz-date": date, ...(body ? { "content-type": "application/x-www-form-urlencoded; charset=utf-8" } : {}) };
  const names = Object.keys(signed).sort();
  const canon = [method, u.pathname, u.search.slice(1), names.map((n) => `${n}:${signed[n]}\n`).join(""), names.join(";"), sha(body)].join("\n");
  const scope = `${date.slice(0, 8)}/${region}/${service}/aws4_request`;
  const key = hmac(hmac(hmac(hmac("AWS4" + k.secretKey, date.slice(0, 8)), region), service), "aws4_request");
  const signature = crypto.createHmac("sha256", key).update(["AWS4-HMAC-SHA256", date, scope, sha(canon)].join("\n")).digest("hex");
  delete signed.host;
  return { ...signed, authorization: `AWS4-HMAC-SHA256 Credential=${k.accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}
const now = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/**
 * XML van EC2 naar gewone gegevens: een element met kinderen wordt een object, een lijst van <item> een array en de rest tekst.
 * Geeft de inhoud van het buitenste element. Een lege lijst (<tagSet/>) wordt "": lees lijsten dus met `items`.
 */
export function parseXml(xml: string): any {
  type Frame = { obj: Record<string, any>; items: any[]; text: string };
  const frame = (): Frame => ({ obj: {}, items: [], text: "" });
  const value = (f: Frame) => f.items.length ? f.items : Object.keys(f.obj).length ? f.obj : unescape(f.text.trim());
  const unescape = (s: string) => s.replace(/&(lt|gt|quot|apos|#x?[0-9a-fA-F]+|amp);/g, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" : e === "amp" ? "&" : String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
  const stack: Frame[] = [frame()];
  let root: any = null;
  // Bewust geen grote regex: zo blijft het lezen ook bij een raar antwoord snel.
  for (let i = 0; i < xml.length;) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    stack[stack.length - 1].text += xml.slice(i, lt);
    const stop = xml.startsWith("<?", lt) ? "?>" : xml.startsWith("<!--", lt) ? "-->" : ">", end = xml.indexOf(stop, lt);
    if (end < 0) break;
    i = end + stop.length;
    if (stop !== ">") continue;
    const close = xml[lt + 1] === "/", inner = xml.slice(lt + (close ? 2 : 1), end), name = inner.split(/[\s/]/, 1)[0];
    if (!close) stack.push(frame());
    if (close || inner.endsWith("/")) {
      if (stack.length < 2) break;
      const v = value(stack.pop()!), up = stack[stack.length - 1];
      if (name === "item") up.items.push(v); else up.obj[name] = v;
      if (stack.length === 1) root = v;
    }
  }
  return root;
}
const items = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const problem = (x: any): { code: string; message: string } => { const e = x?.Errors?.Error ?? x?.Error; return { code: String(e?.Code ?? ""), message: String(e?.Message ?? "") }; };

type AwsCfg = { accessKey: string; secretKey: string; diskGb?: string };
export class AwsError extends Error { constructor(message: string, readonly status: number, readonly code: string) { super(message); } }

const KEY_HELP = "AWS herkent deze sleutel niet. Controleer toegangssleutel en geheime sleutel (AWS-console → IAM → Gebruikers → je gebruiker → Beveiligingsreferenties).";
const RIGHTS_HELP = "Deze sleutel mag dit niet. Geef de gebruiker in IAM het beleid AmazonEC2FullAccess (of de kortere lijst uit PROVIDERS.md).";

const wrongKey = (status: number, code: string) => status === 401 || ["AuthFailure", "InvalidClientTokenId", "SignatureDoesNotMatch", "UnrecognizedClientException"].includes(code);

function explain(action: string, status: number, text: string) {
  const e = problem(parseXml(text));
  const why = wrongKey(status, e.code) ? KEY_HELP
    : e.code === "UnauthorizedOperation" ? RIGHTS_HELP
    : e.code === "RequestExpired" ? "De klok van dit apparaat loopt niet gelijk; AWS weigert het verzoek."
    : e.message || `fout ${status}`;
  return new AwsError(`AWS (${action}): ${why}${e.code ? ` [${e.code}]` : ""}`, status, e.code);
}

/** Eén EC2-actie. Lezen (Describe…) met GET, de rest met POST. */
async function ec2(cfg: AwsCfg, region: string, action: string, params: Record<string, string> = {}): Promise<any> {
  const q = awsQuery({ Action: action, Version: "2016-11-15", ...params });
  const get = action.startsWith("Describe");
  const url = `${awsBase(region)}/${get ? `?${q}` : ""}`, body = get ? "" : q;
  const r = await send(url, { method: get ? "GET" : "POST", headers: awsSign(get ? "GET" : "POST", url, body, cfg, region, "ec2", now()), body: body || undefined });
  if (!r.ok) throw explain(action, r.status, r.text);
  return parseXml(r.text);
}

/** Alle bladzijden van een lijst. */
async function all(cfg: AwsCfg, region: string, action: string, params: Record<string, string>, list: string): Promise<any[]> {
  const out: any[] = [];
  for (let token = ""; ;) {
    const x = await ec2(cfg, region, action, token ? { ...params, NextToken: token } : params);
    out.push(...items(x?.[list]));
    token = typeof x?.nextToken === "string" ? x.nextToken : "";
    if (!token) return out;
  }
}
const filter = (n: number, name: string, ...values: string[]) => Object.fromEntries([[`Filter.${n}.Name`, name], ...values.map((v, i) => [`Filter.${n}.Value.${i + 1}`, v])]);
const tag = (i: Record<string, any>, key: string) => items(i.tagSet).find((t) => t.key === key)?.value as string | undefined;

/** EC2 neemt hooguit 16 KB aan (vóór base64). Is het script groter, dan ingepakt met gzip; cloud-init pakt het zelf uit. */
export function awsUserData(script: string) {
  const raw = Buffer.from(script, "utf8");
  return (raw.length > 16_000 ? zlib.gzipSync(raw) : raw).toString("base64");
}

// ───────── Servers ─────────

export class AwsProvider implements Provider {
  readonly name = "aws";
  private groups = new Map<string, string>();
  constructor(private cfg: AwsCfg) {}
  country(region: string) { return COUNTRY[region] ?? "DE"; }

  /** Het nieuwste Ubuntu 24.04-image van Canonical. */
  private async image(region: string): Promise<string> {
    const list = (await all(this.cfg, region, "DescribeImages", { "Owner.1": CANONICAL, ...filter(1, "name", IMAGE), ...filter(2, "state", "available") }, "imagesSet"))
      .sort((a, b) => String(b.creationDate).localeCompare(String(a.creationDate)));
    if (!list.length) throw new Error(`AWS: geen Ubuntu 24.04 gevonden in ${region}`);
    return list[0].imageId;
  }
  /** Eén security group "eigen-cloud" per regio, met alleen de poorten van Eigen Cloud. */
  private async group(region: string): Promise<string> {
    const hit = this.groups.get(region);
    if (hit) return hit;
    const vpc = items((await ec2(this.cfg, region, "DescribeVpcs", filter(1, "is-default", "true")))?.vpcSet)[0]?.vpcId;
    if (!vpc) throw new Error(`AWS: er is geen standaardnetwerk in ${region}. Maak het aan: AWS-console → VPC → Uw VPC's → Acties → Standaard-VPC maken.`);
    const find = async () => items((await ec2(this.cfg, region, "DescribeSecurityGroups", { ...filter(1, "group-name", GROUP), ...filter(2, "vpc-id", vpc) }))?.securityGroupInfo)[0]?.groupId as string | undefined;
    let id = await find();
    if (!id) {
      try {
        id = (await ec2(this.cfg, region, "CreateSecurityGroup", { GroupName: GROUP, GroupDescription: "Eigen Cloud: mail, web en verkeer tussen de servers", VpcId: vpc })).groupId as string;
      } catch (e) {
        // Een andere server die tegelijk startte, was net eerder.
        if ((e as AwsError).code !== "InvalidGroup.Duplicate" || !(id = await find())) throw e;
      }
    }
    // Altijd vragen: zo komt een groep waarvan de regels eerder niet lukten alsnog goed.
    const rules: Record<string, string> = { GroupId: id };
    [...OPEN_PORTS.map((p) => ["tcp", p, p]), ["icmp", -1, -1]].forEach(([proto, from, to], i) => {
      const k = `IpPermissions.${i + 1}`;
      Object.assign(rules, { [`${k}.IpProtocol`]: String(proto), [`${k}.FromPort`]: String(from), [`${k}.ToPort`]: String(to), [`${k}.IpRanges.1.CidrIp`]: "0.0.0.0/0" });
    });
    try { await ec2(this.cfg, region, "AuthorizeSecurityGroupIngress", rules); } catch (e) { if ((e as AwsError).code !== "InvalidPermission.Duplicate") throw e; }
    this.groups.set(region, id);
    return id;
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const region = s.region;
    const image = await this.image(region), group = await this.group(region);
    const tags = [["Name", `${s.cluster}-${s.nodeId}`], ["cluster", s.cluster], ["node", s.nodeId], ["kind", s.kind]];
    const x = await ec2(this.cfg, region, "RunInstances", {
      ImageId: image, InstanceType: s.size, MinCount: "1", MaxCount: "1", UserData: awsUserData(s.userData),
      "NetworkInterface.1.DeviceIndex": "0", "NetworkInterface.1.AssociatePublicIpAddress": "true", "NetworkInterface.1.DeleteOnTermination": "true", "NetworkInterface.1.SecurityGroupId.1": group,
      "BlockDeviceMapping.1.DeviceName": "/dev/sda1", "BlockDeviceMapping.1.Ebs.VolumeSize": String(Number(this.cfg.diskGb) || 25), "BlockDeviceMapping.1.Ebs.VolumeType": "gp3",
      "BlockDeviceMapping.1.Ebs.Encrypted": "true", "BlockDeviceMapping.1.Ebs.DeleteOnTermination": "true",
      "MetadataOptions.HttpTokens": "required", "MetadataOptions.HttpEndpoint": "enabled",
      // t3 rekent anders bij drukte vanzelf extra processortijd af ("unlimited").
      ...(/^t\d/.test(s.size) ? { "CreditSpecification.CpuCredits": "standard" } : {}),
      ...Object.fromEntries(["instance", "volume"].flatMap((type, n) => [[`TagSpecification.${n + 1}.ResourceType`, type],
        ...tags.flatMap(([k, v], i) => [[`TagSpecification.${n + 1}.Tag.${i + 1}.Key`, k], [`TagSpecification.${n + 1}.Tag.${i + 1}.Value`, v]])])),
    });
    const id = items(x?.instancesSet)[0]?.instanceId as string | undefined;
    if (!id) throw new Error("AWS: geen server-id in het antwoord");
    const serverId = `${region}/${id}`;
    try {
      return { serverId, ipv4: await this.address(region, id), country: this.country(region) };
    } catch (e) {
      await this.destroy(serverId).catch(() => {});
      throw e;
    }
  }
  /** Het publieke adres komt pas als de server start; een net gemaakte server is soms nog even "onbekend". */
  private async address(region: string, id: string): Promise<string> {
    for (let i = 0; i < awsTiming.polls; i++) {
      try {
        const inst = items(items((await ec2(this.cfg, region, "DescribeInstances", { "InstanceId.1": id }))?.reservationSet)[0]?.instancesSet)[0];
        if (inst?.ipAddress) return inst.ipAddress;
        const state = inst?.instanceState?.name;
        if (state === "terminated" || state === "shutting-down") throw new Error(`AWS stopte de server meteen weer${inst?.stateReason?.message ? `: ${inst.stateReason.message}` : ""}`);
      } catch (e) { if ((e as AwsError).code !== "InvalidInstanceID.NotFound") throw e; }
      await sleep(awsTiming.pollMs);
    }
    throw new Error("AWS: de server kreeg geen publiek adres");
  }
  async destroy(serverId: string) {
    const [region, id] = serverId.split("/");
    try { await ec2(this.cfg, region, "TerminateInstances", { "InstanceId.1": id }); } catch (e) { if ((e as AwsError).code !== "InvalidInstanceID.NotFound") throw e; }
  }
  async list(cluster: string) {
    const out: { serverId: string; nodeId: string }[] = [], errors: Error[] = [];
    for (const region of AWS_REGIONS) {
      try {
        const res = await all(this.cfg, region, "DescribeInstances", { ...filter(1, "tag:cluster", cluster), ...filter(2, "instance-state-name", "pending", "running", "stopping", "stopped") }, "reservationSet");
        for (const i of res.flatMap((r) => items(r.instancesSet))) out.push({ serverId: `${region}/${i.instanceId}`, nodeId: tag(i, "node") ?? "" });
      } catch (e) {
        if ([401, 403].includes((e as AwsError).status)) throw e;
        errors.push(e as Error);
      }
    }
    if (errors.length === AWS_REGIONS.length) throw errors[0];
    return out;
  }
}

/** Formaten met minstens 1 GB. De prijslijst van AWS is in dollars en vraagt extra rechten; de console toont "prijs onbekend". */
async function awsSizes(cfg: AwsCfg, region: string): Promise<SizeOption[]> {
  const list = await all(cfg, region, "DescribeInstanceTypes", { ...filter(1, "instance-type", ...TYPES), ...filter(2, "processor-info.supported-architecture", "x86_64") }, "instanceTypeSet");
  const out = list.map((t) => ({ name: String(t.instanceType), cpus: Number(t.vCpuInfo?.defaultVCpus), ramGb: Number(t.memoryInfo?.sizeInMiB) / 1024 }))
    .filter((t) => t.ramGb >= 1)
    .map((t): SizeOption => ({ size: t.name, label: `${t.cpus} vCPU, ${t.ramGb} GB`, ramGb: t.ramGb, cpus: t.cpus, monthly: null }))
    .sort((a, b) => a.ramGb - b.ramGb || a.cpus - b.cpus || (a.size < b.size ? -1 : 1));
  if (!out.length) throw new Error("AWS geeft hier geen geschikte formaten");
  return out;
}

// ───────── Sleutels controleren (alleen lezen) ─────────

/** DescribeInstances (inloggen en servers bekijken) en DescribeInstanceTypes. Wat de sleutel verder mag, blijkt bij het starten. */
async function awsCheck(f: Record<string, string>): Promise<KeyCheck[]> {
  const cfg = f as unknown as AwsCfg, region = AWS_REGIONS[0];
  const get = (action: string, p: Record<string, string>) => {
    const url = `${awsBase(region)}/?${awsQuery({ Action: action, Version: "2016-11-15", ...p })}`;
    return look(url, awsSign("GET", url, "", cfg, region, "ec2", now()));
  };
  const s = await get("DescribeInstances", { MaxResults: "5" });
  const code = problem(parseXml(s.text)).code;
  const rest: [string, string][] = [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]];
  if (wrongKey(s.status, code)) return loginFailed(KEY_HELP, rest);
  if (!good(s.status) && code !== "UnauthorizedOperation") return loginFailed(code ? `AWS antwoordde met ${code}: ${problem(parseXml(s.text)).message}` : failText(s), rest);
  const servers = good(s.status) ? row("servers", L.servers, true) : row("servers", L.servers, false, RIGHTS_HELP);
  let sizes: KeyCheck;
  try { sizes = row("sizes", L.sizes, true, `${(await awsSizes(cfg, region)).length} formaten; prijzen in euro geeft AWS niet door`); } catch (e) { sizes = row("sizes", L.sizes, false, (e as Error).message); }
  return [row("login", L.login, true), servers, sizes, row("rights", L.rights, null, RIGHTS_HIDDEN)];
}

const city: Record<string, string> = { "eu-central-1": "Frankfurt", "eu-west-1": "Dublin", "eu-west-3": "Parijs", "eu-north-1": "Stockholm" };

export const aws: ProviderAdapter = {
  id: "aws",
  name: "Amazon Web Services",
  owner: "Amazon (Verenigde Staten)",
  home: "US",
  signupUrl: "https://aws.amazon.com/",
  keyHelp: "AWS-console → IAM → Gebruikers → gebruiker maken met het beleid AmazonEC2FullAccess (en AmazonS3FullAccess voor opslag). Daarna bij die gebruiker: Beveiligingsreferenties → Toegangssleutel maken. Gebruik nooit de sleutel van het hoofdaccount.",
  fields: [
    { key: "accessKey", label: "Toegangssleutel (begint met AKIA)" },
    { key: "secretKey", label: "Geheime sleutel", secret: true },
  ],
  servers: {
    regions: AWS_REGIONS.map((r) => ({ id: r, label: city[r], country: COUNTRY[r], city: city[r] })),
    create: (f) => new AwsProvider(f as never),
    opruimen: { plek: WEG.aws, weg: (f, plek) => { const [regio, actie, naam, id] = plek.split("|"); return ec2(f as never, regio, actie, { [naam]: id }); } },
    onderdelen: (f, lees) => leesAws((regio, actie, lijst, params = {}) => all(f as never, regio, actie, params, lijst), lees, AWS_REGIONS),
    fetchSizes: (f, region) => awsSizes(f as never, region),
    check: awsCheck,
    accountUitleg: "Bij Amazon kost elke vraag naar je verbruik geld, en het antwoord is in dollars. Kijk daarvoor in je account bij Amazon.",
  },
  storage: {
    name: "Amazon S3",
    regions: AWS_REGIONS.map((r) => ({ id: r, label: city[r], country: COUNTRY[r], endpoint: `https://s3.${r}.amazonaws.com` })),
    keyHelp: "AWS-console → IAM → Gebruikers → je gebruiker (met het beleid AmazonS3FullAccess) → Beveiligingsreferenties → Toegangssleutel maken. Dezelfde sleutel als voor de servers mag ook.",
    pricePerGbMonth: null,
    priceInfo: { vat: "excl", checked: "2026-12-23", source: "https://aws.amazon.com/s3/pricing/", note: "De prijslijst is in dollars; niet omgerekend" },
  },
};
