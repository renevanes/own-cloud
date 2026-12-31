import crypto from "node:crypto";
import dnsp from "node:dns/promises";
import fs from "node:fs";
import { isIPv4, isIPv6 } from "node:net";
import tls from "node:tls";
import { config } from "./config.js";
import { getSetting, setSetting } from "./db.js";
import { bronnen, stand } from "./mail/kopie.js";
import { bewakingControles } from "./bewaking.js";
import { straksCheck, type Schijfje } from "./opslag/ruimtestraks.js";
import { waardoor } from "./opslag/waardoor.js";
import { vult, type Vult } from "./opslag/verloop.js";
import { noodChecks, noodVast } from "./cluster/noodcontrole.js";
import { noodNu, vastgelopen, type Nood } from "./cluster/noodstand.js";
import { programmaCheck } from "./cluster/programmaronde.js";
import { clusterService } from "./cluster/routes.js";
import { telefoonKopieCheck } from "./zekerheid/telefoonkopie.js";
import { kastjeControles } from "./kastje/gezond.js";
import { kastjeChecks } from "./kastjes/gezond.js";
import { thuisCheck } from "./zekerheid/thuiskopie.js";
import { bereikCheck } from "./meldingen/bereik.js";
import { mailSettings, ownAddress } from "./mail/instellingen.js";
import { domain } from "./adres.js";
import type { OpslagFout } from "./cluster/opslagfout.js";
import { neemtOver } from "./cluster/stemmers.js";
import { gmailMode } from "./gmail/stand.js";
import { stsRecords } from "./mailklaar/beleid.js"; import { stsCheck } from "./mailklaar/gezond.js";

export { gmailMode };

/**
 * Gezondheidscontroles met automatisch herstel. Werkt op een losse server en in een cluster;
 * in een cluster draait de leider ze elk kwartier en mailt hij bij veranderingen.
 */

export type Status = "ok" | "warn" | "fail" | "skip";
export interface Check {
  id: string;
  group: "Mail" | "Domein" | "Back-up" | "Servers" | "Meldingen" | "Kosten";
  title: string;
  status: Status;
  detail: string;
  /** Automatische reparatie (knop). */
  fix?: { action: string; label: string };
  /** Handmatige instructie als automatisch niet kan (bijv. DNS-record om te kopiëren). */
  manual?: { name: string; type: string; value: string }[];
}

export interface DnsRecord { sub: string; type: "A" | "AAAA" | "MX" | "TXT"; values: string[]; ttl: number }

/** Waarom een opslag achterloopt. Alleen bij de eerste twee helpt het om bij de aanbieder te kijken. */
const WAAROM: Record<OpslagFout, string> = {
  sleutel: "De aanbieder weigert de sleutel.",
  tegoed: "De aanbieder neemt niets meer aan. Vaak is het tegoed op.",
  stil: "De aanbieder antwoordt nu niet. Je cloud blijft het proberen.",
  anders: "Opslaan lukt daar nu niet. Je cloud blijft het proberen.",
};
/** Te vervangen in tests. */
export const net = {
  resolver: new dnsp.Resolver({ timeout: 4000, tries: 2 }) as Pick<dnsp.Resolver, "resolveMx" | "resolveTxt" | "resolve4" | "reverse">,
  tlsDaysLeft: async (host: string): Promise<number> =>
    new Promise((resolve, reject) => {
      const s = tls.connect({ host, port: 443, servername: host, timeout: 5000 }, () => {
        const cert = s.getPeerCertificate();
        s.end();
        if (!s.authorized) return reject(new Error(String(s.authorizationError)));
        resolve(Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 864e5));
      });
      s.on("error", reject);
      s.on("timeout", () => { s.destroy(); reject(new Error("time-out")); });
    }),
};

