/**
 * 'adres-volgt': je cloud houdt zijn eigen adres bij, bij deSEC en OVHcloud tegelijk. Het domein van de cloud (mijn.voorbeeld.nl) is
 * daar een eigen, los stukje DNS, en de sleutels in de cloud kunnen alleen dat stukje wijzigen: bij deSEC zelfs alleen de adressen.
 * Er verandert voor niemand iets zolang het domein erboven nog niet naar deze aanbieders wijst.
 * Met CLOUD_ADRES is het één naam in een apart domein, en verwijst het domein van de cloud daarheen; dat hoeft dan niet te verhuizen.
 *
 * 'dns-vergelijken': geven de oude en de nieuwe DNS van het domein erboven (voorbeeld.nl) op elke regel hetzelfde antwoord? Leest
 * alleen. De logboeken zijn openbaar, dus er staan geen namen of waarden in.
 */
import { randomBytes } from "node:crypto";
import { Resolver, resolve4, resolveNs } from "node:dns/promises";
import { CentralDesec, type Rrset } from "../adressen/desec.js";
import { getAdapter } from "../cluster/adapters.js";
import { desecApi } from "../cluster/adapters/desec.js";
import { sleep } from "../cluster/adapters/http.js";
import { OvhDns, type OvhCfg } from "../cluster/adapters/ovh.js";
import { adresNamen } from "../cluster/adresvolgt.js";
import { adminProof, saveAdminCopy } from "../cluster/admin.js";
import type { DnsConfig } from "../cluster/config.js";
import type { AdminConfig } from "./vault.js";
import { grens } from "../grens.js";
import type { Antwoord } from "./mijncloud-basis.js";

export interface DnsSleutels { desec: string; ovh: string }
/** Vraag aan één nameserver; niets gevonden is een lege lijst, geen antwoord is een fout. */
export type DnsVraag = (nameserver: string, naam: string, type: string) => Promise<string[]>;

const DMARC = '"v=DMARC1; p=reject"';
const kaal = (s: string) => s.toLowerCase().replace(/\.$/, "");

/** Alles wat OVHcloud laat zien mag in één geheim geplakt worden: application key (16 tekens), application secret en consumer key (32). */
export function ovhSleutels(tekst: string): OvhCfg {
  const los = tekst.match(/[A-Za-z0-9]+/g) ?? [], kort = los.filter((x) => x.length === 16), lang = los.filter((x) => x.length === 32);
  if (kort.length !== 1 || lang.length !== 2) throw new Error("In DNS_OVH horen drie sleutels: application key, application secret en consumer key, in die volgorde");
  return { appKey: kort[0], appSecret: lang[0], consumerKey: lang[1] } as OvhCfg;
}

const adressen = new Map<string, Promise<string[]>>();
export const vraagDns: DnsVraag = async (nameserver, naam, type) => {
  if (!adressen.has(nameserver)) adressen.set(nameserver, resolve4(nameserver));
  const r = new Resolver({ timeout: 5000, tries: 3 });
  r.setServers(await adressen.get(nameserver)!);
  try {
    const a = await r.resolve(naam, type as "A") as unknown[];
    return a.map((x) => typeof x === "string" ? x : Array.isArray(x) ? x.join("") : JSON.stringify(x)).map((x) => type === "TXT" ? x : kaal(x)).sort();
  } catch (e) {
    if (["ENODATA", "ENOTFOUND"].includes((e as NodeJS.ErrnoException).code ?? "")) return [];
    throw e;
  }
};

