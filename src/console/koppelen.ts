/**
 * Opslag, servers en DNS koppelen, en sleutels controleren. De schermen gebruiken dit via routes/koppelen.ts en routes/domein.ts (op de computer
 * en in de app), overstappen en het pakket van een Dienst via server.ts.
 */
import crypto from "node:crypto";
import dnsp from "node:dns/promises";
import path from "node:path";
import { CentralDesec } from "../adressen/desec.js";
import { getAdapter } from "../cluster/adapters.js";
import { checkStorage, genericServersCheck, row, type KeyCheck } from "../cluster/adapters/check.js";
import { desecApi } from "../cluster/adapters/desec.js";
import { prepareStore } from "../cluster/admin.js";
import { adresNamen } from "../cluster/adresvolgt.js";
import type { DnsConfig, Placement } from "../cluster/config.js";
import { dnsFields } from "../cluster/dns.js";
import { makeProvider } from "../cluster/providers.js";
import { magNieuweServer } from "../cluster/geenieuwe.js";
import type { StoreConfig } from "../cluster/stores.js";
import * as catalog from "./catalog.js";
import { buildPresets, fetchSizes, pickSize, type SizeOption } from "./catalog.js";
import type { Kluis } from "./routes/basis.js";
import type { AdminConfig } from "./vault.js";

/** De aanbieders van opslag. EIGEN_TEST_S3 (alleen voor tests) stuurt alle S3-opslag naar één nepserver. */
export function opslagAanbod(test = false) {
  const list = catalog.storeOffers(test), nep = process.env.EIGEN_TEST_S3;
  return nep ? list.map((o) => ({ ...o, regions: o.regions.map((r) => ({ ...r, endpoint: r.endpoint ? nep : r.endpoint })) })) : list;
}

/** Alle combinaties van aanbieder en plek waarvan de prijzen bekend zijn. */
export function beschikbaar(k: Pick<Kluis, "serverOffers">, t: AdminConfig) {
  const cat = t.console.catalog ?? {};
  return k.serverOffers().flatMap((o) => o.regions.filter((r) => cat[o.id]?.[r.id]).map((r) => ({ provider: o.id, region: r, ...cat[o.id][r.id] })));
}

/** "vanes.nl" (eigen of te kopen domein) of "rene" → "rene.dedyn.io" (gratis). */
export function normalizeDomain(input: string | undefined, mode: string) {
  let d = (input ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  if (mode === "free") {
    d = d.replace(/\.dedyn\.io$/, "");
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(d)) throw new Error("Kies een naam met letters, cijfers en streepjes, zoals vanes");
    return `${d}.dedyn.io`;
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) throw new Error(mode === "sub" ? "Kies eerst een vrije naam" : "Vul een domeinnaam in, zoals vanes.nl");
  return d;
}

/** Een token dat bij deSEC alleen het adres van je cloud kan wijzigen. Mag de sleutel van de eigenaar er geen maken, dan die sleutel zelf. */
const alleenAdres = (token: string, domein: string) => new CentralDesec({ token, url: desecApi() })
  .scopedToken(domein, "eigen cloud", adresNamen().flatMap((subname) => ["A", "AAAA"].map((type) => ({ subname, type })))).then((t) => t.token, (e: { status?: number }) => { if (e.status === 403) return token; throw e; });

export async function delegated(domain: string, ns: string[]) {
  const cur = (await dnsp.resolveNs(domain).catch(() => [] as string[])).map((x) => x.toLowerCase().replace(/\.$/, ""));
  return ns.every((n) => cur.includes(n.toLowerCase()));
}

export function checklist(c: AdminConfig) {
  const countries = new Set(c.stores.map((s) => s.country));
  return [
    { id: "sleutel", label: "Herstelsleutel bewaard", ok: c.console.keyConfirmed, required: !c.console.keyCheckLater || !!c.console.keyConfirmed },
    { id: "opslag", label: "Opslag gekoppeld", ok: c.stores.some((s) => s.purpose === "replica"), required: true },
    { id: "opslag-spreiding", label: "Back-up op een tweede plek, in een ander land", ok: c.stores.length >= 2 && countries.size >= 2 && c.stores.some((s) => s.purpose === "backup"), required: false },
    { id: "servers", label: "Serverplekken gekozen", ok: c.policy.placement.length > 0, required: true },
    { id: "dns", label: "Domein gekoppeld", ok: !!c.console.dnsMode, required: false },
    { id: "mail", label: "Uitgaande mail via een relay", ok: !!c.console.mailRelay, required: false },
    { id: "meldingen", label: "Meldadres buiten je eigen domein", ok: !!c.console.alertEmail, required: false },
  ];
}