/** Wat het cluster nodig heeft om de context te vullen (zonder harde afhankelijkheid). */
export interface ClusterInfo {
  ips4: string[];
  ips6: string[];
  dnsAutomatic: boolean;
  /** Zet de cloud ook de mailregels zelf in de DNS? Niet bij alleenAdressen. */
  dnsMail?: boolean;
  ptrAutomatic: boolean;
  snapshotAgeH: number | null;
  snapshotEveryH: number;
  /** Een telefoon die mee kan beslissen: doet hij dat nu, en hoelang is hij al stil? Null: geen gekoppeld, of niet nodig. */
  telefoon?: { stemt: boolean; stilH: number } | null;
  /** Hetzelfde voor je eigen opslag die meebeslist. */
  opslagstem?: { stemt: boolean; stilH: number } | null;
  stores: { name: string; country?: string | null; purpose: string; lag: number | null; /** Waarom hij nu niets aanneemt. */ fout?: OpslagFout | null; /** Hij doet er lang over. */ traag?: boolean }[];
  /** Taken die al langer dan een half uur lopen (cluster/doorloop.ts). */
  lang?: { titel: string; sinds: number }[];
  lastDrill: { ts: number; ok: boolean; /** Er viel niets terug te halen: geen fout, maar ook geen bewijs. */ leeg?: boolean; message: string } | null;
  recovery?: { kwijt?: { aantal: number; wat: string } | null; pendingBlobs: number; /** Daarvan nog maar op één server. */ alleenHier?: number; oldestPendingAt: number | null; verified: boolean; verifiedAt: number | null };
  drillEveryDays: number;
  /** Draait deze cloud op een kastje thuis (src/kastje)? */
  kastje?: boolean;
  /** Koos de eigenaar in het profiel bewust voor één back-up? */
  eenBackup?: boolean;
  dataReady: number;
  witnessReady: number;
  wantData: number;
  wantWitness: number;
  autoHeal: boolean;
  /** Elke server met je gegevens, om te voorspellen welke als eerste vol is (opslag/ruimtestraks.ts). Bij deze server alleen de naam: die meten we hier zelf. */
  straks?: { hier?: string; anderen: Schijfje[] };
  unreachable: string[];
  /** De schijven van de andere servers; de eigen meten we hier zelf. */
  schijven?: { id: string; naam: string; totaal: number; vrij: number; vult?: Vult; nood?: Nood }[];
  update?: { current?: string; window?: [number, number]; komt?: { version: string; om: number } | null; available: string | null; mode: string; rustig?: boolean; failed: { version: string; node: string; error: string; terug?: boolean; backup?: boolean; proef?: boolean } | null; running: boolean; proef?: { tot: number; op: string; van: string } | null; naar?: string | null; terug?: boolean; teruggegaan?: { van: string; tot: number } | null; checkError: string | null; /** Zijn de versies echt (cluster/uitgave.ts)? `na`: zoveel servers weten het zeker, van de `van`. */ echt?: { onecht: { version: string; waarom: string } | null; na: number; van: number } | null };
  /** Firewall van de aanbieder per server die er een heeft; null = nog niet geprobeerd. */
  firewall?: ("dicht" | "open" | "proef" | "fout" | null)[];
  /** Bij welke aanbieders nog een server staat van voor een storing (cluster/oudeservers.ts). */
  oude?: string[];
  /** Controles op budget en tegoed (src/kosten.ts). */
  costs?: Check[];
}

// ───────── DKIM ─────────

export function dkimSelector() {
  return getSetting("dkim_selector") || config.dkimSelector || "eigen";
}

export function dkimPublic(): string | null {
  const priv = getSetting("dkim_private");
  if (!priv) return null;
  return crypto.createPublicKey(priv).export({ type: "spki", format: "der" }).toString("base64");
}