/** "jansen.adressen.nl" wordt de naam jansen in het domein adressen.nl. */
export function splitsAdres(adres: string | undefined, domein: string): { naam?: string; zone: string } {
  if (!adres) return { zone: domein };
  const m = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.((?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*)$/.exec(adres.trim().toLowerCase());
  if (!m || m[2] === domein) throw new Error("CLOUD_ADRES hoort een naam in een ander domein te zijn, zoals jansen.voorbeeld.nl");
  return { naam: m[1], zone: m[2] };
}

export async function laatAdresVolgen(x: {
  c: AdminConfig; masterKey: string; sleutels: DnsSleutels; vraag: (body: unknown) => Promise<Antwoord>; dns?: DnsVraag;
  log: (s: string) => void; wachtMs: number; maxWachtMs: number;
  /** Eén naam in een ander domein, bijv. jansen.adressen.nl. Leeg: cloud en mail in het domein van de cloud zelf. */
  adres?: string;
}) {
  const { naam, zone: domein } = splitsAdres(x.adres, x.c.domain!), namen = adresNamen(naam);
  const { c, log } = x, stap = (s: string) => log(`✓ ${s}`), dns = x.dns ?? vraagDns;
  if (c.dns.some((d) => !d.alleenAdressen)) throw new Error("Je cloud beheert zijn DNS al op een andere manier; er is niets veranderd");
  const ovh = ovhSleutels(x.sleutels.ovh), desec = new CentralDesec({ token: x.sleutels.desec, url: desecApi() });

  const ns = {
    ovh: (await getAdapter("ovh")!.dns!.connect(ovh as never, domein)).nameservers.map(kaal),
    desec: (await getAdapter("desec")!.dns!.connect({ token: x.sleutels.desec }, domein)).nameservers.map(kaal),
  };
  stap("Bij deSEC en OVHcloud staat een eigen stukje DNS voor je cloud klaar");
  const bijOvh = new OvhDns("ovh", { ...ovh, zone: domein });
  // Niemand mag mailen uit naam van dit domein; dat stond er al en verhuist mee.
  await desec.putRrsets(domein, [
    { subname: "_dmarc", type: "TXT", ttl: 3600, records: [DMARC] },
    { subname: "", type: "NS", ttl: 3600, records: [...ns.desec, ...ns.ovh].map((n) => `${n}.`) },
  ]);
  await bijOvh.setRecords("_dmarc", "TXT", [DMARC], 3600);
  await bijOvh.voegToe("", "NS", ns.desec.map((n) => `${n}.`), 3600).catch(() => log("! OVHcloud noemt de nameservers van deSEC niet; dat is niet erg"));

  // De cloud krijgt bij deSEC een sleutel die alleen deze regels kan wijzigen.
  const oud = c.dns.find((d) => d.type === "desec" && d.zone === domein && d.naam === naam)?.token;
  const werkt = !!oud && (await fetch(`${desecApi()}/domains/${domein}/`, { signal: grens(), headers: { authorization: `Token ${oud}` } })).ok;
  const token = werkt ? oud! : (await desec.scopedToken(domein, "eigen cloud", namen.flatMap((subname) => ["A", "AAAA"].map((type) => ({ subname, type }))))).token;
  const nieuw: DnsConfig[] = [
    { type: "desec", name: "desec", token, zone: domein, alleenAdressen: true, ...(naam ? { naam } : {}) },
    { type: "ovh", name: "ovh", fields: { ...ovh }, zone: domein, alleenAdressen: true, ...(naam ? { naam } : {}) },
  ];
  c.dns = nieuw;
  if ((await saveAdminCopy(c)) < c.stores.length) throw new Error("De gegevens van je cloud konden niet in alle opslagplaatsen worden bewaard. Probeer het opnieuw.");
  const stuur = () => x.vraag({ dns: nieuw, proof: adminProof(x.masterKey, { dns: nieuw }) });
  const eind = Date.now() + x.maxWachtMs;
  let a = await stuur();
  if (a.status !== 200) throw new Error(`Je cloud nam de opdracht niet aan (${a.status}). Probeer het over een paar minuten opnieuw.`);
  for (; !a.json?.ok; a = await stuur()) {
    if (Date.now() > eind) throw new Error("Je cloud kon de adressen niet bij beide aanbieders zetten. Er verandert niets voor je apparaten.");
    await sleep(x.wachtMs);
  }
  stap("Je cloud zet zijn adressen nu zelf bij beide aanbieders");
  const wil = JSON.stringify([...a.json.adressen].sort());
  for (const [aanbieder, servers] of [["deSEC", ns.desec], ["OVHcloud", ns.ovh]] as const) {
    for (;;) {
      const goed = await Promise.all(servers.flatMap((s) => namen.map((sub) => dns(s, `${sub}.${domein}`, "A").then((r) => JSON.stringify(r) === wil, () => false))));
      if (goed.every(Boolean)) break;
      if (Date.now() > eind) throw new Error(`De nameservers van ${aanbieder} geven nog niet de goede adressen. Probeer het later opnieuw.`);
      await sleep(x.wachtMs);
    }
    stap(`De nameservers van ${aanbieder} geven de goede adressen`);
  }
  if (naam) log("○ Laat het adres van je cloud nu met een CNAME naar deze naam verwijzen, als dat nog niet zo is");
}

/** Namen die vaak bestaan: staat er bij de oude DNS iets wat in de kopie ontbreekt, dan valt dat hiermee op. */
const VAAK = ["", "www", "mail", "webmail", "smtp", "imap", "pop", "ftp", "autodiscover", "autoconfig", "_dmarc", "_domainkey", "google._domainkey", "default._domainkey", "selector1._domainkey", "selector2._domainkey", "_mta-sts", "mta-sts", "_smtp._tls", "calendar", "drive", "sites", "vpn", "cloud"];
const TYPES = ["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV"];

export async function vergelijkDns(x: { domein: string; sleutels: DnsSleutels; log: (s: string) => void; dns?: DnsVraag; oudeNs?: (zone: string) => Promise<string[]> }): Promise<boolean> {
  const boven = x.domein.slice(x.domein.indexOf(".") + 1), dns = x.dns ?? vraagDns, los = x.domein.slice(0, x.domein.indexOf("."));
  const desec = new CentralDesec({ token: x.sleutels.desec, url: desecApi() });
  if (!(await desec.getZone(boven))) throw new Error("De kopie van je domein staat nog niet bij deSEC");
  const kopie = await desec.rrsets(boven), nsKopie = (sub: string) => (kopie.find((r) => r.subname === sub && r.type === "NS")?.records ?? []).map(kaal).sort();
  const oud = (await (x.oudeNs ?? resolveNs)(boven)).map(kaal), nieuw = nsKopie("");
  if (new Set(nieuw.map((n) => n.split(".").slice(-2).join("."))).size < 2 || !nieuw.some((n) => /\.ovh\.(net|ca)$/.test(n))) throw new Error("Zet bij deSEC ook de nameservers van OVHcloud bij je domein");
  if (oud.some((n) => nieuw.includes(n))) throw new Error("Je domein gebruikt de nieuwe nameservers al; er is niets meer te vergelijken");

  // Een sterretje vraag je op met een naam die nergens staat. Alles onder het losse stukje hoort bij de cloud zelf.
  const eigen = (sub: string) => sub === los || sub.endsWith(`.${los}`), echt = (sub: string) => sub.replace(/^\*/, `x${randomBytes(6).toString("hex")}`);
  const lijst = new Map<string, [sub: string, type: string]>();
  for (const r of kopie as Rrset[]) if (!eigen(r.subname) && TYPES.includes(r.type)) lijst.set(`${r.subname}/${r.type}`, [r.subname, r.type]);
  const regels = lijst.size;
  for (const sub of [...VAAK, "*", ...kopie.map((r) => r.subname)]) if (!eigen(sub)) for (const type of TYPES) lijst.set(`${sub}/${type}`, [sub, type]);

  let fout = 0;
  const alle = [...lijst.values()];
  for (let i = 0; i < alle.length; i += 8) await Promise.all(alle.slice(i, i + 8).map(async ([sub, type]) => {
    const naam = [echt(sub), boven].filter(Boolean).join("."), antwoorden = await Promise.all([oud[0], ...nieuw].map((s) => dns(s, naam, type).then((r) => JSON.stringify(r), () => "?")));
    if (antwoorden.every((a) => a === antwoorden[0] && a !== "?")) return;
    fout++;
    x.log(`✗ Een ${type}-regel is niet overal gelijk${antwoorden.includes("?") ? " (een nameserver gaf geen antwoord)" : ""}`);
  }));
  const naarCloud = nsKopie(los), goed = await Promise.all(nieuw.map((s) => dns(s, x.domein, "NS").then((r) => naarCloud.length > 1 && JSON.stringify(r) === JSON.stringify(naarCloud), () => false)));
  if (!goed.every(Boolean)) { fout++; x.log("✗ Het losse stukje voor je cloud staat nog niet bij beide aanbieders"); }
  if (fout) { x.log(`○ ${fout} verschillen; verhuis nog niet`); return false; }
  x.log(`✓ Alle ${regels} regels zijn gelijk, en ${alle.length - regels} andere vragen geven ook hetzelfde antwoord`);
  return true;
}