export type StoreInput = { offer: string; region: string; endpoint?: string; accessKey?: string; secretKey?: string; bucket?: string; purpose: "replica" | "backup"; zuinig?: boolean; dir?: string };

/** Het koppelen zelf, op de open kluis `k`. Met een andere configuratie t (overstappen) blijft de kluis zoals hij is. */
export function koppelaar(k: Kluis) {
  /**
   * Opslag koppelen: bucket aanmaken en instellen (versiebeheer, onveranderbaar), en bij succes bewaren.
   * Met een andere configuratie t (overstappen: de nieuwe plek) komt hij daarin en wordt de kluis niet bewaard.
   */
  async function addStore(b: StoreInput, t: AdminConfig = k.cfg()) {
    const offer = k.storeOffers().find((o) => o.id === b.offer);
    const region = offer?.regions.find((r) => r.id === b.region);
    if (!offer || !region) throw new Error("Kies een aanbieder en locatie");
    const name = `${offer.id}-${region.id}${b.purpose === "backup" ? "-backup" : ""}`;
    const existing = t.stores.find((x) => x.name === name);
    let store: StoreConfig;
    if (offer.id === "localfs") {
      store = { name, type: "fs", purpose: b.purpose, country: region.country, dir: b.dir || path.join(k.testmap!, "opslag", name) };
    } else {
      const endpoint = offer.customEndpoint ? b.endpoint : region.endpoint;
      if (!endpoint || !/^https?:\/\//.test(endpoint)) throw new Error("Vul de endpoint-URL in (begint met https://)");
      store = {
        name, type: "s3", purpose: b.purpose, country: region.country, endpoint, region: region.id === "eigen" ? "us-east-1" : region.id,
        // Zelfde plek opnieuw koppelen (bijv. de assistent nog eens doorlopen): dezelfde bucket houden.
        bucket: b.bucket || (existing?.endpoint === endpoint ? existing?.bucket : undefined) || `${t.cluster}-${b.purpose === "backup" ? "backup" : "data"}-${crypto.randomBytes(3).toString("hex")}`,
        accessKey: b.accessKey || existing?.accessKey, secretKey: b.secretKey || existing?.secretKey, ...(b.zuinig && b.purpose === "backup" ? { zuinig: true } : {}),
      };
      if (!store.accessKey || !store.secretKey) throw new Error("Vul de toegangssleutel en geheime sleutel in");
    }
    const steps = await prepareStore(store);
    const ok = steps.every((x) => x.ok || /Versiebeheer|Onveranderbaar/.test(x.label));
    if (ok) {
      t.stores = [...t.stores.filter((x) => x.name !== name), store];
      if (t === k.cfg()) k.save();
    }
    return { ok, steps, name };
  }

  /** Inloggegevens voor servers: wat bewaard is, met wat nu is ingevuld eroverheen (gemaskeerde "••…" tellen niet). */
  function providerFields(id: string, fieldsIn: Record<string, string>, t: AdminConfig = k.cfg()) {
    const fields = { ...(t.providers[id] ?? {}) };
    for (const [k, v] of Object.entries(fieldsIn ?? {})) if (typeof v === "string" && v && !v.startsWith("••")) fields[k] = v.trim();
    if (id === "local" && !fields.baseDir) fields.baseDir = path.join(k.testmap!, "servers");
    return fields;
  }

  /** Aanbieder van servers koppelen: inloggen controleren en de live formaten en prijzen per regio ophalen. */
  async function linkProvider(id: string, fieldsIn: Record<string, string>, t: AdminConfig = k.cfg()) {
    const offer = k.serverOffers().find((o) => o.id === id);
    if (!offer) throw new Error("Onbekende aanbieder");
    const fields = providerFields(offer.id, fieldsIn, t);
    try {
      await makeProvider(offer.id, fields).list(t.cluster);
    } catch (e) {
      throw new Error(`Inloggen bij ${offer.name} lukt niet: ${(e as Error).message.replace(/https?:\/\/\S+/, "").slice(0, 160)}`);
    }
    const regions: { region: string; data?: SizeOption; witness?: SizeOption; error?: string }[] = [];
    await Promise.all(offer.regions.map(async (r) => {
      try {
        const sizes = await fetchSizes(offer.id, fields, r.id);
        regions.push({ region: r.id, data: pickSize(sizes, "data"), witness: pickSize(sizes, "witness") });
      } catch (e) {
        regions.push({ region: r.id, error: (e as Error).message });
      }
    }));
    regions.sort((a, b) => offer.regions.findIndex((r) => r.id === a.region) - offer.regions.findIndex((r) => r.id === b.region));
    t.providers[offer.id] = fields;
    const cat = (t.console.catalog ??= {});
    cat[offer.id] = Object.fromEntries(regions.filter((r) => r.data).map((r) => [r.region, { data: r.data, witness: r.witness }]));
    if (t === k.cfg()) k.save();
    return { ok: true, regions };
  }

  /** Verspreiding kiezen; extra plekken als reserve voor zelfherstel (lagere voorkeur). */
  function choosePreset(id: string, t: AdminConfig = k.cfg()) {
    const available = beschikbaar(k, t);
    const p = buildPresets(available.filter((a) => magNieuweServer(a.provider, a.region.id, "data"))).find((x) => x.id === id);
    if (!p || !p.placement.length) throw new Error(p?.missing ?? "Onbekende keuze");
    const reserve: Placement[] = available.flatMap((a) => [
      ...(a.data && magNieuweServer(a.provider, a.region.id, "data") ? [{ provider: a.provider, region: a.region.id, size: a.data.size, country: a.region.country, kind: "data" as const }] : []),
      ...(a.witness && magNieuweServer(a.provider, a.region.id, "witness") ? [{ provider: a.provider, region: a.region.id, size: a.witness.size, country: a.region.country, kind: "witness" as const }] : []),
    ]).filter((r) => id !== "nl" || r.country === "NL");
    const seen = new Set<string>();
    t.policy = { ...t.policy, placement: [...p.placement, ...reserve].filter((x) => { const k = `${x.kind}/${x.provider}/${x.region}`; if (seen.has(k)) return false; seen.add(k); return true; }) };
    t.console.preset = p.id;
    if (t === k.cfg()) k.save();
    return p;
  }

  /**
   * DNS koppelen bij een aanbieder met DNS uit de registry (deSEC, Hetzner, Scaleway, Exoscale, OVHcloud, …) of
   * handmatig. Inloggegevens: de sleutel van dezelfde aanbieder bij Servers, daarover wat eerder voor DNS gekoppeld
   * was, daarover wat de gebruiker nu invult (gemaskeerde waarden "••…" tellen niet).
   * `alleen`: je cloud houdt alleen zijn eigen adres bij en blijft van de andere regels af, zoals die voor mail. Bij deSEC krijgt hij dan een sleutel die ook niet
   * meer kan, als het token van de eigenaar er een mag maken.
   */
  async function configureDns(c: AdminConfig, mode: string, tokenIn?: string, fieldsIn?: Record<string, string>, alleen = false) {
    const d = c.domain!;
    if (mode === "manual") {
      c.dns = [];
      c.console.dnsMode = "manual";
      k.save();
      return { ok: true, ns: null, delegated: null };
    }
    const a = dnsAdapter(mode);
    const want = a.dns!.fields ?? a.fields;
    const fields = dnsFieldsFor(c, mode, { ...(fieldsIn ?? {}), ...(tokenIn ? { token: tokenIn } : {}) });
    const missing = want.filter((f) => !f.optional && !fields[f.key]);
    if (missing.length) throw new Error(missing.length === 1 && missing[0].key === "token" ? "Vul je API-token in" : `Vul in: ${missing.map((f) => f.label).join(", ")}`);
    const eerder = c.dns.find((x) => x.type === mode);
    if (!alleen && eerder?.alleenAdressen && dnsFields(eerder).token && ![tokenIn, fieldsIn?.token].some((x) => x?.trim() && !x.startsWith("••"))) throw new Error("De sleutel van nu mag alleen het adres wijzigen. Vul een nieuwe in, dan kan je cloud ook de regels voor mail zetten.");
    const { nameservers: ns } = await a.dns!.connect(fields, d);
    const { token: gegeven, ...rest } = fields, token = alleen && mode === "desec" && !(eerder?.alleenAdressen && gegeven === eerder.token) ? await alleenAdres(gegeven, d) : gegeven;
    const nieuw: DnsConfig = { type: mode, name: mode, ...(token ? { token } : {}), zone: d, ...(Object.keys(rest).length ? { fields: rest } : {}), ...(alleen ? { alleenAdressen: true } : {}) };
    // Houdt je cloud het adres al bij een andere aanbieder bij, dan blijft dat zo: met twee werkt het ook als er een uitligt.
    c.dns = [nieuw, ...(alleen ? c.dns.filter((x) => x.alleenAdressen && x.type !== mode) : [])];
    c.console.dnsMode = mode;
    c.console.nameservers = ns;
    k.save();
    // dedyn.io-namen staan meteen goed: deSEC beheert dedyn.io zelf.
    return { ok: true, ns, delegated: d.endsWith(".dedyn.io") ? true : await delegated(d, ns), alleen };
  }

  function dnsAdapter(mode: string) {
    const a = getAdapter(mode);
    if (!a?.dns || (a.testOnly && !k.testmap)) throw new Error("Kies een DNS-aanbieder");
    return a;
  }

  /** Inloggegevens voor DNS: sleutel van Servers, daarover de eerdere DNS-koppeling, daarover wat nu is ingevuld. */
  function dnsFieldsFor(c: AdminConfig, mode: string, given: Record<string, string>) {
    const a = dnsAdapter(mode);
    const want = a.dns!.fields ?? a.fields;
    const prev = c.dns.find((x) => x.type === mode);
    const fields: Record<string, string> = {};
    const linked = c.providers[mode] ?? {};
    for (const f of want) if (linked[f.key]) fields[f.key] = linked[f.key];
    if (prev) Object.assign(fields, Object.fromEntries(Object.entries(dnsFields(prev)).filter(([k]) => k !== "api")));
    for (const [k, v] of Object.entries(given)) if (typeof v === "string" && v.trim() && !v.startsWith("••") && want.some((f) => f.key === k)) fields[k] = v.trim();
    return fields;
  }

  /**
   * "Sleutels controleren" (POST /api/check): alleen lezende verzoeken bij de aanbieder, nooit iets maken of wijzigen.
   * kind "servers" of "dns": id = aanbieder; "storage": id = naam van een gekoppelde opslag. Velden die niet worden
   * meegegeven komen uit de kluis. Bij Scaleway zoekt de console de toegangssleutel (SCW…) bij de opslag met dezelfde
   * geheime sleutel; daarmee zijn de rechten na te gaan.
   */
  async function keyChecks(c: AdminConfig, b: { kind?: string; id?: string; fields?: Record<string, string> }): Promise<KeyCheck[]> {
    const given = b.fields ?? {};
    const withAccessKey = (f: Record<string, string>) => {
      const st = f.secretKey && !f.accessKey ? c.stores.find((x) => x.secretKey === f.secretKey && x.accessKey) : undefined;
      return st ? { ...f, accessKey: st.accessKey! } : f;
    };
    if (b.kind === "servers") {
      const a = getAdapter(b.id ?? "");
      if (!a?.servers || !k.serverOffers().some((o) => o.id === a.id)) throw new Error("Onbekende aanbieder");
      const f = withAccessKey(providerFields(a.id, given, c));
      return a.servers.check ? a.servers.check(f) : genericServersCheck(a, f, c.cluster);
    }
    if (b.kind === "dns") {
      const a = dnsAdapter(b.id ?? "");
      const f = withAccessKey(dnsFieldsFor(c, a.id, given));
      return a.dns!.check ? a.dns!.check(f, c.domain ?? "") : [row("login", "Inloggen lukt", null, "Deze aanbieder kan de console nog niet controleren")];
    }
    if (b.kind === "storage") {
      const st = c.stores.find((x) => x.name === b.id);
      if (!st) throw new Error("Onbekende opslag");
      if (st.type !== "s3") throw new Error("Deze opslag is een map op deze computer; daar horen geen sleutels bij");
      const keys = Object.fromEntries(["accessKey", "secretKey"].filter((k) => typeof given[k] === "string" && given[k].trim() && !given[k].startsWith("••")).map((k) => [k, given[k].trim()]));
      return checkStorage({ ...st, ...keys });
    }
    throw new Error("Kies servers, dns of storage");
  }

  /** Na een mislukte koppeling: het lijstje erbij (als het controleren zelf lukt). */
  const checksAfter = (b: Parameters<typeof keyChecks>[1]) => keyChecks(k.cfg(), b).then((checks) => ({ checks }), () => ({}));

  return { addStore, linkProvider, choosePreset, configureDns, keyChecks, checksAfter };
}