export function generateDkim() {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  setSetting("dkim_private", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  if (!getSetting("dkim_selector")) setSetting("dkim_selector", "eigen");
}

/** TXT-waarden langer dan 255 tekens moeten in stukken. */
export function txt(value: string) {
  return (value.match(/.{1,255}/g) ?? [""]).map((c) => `"${c}"`).join(" ");
}

// ───────── Verwachte records ─────────

export function expectedRecords(info: Pick<ClusterInfo, "ips4" | "ips6">): DnsRecord[] {
  const d = domain();
  if (!d) return [];
  const recs: DnsRecord[] = [];
  if (info.ips4.length) {
    for (const sub of ["cloud", "mail"]) {
      recs.push({ sub, type: "A", values: info.ips4, ttl: 300 });
      recs.push({ sub, type: "AAAA", values: info.ips6, ttl: 300 });
    }
  }
  const trial = gmailMode() === "naast";
  // Proefperiode naast Gmail: de MX blijft bij Google, dus die raken we niet aan.
  if (!trial) recs.push({ sub: "", type: "MX", values: [`10 mail.${d}.`], ttl: 3600 });
  let extra = (getSetting("spf_extra") ?? "").trim();
  // Tijdens de proefperiode mag Google ook namens je domein blijven versturen.
  if (trial && !extra.includes("_spf.google.com")) extra = `${extra} include:_spf.google.com`.trim();
  recs.push({ sub: "", type: "TXT", values: [txt(`v=spf1 a:mail.${d}${extra ? " " + extra : ""} -all`)], ttl: 3600 });
  const pub = dkimPublic();
  if (pub) recs.push({ sub: `${dkimSelector()}._domainkey`, type: "TXT", values: [txt(`v=DKIM1; k=rsa; p=${pub}`)], ttl: 3600 });
  recs.push(...stsRecords(info)); // alleen als de eigenaar dat aanzette (mailklaar/beleid.ts)
  // Extra records uit de beheerconsole: de DKIM-sleutel van de mail-relay bij Scaleway (TXT), en het adres van de
  // Eigen Cloud Dienst van een aanbieder (A/AAAA, bijv. dienst.<domein>). Een lege A/AAAA-waarde haalt het record weg.
  // Records die de cloud zelf beheert (cloud, mail, apex, DKIM, DMARC) kunnen niet overschreven worden.
  try {
    const own = new Set(recs.map((r) => `${r.sub}/${r.type}`));
    for (const x of JSON.parse(getSetting("extra_dns") || "[]") as { sub: string; type: string; value: string }[]) {
      if (typeof x.sub !== "string" || !/^[a-z0-9_]([a-z0-9_.-]*[a-z0-9])?$/i.test(x.sub) || ["cloud", "mail", "_dmarc"].includes(x.sub.toLowerCase())) continue;
      if (own.has(`${x.sub}/${x.type}`)) continue;
      const value = typeof x.value === "string" ? x.value.trim() : "";
      if (x.type === "TXT") {
        if (!recs.some((r) => r.sub === x.sub && r.type === "TXT")) recs.push({ sub: x.sub, type: "TXT", values: [txt(x.value)], ttl: 3600 });
      } else if ((x.type === "A" && (value === "" || isIPv4(value))) || (x.type === "AAAA" && (value === "" || isIPv6(value)))) {
        const r = recs.find((y) => y.sub === x.sub && y.type === x.type);
        if (r) { if (value && !r.values.includes(value)) r.values.push(value); }
        else recs.push({ sub: x.sub, type: x.type, values: value ? [value] : [], ttl: 300 });
      }
    }
  } catch { /* ongeldige instelling: negeren */ }
  const rua = getSetting("alert_email") || ownAddress();
  recs.push({ sub: "_dmarc", type: "TXT", values: [txt(`v=DMARC1; p=quarantine; rua=mailto:${rua}`)], ttl: 3600 });
  return recs;
}

/** Bij het apex-TXT-record andere waarden (bijv. verificaties) behouden; alleen SPF vervangen. */
export async function mergeApexTxt(rec: DnsRecord): Promise<DnsRecord> {
  if (rec.sub !== "" || rec.type !== "TXT") return rec;
  const d = domain()!;
  const existing = await net.resolver.resolveTxt(d).catch(() => [] as string[][]);
  const others = existing.map((parts) => parts.join("")).filter((v) => !v.startsWith("v=spf1")).map(txt);
  return { ...rec, values: [...rec.values, ...others] };
}

const fqdn = (sub: string) => (sub ? `${sub}.${domain()}` : domain()!);
const unquote = (v: string) => v.replace(/"\s*"/g, "").replace(/^"|"$/g, "");

// ───────── Controles ─────────

const NO_MX = "Geen MX-record gevonden";
const NO_SPF = "Geen SPF-record: ontvangers zien je mail sneller als spam";

async function txtOf(name: string) {
  return (await net.resolver.resolveTxt(name).catch(() => [] as string[][])).map((p) => p.join(""));
}

export async function runChecks(cluster: ClusterInfo | null): Promise<Check[]> {
  const checks: Check[] = [];
  const d = domain();
  const adresAuto = !!cluster?.dnsAutomatic, auto = adresAuto && cluster?.dnsMail !== false;
  const trial = gmailMode() === "naast";
  const bijwerken = { action: "dns:publish", label: "DNS-records bijwerken" }, dnsFix = auto ? bijwerken : undefined;
  const expected = expectedRecords(cluster ?? { ips4: [], ips6: [] });
  const manualFor = (sub: string, type: string) => expected.filter((r) => r.sub === sub && r.type === type).flatMap((r) => r.values.map((v) => ({ name: fqdn(sub), type, value: v })));

  if (!d) {
    checks.push({ id: "domain", group: "Domein", title: "Eigen domein", status: "fail", detail: "Er is nog geen e-mailadres met een eigen domein ingesteld (Mijn cloud → Domein en mail)." });
  } else {
    // MX
    const mx = await net.resolver.resolveMx(d).catch(() => []);
    const mxOk = mx.some((m) => m.exchange.replace(/\.$/, "").toLowerCase() === `mail.${d}`);
    if (trial) {
      checks.push({ id: "dns.mx", group: "Domein", title: "Mail komt bij jou binnen (MX)", status: mxOk ? "warn" : "ok",
        detail: mxOk
          ? `MX wijst al naar mail.${d}, maar de Gmail-koppeling staat nog op 'naast Gmail'. Ben je overgestapt? Zet de koppeling dan op 'Gmail als vangnet'.`
          : "Je mail komt nog bij Google binnen en wordt opgehaald (proefperiode)" });
    } else {
      checks.push({ id: "dns.mx", group: "Domein", title: "Mail komt bij jou binnen (MX)", status: mxOk ? "ok" : "fail",
        detail: mxOk ? `MX wijst naar mail.${d}` : mx.length ? `MX wijst naar ${mx.map((m) => m.exchange).join(", ")}` : NO_MX,
        fix: mxOk ? undefined : dnsFix, manual: mxOk || auto ? undefined : manualFor("", "MX") });
    }

    // A-records
    for (const sub of ["cloud", "mail"]) {
      const have = await net.resolver.resolve4(`${sub}.${d}`).catch(() => [] as string[]);
      const want = cluster?.ips4 ?? [];
      const ok = have.length > 0 && want.every((ip) => have.includes(ip)) && have.every((ip) => !want.length || want.includes(ip));
      checks.push({ id: `dns.a.${sub}`, group: "Domein", title: `${sub}.${d} wijst naar je servers`, status: ok ? "ok" : have.length ? "warn" : "fail",
        detail: have.length ? `Nu: ${have.join(", ")}${want.length && !ok ? ` — verwacht: ${want.join(", ")}` : ""}` : "Bestaat nog niet",
        fix: ok || !adresAuto ? undefined : bijwerken, manual: ok || adresAuto ? undefined : manualFor(sub, "A") });
    }

    // SPF
    const spf = (await txtOf(d)).find((v) => v.startsWith("v=spf1"));
    // Alleen goed als SPF ónze servers toestaat: expliciet a:mail.<domein>, of 'mx' terwijl de MX naar ons wijst.
    const spfOk = !!spf && (spf.includes(`a:mail.${d}`) || (/ mx( |$)/.test(spf) && mxOk));
    if (trial && !spfOk) {
      checks.push({ id: "dns.spf", group: "Mail", title: "Afzender is toegestaan (SPF)", status: "ok",
        detail: `${spf ? spf + " — " : ""}tijdens de proefperiode naast Gmail is dit nog niet nodig. Regel het voordat je overstapt.` });
    } else {
      checks.push({ id: "dns.spf", group: "Mail", title: "Afzender is toegestaan (SPF)", status: spfOk ? "ok" : "fail",
        detail: spf ? spf : NO_SPF, fix: spfOk ? undefined : dnsFix, manual: spfOk || auto ? undefined : manualFor("", "TXT").map((m) => ({ ...m, value: unquote(m.value) })) });
    }

    // DKIM
    const pub = dkimPublic();
    if (!pub) {
      checks.push({ id: "dns.dkim", group: "Mail", title: "Handtekening op je mail (DKIM)", status: "fail", detail: "Nog geen DKIM-sleutel", fix: { action: "dkim:generate", label: "Sleutel maken" } });
    } else {
      const rec = (await txtOf(`${dkimSelector()}._domainkey.${d}`)).find((v) => v.includes("v=DKIM1"));
      const ok = !!rec && rec.replace(/\s/g, "").includes(`p=${pub}`);
      checks.push({ id: "dns.dkim", group: "Mail", title: "Handtekening op je mail (DKIM)", status: ok ? "ok" : "fail",
        detail: ok ? `Sleutel '${dkimSelector()}' staat in DNS` : rec ? "DNS bevat een andere sleutel" : "Sleutel staat nog niet in DNS",
        fix: ok ? undefined : dnsFix, manual: ok || auto ? undefined : manualFor(`${dkimSelector()}._domainkey`, "TXT").map((m) => ({ ...m, value: unquote(m.value) })) });
    }

    // DMARC
    const dmarc = (await txtOf(`_dmarc.${d}`)).find((v) => v.startsWith("v=DMARC1"));
    checks.push({ id: "dns.dmarc", group: "Mail", title: "Beleid tegen vervalsing (DMARC)", status: dmarc ? "ok" : "warn",
      detail: dmarc ?? "Geen DMARC-record", fix: dmarc ? undefined : dnsFix, manual: dmarc || auto ? undefined : manualFor("_dmarc", "TXT").map((m) => ({ ...m, value: unquote(m.value) })) });

    const sts = await stsCheck(d, net.resolver, mxOk, dnsFix); if (sts) checks.push(sts);

    // Reverse DNS
    if (cluster?.ips4.length) {
      const bad: string[] = [];
      for (const ip of cluster.ips4) {
        const names = await net.resolver.reverse(ip).catch(() => [] as string[]);
        if (!names.some((n) => n.replace(/\.$/, "").toLowerCase() === `mail.${d}`)) bad.push(ip);
      }
      checks.push({ id: "dns.ptr", group: "Mail", title: "Servers stellen zich goed voor (reverse DNS)", status: bad.length ? "warn" : "ok",
        detail: bad.length ? `${bad.join(", ")} heeft geen reverse DNS mail.${d}` : "Alle servers kloppen",
        fix: bad.length && cluster.ptrAutomatic ? { action: "ptr:set", label: "Instellen bij aanbieder" } : undefined });
    }

    // Certificaat
    try {
      const days = await net.tlsDaysLeft(`cloud.${d}`);
      checks.push({ id: "tls", group: "Domein", title: "Beveiligde verbinding (HTTPS)", status: days > 14 ? "ok" : "warn", detail: `Certificaat nog ${days} dagen geldig${days <= 14 ? " — wordt normaal automatisch vernieuwd" : ""}` });
    } catch (e) {
      checks.push({ id: "tls", group: "Domein", title: "Beveiligde verbinding (HTTPS)", status: "fail", detail: `cloud.${d} niet bereikbaar via HTTPS: ${(e as Error).message}` });
    }
  }

  // Uitgaande mail
  const relay = mailSettings().relay;
  checks.push({ id: "mail.relay", group: "Mail", title: "Uitgaande mail", status: relay ? "ok" : "warn",
    detail: relay ? `Via ${relay.replace(/\/\/[^@]*@/, "//")}` : "Rechtstreeks verzenden: werkt alleen als poort 25 open is, en verhuizen kost reputatie. Stel een relay in." });

  // Mail van buiten is nooit ingericht (geen MX, SPF, DKIM-sleutel of relay): een keuze, geen storing. Dus geen rood; de regels
  // blijven staan voor wie mail wil aanzetten. Beheert de cloud de DNS zelf, dan horen ze er te zijn en blijft het een probleem.
  // Een sleutel die alvast klaarligt (mailklaar) telt niet zolang mail naar buiten dicht is.
  const by = (id: string) => checks.find((c) => c.id === id), nietIngericht = !dkimPublic() || (getSetting("mail_out") ?? (relay ? "on" : "off")) !== "on";
  if (d && !auto && !trial && !relay && nietIngericht && by("dns.mx")?.detail === NO_MX && by("dns.spf")?.detail === NO_SPF) {
    for (const id of ["dns.mx", "dns.spf", "dns.dkim", "dns.dmarc", "dns.ptr", "mail.relay"]) {
      const c = by(id);
      if (c && c.status !== "ok") { c.status = "skip"; c.detail = "Mail van en naar buiten staat nog uit. Dit is pas nodig als je die aanzet."; }
    }
  }

  // Naast Gmail komt en gaat mail nog via Google: ook dan is ontbrekende inrichting geen storing.
  if (d && !auto && trial && (!relay || getSetting("gmail_send") === "1") && nietIngericht && by("dns.mx")?.status === "ok") {
    for (const id of ["dns.dkim", "dns.dmarc", "dns.ptr", "mail.relay"]) {
      const c = by(id);
      if (c && c.status !== "ok") { c.status = "skip"; c.detail = "Zolang je Eigen Cloud naast Gmail gebruikt, is dit nog niet nodig. Regel het voordat je overstapt."; delete c.fix; delete c.manual; }
    }
  }

  // Gmail-koppeling
  const gmail = gmailCheck();
  if (gmail) checks.push(gmail);
  const kopie = kopieCheck();
  if (kopie) checks.push(kopie);

  // Meldingen
  checks.push(bereikCheck());

  // Schijf
  try {
    const st = fs.statfsSync(config.dataDir);
    checks.push(schijfCheck("disk", "Vrije schijfruimte", { totaal: st.blocks * st.bsize, vrij: st.bavail * st.bsize, vult: vult(), nood: noodNu(config.dataDir) }));
  } catch { /* niet ondersteund */ }
  for (const s of cluster?.schijven ?? []) checks.push(schijfCheck(`disk.${s.id}`, `Vrije schijfruimte op ${s.naam}`, s));
  checks.push(...noodChecks(noodNu(config.dataDir), cluster?.schijven ?? []));
  checks.push(...bewakingControles());

  const straks = straksCheck(cluster?.straks); if (straks) checks.push(straks);
  if (!cluster) {
    checks.push({ id: "backup", group: "Back-up", title: "Back-ups buiten deze server", status: "warn", detail: "Deze server draait los. Zet in Beheer opslag klaar, dan krijg je vanzelf back-ups en werkt de tijdmachine." });
    return checks;
  }

  // Back-up
  const snapOk = cluster.snapshotAgeH !== null && cluster.snapshotAgeH < cluster.snapshotEveryH * 2;
  checks.push({ id: "backup.snapshot", group: "Back-up", title: "Recente volledige back-up", status: snapOk ? "ok" : "warn",
    detail: cluster.snapshotAgeH === null ? "Nog geen snapshot" : `${cluster.snapshotAgeH < 1 ? "minder dan een uur" : Math.round(cluster.snapshotAgeH) + " uur"} geleden`,
    fix: snapOk ? undefined : { action: "snapshot:run", label: "Nu maken" } });
  for (const s of cluster.stores) {
    const ok = s.lag !== null && s.lag < 200;
    checks.push({ id: `backup.store.${s.name}`, group: "Back-up", title: `Opslag ${s.name}${s.purpose === "backup" ? " (back-up)" : ""}`, status: s.lag === null ? "fail" : ok ? "ok" : "warn",
      detail: s.lag === null ? "Onbereikbaar of nog niet gecontroleerd" : s.lag === 0 ? "Helemaal bij" : ok ? `${s.lag} wijzigingen achter` : `${s.lag.toLocaleString("nl-NL")} wijzigingen achter. ${s.fout ? WAAROM[s.fout] : s.traag ? "Deze opslag is nu traag. Je andere back-ups hebben daar geen last van." : "Je cloud haalt dit nu in."}` });
  }
  const countries = new Set(cluster.stores.map((s) => s.country).filter(Boolean));
  const hasBackup = cluster.stores.some((s) => s.purpose === "backup");
  const bewust = !!cluster.eenBackup && cluster.stores.length === 1;
  const spreadOk = cluster.stores.length >= 2 && countries.size >= 2 && hasBackup;
  checks.push({ id: "backup.spread", group: "Back-up", title: "Back-ups verspreid", status: spreadOk || bewust ? "ok" : "warn",
    detail: spreadOk ? `${cluster.stores.length} opslagplaatsen in ${countries.size} landen, waarvan ${cluster.stores.filter((s) => s.purpose === "backup").length} onveranderbare back-up` : bewust ? "Je koos in je profiel voor één back-up. Raakt die kwijt, dan staat alles alleen nog op je server." : "Aanbevolen: minstens 2 opslagplaatsen in 2 landen, waarvan één alleen voor back-ups" });
  const drillAge = cluster.lastDrill ? (Date.now() - cluster.lastDrill.ts) / 864e5 : null;
  if (cluster.recovery) {
    const r = cluster.recovery, age = r.oldestPendingAt ? Date.now() - r.oldestPendingAt : 0;
    checks.push({ id: "backup.files", group: "Back-up", title: "Bestanden naar de opslag", status: age > 30 * 60_000 ? "warn" : "ok",
      detail: !r.pendingBlobs ? "Alles staat in je opslag. Elk nieuw bestand krijgt meteen een tweede plek, zodat het er nog is als een server uitvalt."
        : r.alleenHier ? `${r.pendingBlobs} bestanden wachten, de oudste ${Math.floor(age / 60_000)} minuten. Daarvan staan er ${r.alleenHier} nog maar op één server; die gaan voor.`
        : `${r.pendingBlobs} bestanden wachten, de oudste ${Math.floor(age / 60_000)} minuten. Ze staan al wel op een tweede plek.` });
    if (r.kwijt) checks.push({ id: "backup.kwijt", group: "Back-up", title: "Bestanden die je cloud niet meer kan vinden", status: "fail",
      detail: `Op geen enkele server en in geen enkele back-up: ${r.kwijt.wat}. Je cloud blijft zoeken. Gooi geen oude schijf of oude server weg voordat dit is opgelost.` });
  }
  const thuis = thuisCheck(); if (thuis) checks.push(thuis);
  checks.push(...kastjeChecks());
  const opTelefoon = telefoonKopieCheck(); if (opTelefoon) checks.push(opTelefoon);
  const svc = clusterService(), programma = svc?.db ? programmaCheck(svc) : null; if (programma) checks.push(programma);
  const drillToen = Math.round(drillAge! * 24) < 24 ? "vandaag" : `${Math.round(drillAge!)} dagen geleden`;
  const drillOk = !!cluster.lastDrill?.ok && drillAge! < cluster.drillEveryDays * 2;
  checks.push({ id: "backup.drill", group: "Back-up", title: "Herstel getest (brandoefening)", status: cluster.lastDrill && !cluster.lastDrill.ok && !cluster.lastDrill.leeg ? "fail" : drillOk ? "ok" : "warn",
    detail: cluster.lastDrill ? cluster.lastDrill.ok ? `Geslaagd — ${drillToen}` : cluster.lastDrill.leeg ? "Je cloud was bij de laatste test nog leeg. Er viel niets terug te halen, dus dat bewijst nog niets." : `Mislukt — ${drillToen}. Wat er misging, staat bij Back-uptests.` : "Nog nooit getest",
    fix: drillOk ? undefined : { action: "drill:run", label: "Nu testen" } });

  // Servers
  const nodesOk = cluster.dataReady >= cluster.wantData && cluster.witnessReady >= cluster.wantWitness && !cluster.unreachable.length;
  checks.push({ id: "cluster.nodes", group: "Servers", title: "Genoeg servers actief", status: nodesOk ? ((cluster.telefoon && !cluster.telefoon.stemt && cluster.telefoon.stilH >= 24) || (cluster.opslagstem && !cluster.opslagstem.stemt && cluster.opslagstem.stilH >= 1) ? "warn" : "ok") : cluster.dataReady >= 1 ? "warn" : "fail",
    detail: serversZin(cluster, nodesOk) });
  if (cluster.oude?.length) checks.push({ id: "cluster.oude", group: "Servers", title: "Oude servers van voor de storing", status: "warn",
    detail: `Bij ${cluster.oude.join(" en ")} staat nog een server van voor de storing. Hij doet niets meer, maar kan nog geld kosten. Mis je niets, haal hem dan weg bij Mijn cloud, Servers en aanbieders, Alle onderdelen.` });
  const lang = cluster.lang?.[0];
  if (lang) { const min = Math.round((Date.now() - lang.sinds) / 60_000), duur = min < 120 ? `${min} minuten` : `${Math.round(min / 60)} uur`;
    checks.push({ id: "cluster.lang", group: "Servers", title: "Een taak duurt lang", status: "warn", detail: `${lang.titel}: al ${duur} bezig. De rest van je cloud gaat gewoon door.` }); }
  const fw = (cluster.firewall ?? []).filter((x) => x !== null);
  if (fw.length) {
    const open = fw.includes("open"), fout = fw.includes("fout");
    checks.push({ id: "firewall", group: "Servers", title: "Firewall bij de aanbieder", status: open || fout ? "warn" : "ok",
      detail: open ? "Staat met opzet open. De firewall op de server zelf werkt wel."
        : fout ? "Kon niet worden ingesteld; je cloud probeert het elk uur opnieuw. De firewall op de server zelf werkt wel."
        : fw.includes("proef") ? "Je aanbieder houdt hem tijdens de proefperiode zelf dicht. Daarna neemt je cloud dat over."
        : "Alleen web, mail en verkeer tussen je servers komt erdoor" });
  }
  const u = cluster.update;
  if (u) {
    const base = { id: "software", group: "Servers" as const, title: "Software bijgewerkt" };
    if (u.failed?.backup) checks.push({ ...base, status: "warn", detail: `Teruggaan naar versie ${u.failed.version} is gestopt, want de back-up vooraf lukte niet. Bij Servers kan het ook zonder.` });
    else if (u.failed?.terug) checks.push({ ...base, status: "warn", detail: `Teruggaan naar versie ${u.failed.version} lukte niet op ${u.failed.node} (${u.failed.error}).`, ...(u.available ? { fix: { action: "update:run", label: "Nu bijwerken" } } : {}) });
    else if (u.failed?.proef) checks.push({ ...base, status: "warn", detail: `Het proefdraaien van versie ${u.failed.version} is gestopt: ${u.failed.error}. Je cloud draait gewoon door op de vorige versie.`, fix: { action: "update:run", label: "Opnieuw proberen" } });
    else if (u.failed) checks.push({ ...base, status: "warn", detail: `Bijwerken naar ${u.failed.version} lukte niet op ${u.failed.node} (${u.failed.error}); de vorige versie draait gewoon door.`, fix: { action: "update:run", label: "Opnieuw proberen" } });
    else if (u.running) checks.push({ ...base, status: "ok", detail: u.proef ? `Versie ${u.naar} draait proef op ${u.proef.op}, tot ${new Date(u.proef.tot).toLocaleString("nl-NL", { weekday: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" })}. Daarna is ${u.proef.van} aan de beurt` : u.terug ? `Gaat nu terug naar versie ${u.naar}` : `Wordt nu bijgewerkt naar ${u.naar ?? u.available ?? "de nieuwste versie"}` });
    else if (u.teruggegaan) checks.push({ ...base, status: "ok", detail: `Je ging terug naar versie ${u.current}. Automatisch bijwerken wacht nog.`, ...(u.available ? { fix: { action: "update:run", label: "Nu bijwerken" } } : {}) });
    else if (u.available) checks.push({ ...base, status: u.mode === "auto" ? "ok" : "warn", detail: `Versie ${u.available} is beschikbaar${u.mode === "auto" ? `; ${u.komt && u.komt.om - Date.now() > 10 * 60_000 ? `versie ${u.komt.version} komt vanzelf ${new Date(u.komt.om).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" })}` : "wordt vanzelf geïnstalleerd, binnen een paar minuten"}` : ""}`, fix: { action: "update:run", label: "Nu bijwerken" } });
    else if (u.checkError && u.mode !== "uit") checks.push({ ...base, status: "warn", detail: `Kon niet kijken of er een nieuwe versie is: ${u.checkError}` });
    else if (u.echt?.onecht && u.mode !== "uit") checks.push({ ...base, status: "ok", detail: `Je cloud draait versie ${u.current}. Versie ${u.echt.onecht.version} is tegengehouden.` });
    else checks.push({ ...base, status: "ok", detail: u.mode === "uit" ? `Automatisch bijwerken staat uit${u.current ? `. Je cloud draait versie ${u.current}` : ""}` : u.rustig ? `Je cloud draait versie ${u.current}. Een nieuwe versie komt vanzelf zodra die een week goed draait.` : `Je cloud draait de nieuwste versie${u.current ? `, ${u.current}` : ""}` });
    const e = u.echt, echt = { id: "echtheid", group: "Servers" as const, title: "Alleen echte versies" };
    if (e?.onecht) checks.push({ ...echt, status: "warn", detail: `Versie ${e.onecht.version} is niet geïnstalleerd. ${e.onecht.waarom}. Je cloud draait gewoon door. Bij Software staat wat je kunt doen.` });
    else if (e && e.van > 0 && e.na === e.van) checks.push({ ...echt, status: "ok", detail: e.van === 1 ? "Je server draait een versie die echt van Eigen Cloud is" : "Al je servers draaien een versie die echt van Eigen Cloud is" });
  }
  checks.push(...(cluster.costs ?? []));
  if (cluster.kastje) kastjeControles(checks, cluster.stores.length, !cluster.lastDrill || !!cluster.lastDrill.leeg);
  return checks;
}

/** "Mail kopiëren" uit andere postvakken: let op als het bij een postvak al langer dan een uur niet lukt. */
export function kopieCheck(now = Date.now()): Check | null {
  const on = bronnen().filter((b) => b.on);
  if (!on.length) return null;
  const base = { id: "mailkopie", group: "Mail" as const, title: "Mail kopiëren uit andere postvakken" };
  const stuck = on.map((b) => ({ b, s: stand(b.id) })).filter(({ s }) => s.error && (s.loginAgain || now - (s.lastOk ?? 0) > 3600_000));
  return stuck.length ? { ...base, status: "warn", detail: stuck.map(({ b, s }) => `${b.address}: ${s.error}`).join(" · ") } : { ...base, status: "ok", detail: `${on.length === 1 ? "Eén postvak wordt" : `${on.length} postvakken worden`} gekopieerd` };
}

/** "Gmail-koppeling": in orde als de laatste ronde in het afgelopen kwartier slaagde. */
export function gmailCheck(now = Date.now()): Check | null {
  const mode = gmailMode();
  if (mode === "uit") return null;
  let st: { lastRun?: number; lastOk?: number; error?: string | null } = {};
  try { st = JSON.parse(getSetting("gmail_status") ?? "{}"); } catch { /* leeg */ }
  const base = { id: "gmail", group: "Mail" as const, title: "Gmail-koppeling" };
  const what = mode === "naast" ? "Mail uit Gmail wordt opgehaald" : "Nieuwe mail wordt naar Gmail gekopieerd";
  if (!st.lastRun) return { ...base, status: "warn", detail: "Nog niet gestart. Dat gebeurt binnen een minuut na het opslaan." };
  const ago = st.lastOk ? now - st.lastOk : Infinity;
  const time = st.lastOk ? new Date(st.lastOk).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }) : null;
  if (ago < 15 * 60_000 && !st.error) return { ...base, status: "ok", detail: `${what} · laatst gelukt om ${time}` };
  const err = st.error ? ` — ${st.error}` : "";
  return { ...base, status: ago < 60 * 60_000 ? "warn" : "fail",
    detail: st.lastOk ? `Laatst gelukt om ${time}${err}` : `Nog niet gelukt${err}` };
}

// ───────── Overzicht, automatisch herstel en meldingen ─────────

export function summarize(checks: Check[]) {
  const fail = checks.filter((c) => c.status === "fail").length;
  const warn = checks.filter((c) => c.status === "warn").length;
  return { fail, warn, ok: checks.filter((c) => c.status === "ok").length, level: fail ? "fail" : warn ? "warn" : "ok" };
}

/** Een reserve met een volle schijf kan het niet overnemen. Daarom kijken we naar elke server, niet alleen naar die nu het werk doet. */
export function schijfCheck(id: string, title: string, r: { totaal: number; vrij: number; vult?: Vult; nood?: Nood }): Check {
  const deel = r.vrij / r.totaal, gb = (r.vrij / 1e9).toFixed(1).replace(".", ","), procent = Math.round(deel * 100), door = deel < 0.2 ? waardoor(r.vult) : "";
  const vol = deel < 0.1, vast = vastgelopen(r.nood, r.vrij);
  if (vast) return { id, group: "Servers", title, status: vol ? "fail" : "warn", detail: [`Nog ${gb} GB vrij (${procent}%). ${noodVast(vast)}`, door].filter(Boolean).join(" ") };
  const detail = vol
    ? door ? `Nog ${gb} GB vrij (${procent}%). Je cloud ruimt zelf op wat veilig weg kan. Blijft dit zo, neem dan een grotere server. ${door}` : `Nog ${gb} GB vrij (${procent}%). Je cloud ruimt zelf op wat veilig weg kan. Blijft dit zo, neem dan een grotere server.`
    : door ? `Nog ${gb} GB vrij (${procent}%). ${door}` : `${gb} GB vrij (${procent}%)`;
  return { id, group: "Servers", title, status: vol ? "fail" : deel < 0.2 ? "warn" : "ok", detail };
}

export function isMailNoticeDue(prev: Record<string, Status>, now: Check[]) {
  const worse = now.filter((c) => (c.status === "fail" || c.status === "warn") && prev[c.id] !== c.status && prev[c.id] !== "fail");
  const fixed = now.filter((c) => c.status === "ok" && (prev[c.id] === "fail" || prev[c.id] === "warn"));
  return { worse, fixed };
}

export function noticeText(worse: Check[], fixed: Check[], url: string | null) {
  const lines = [
    worse.length ? `${worse.length} ${worse.length === 1 ? "ding vraagt" : "dingen vragen"} aandacht:\n` : "",
    ...worse.map((c) => `  ${c.status === "fail" ? "✕" : "!"} ${c.title}\n    ${c.detail}`),
    fixed.length ? `\nWeer in orde:\n` : "",
    ...fixed.map((c) => `  ✓ ${c.title}`),
    url ? `\nBekijk en repareer: ${url}/#instellingen` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** Laatste uitkomst bewaren (gerepliceerd), zodat elke node hem kan tonen en we veranderingen zien. */
export function rememberHealth(checks: Check[]) {
  setSetting("health_last", JSON.stringify(Object.fromEntries(checks.map((c) => [c.id, c.status]))));
  setSetting("health_checked_at", String(Date.now()));
}
export function previousHealth(): Record<string, Status> {
  try { return JSON.parse(getSetting("health_last") ?? "{}"); } catch { return {}; }
}

/** Hoeveel servers er meedoen, wat er nog bij hoort te komen en of een ander het kan overnemen: bij elke indeling klopt de zin. */
function serversZin(c: ClusterInfo, ok: boolean): string {
  const zin = [c.dataReady < c.wantData ? `${c.dataReady} van de ${c.wantData} servers met je gegevens` : c.dataReady === 1 ? "1 server met je gegevens" : `${c.dataReady} servers met je gegevens`];
  if (c.witnessReady < c.wantWitness) zin.push(c.witnessReady ? `${c.witnessReady} van de ${c.wantWitness} scheidsrechters` : "nog geen scheidsrechter");
  else if (c.witnessReady) zin.push(c.witnessReady === 1 ? "1 scheidsrechter erbij" : `${c.witnessReady} scheidsrechters erbij`);
  else if (c.opslagstem?.stemt) zin.push("je opslag beslist mee");
  else if (c.telefoon?.stemt) zin.push("je telefoon beslist mee");
  if (c.unreachable.length) zin.push(`${c.unreachable.join(", ")} antwoordt nu niet`);
  if (!ok) { if (c.autoHeal) zin.push("Je cloud herstelt dit zelf"); }
  else if (c.opslagstem) { if (!c.opslagstem.stemt) zin.push("Je opslag kan nu niet meebeslissen. Zolang neemt je reserve het niet vanzelf over"); }
  else if (c.telefoon) { if (!c.telefoon.stemt) zin.push("Je telefoon is nu niet bereikbaar. Zolang neemt je reserve het niet vanzelf over"); }
  else if (c.dataReady > 1 && !neemtOver([...Array(c.dataReady).fill({ kind: "data" }), ...Array(c.witnessReady).fill({ kind: "witness" })])) zin.push("Zonder scheidsrechter neemt je reserve het niet vanzelf over");
  return zin.join(" · ");
}
