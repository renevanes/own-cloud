/** De ronde langs de gezondheid: controleren, veilige dingen zelf repareren, melden, en de stand naar de aanbieder. */
import * as health from "../../health.js";
import { lastSeq } from "../changelog.js";
import { voorkeur } from "../profiel.js";
import * as updates from "../updates.js";
import { oudeStaanBij } from "../oudeservers.js";
import { place } from "../places.js";
import { dienstAdres } from "../dienstadres.js";
import { kostenControles, kostenRonde, overzicht } from "../../kosten.js";
import { firewalls, protectable } from "../firewall.js";
import { domain } from "../../adres.js";
import { createJob } from "../jobs.js";
import { ritme, volledigeProef } from "../backupdoelen.js";
import { testNu } from "../backupronde.js";
import { laatsteTest } from "../testuitslag.js";
import { request } from "../../verkeer.js";
import { VERSION } from "../../version.js";
import { ips } from "./dns.js";
import { telefoonGezond } from "../telefoon/leden.js";
import { opKastje } from "../../kastje/host.js";
import { opslagGezond } from "../../zekerheid/meebeslist.js";
import type { ClusterService } from "../service.js";

export function healthInfo(cluster: ClusterService): health.ClusterInfo {
  const pol = cluster.policy();
  const db = cluster.db!;
  const ready = cluster.nodes("status = 'ready'");
  const last = lastSeq(db);
  const drill = laatsteTest(db), { mis, laatst } = volledigeProef(cluster);
  const peers = cluster.raft.peers;
  return {
    ...(cluster.cfg.dns.length ? cluster.dnsAdressen() : ips(cluster)),
    dnsAutomatic: cluster.cfg.dns.length > 0,
    dnsMail: cluster.cfg.dns.some((d) => !d.alleenAdressen),
    ptrAutomatic: ready.some((n) => n.provider !== "manual" && !!cluster.cfg.providers[n.provider] && !!cluster.provider(n.provider).setPtr),
    snapshotAgeH: cluster.lastSnapshotAt ? (Date.now() - cluster.lastSnapshotAt) / 3600e3 : null,
    snapshotEveryH: pol.snapshotEveryHours,
    stores: cluster.stores.map((s) => ({ name: s.name, country: s.config.country, purpose: s.purpose, lag: cluster.storeProgress.has(s.name) ? Math.max(0, last - cluster.storeProgress.get(s.name)!) : null, fout: cluster.storeFout.get(s.name) ?? null, traag: cluster.doorloop.los().some((x) => x.naam === `opslag:${s.name}`) })),
    lang: cluster.doorloop.los().filter((s) => Date.now() - s.sinds > 30 * 60_000).map((s) => ({ titel: s.titel, sinds: s.sinds })),
    // Een plek per keer: staat er één op mislukt, dan zegt een geslaagde proef van een andere daar niets over.
    lastDrill: mis.length ? { ts: Math.max(...mis.map((p) => p.laatst!.at)), ok: false, message: drill!.message } : laatst ? { ts: laatst, ok: true, message: "" } : drill ? { ts: drill.ts, ok: false, leeg: drill.oordeel === "leeg", message: drill.message } : null,
    recovery: cluster.recoveryInfo(),
    drillEveryDays: ritme(cluster, "terug"),
    kastje: opKastje(),
    eenBackup: voorkeur(cluster)?.kopie === 0,
    oude: oudeStaanBij(cluster),
    dataReady: ready.filter((n) => n.kind === "data").length,
    witnessReady: ready.filter((n) => n.kind === "witness").length,
    ...(() => { const opslagstem = opslagGezond(cluster); return { opslagstem, telefoon: opslagstem ? null : telefoonGezond(cluster) }; })(),
    wantData: pol.minDataNodes,
    wantWitness: pol.witnesses,
    autoHeal: pol.autoHeal,
    straks: (() => { const data = ready.filter((n) => n.kind === "data"), zelf = data.find((n) => n.id === cluster.self.id); return { hier: zelf && place(zelf), anderen: data.filter((n) => n !== zelf).flatMap((n) => { const i = updates.nodeInfos(cluster)[n.id]; return i?.ruimte ? [{ id: n.id, naam: place(n), ...i.ruimte, vult: i.vult }] : []; }) }; })(),
    update: (() => { const u = updates.updateSummary(cluster); return { current: u.current, window: u.window, komt: u.komt, available: u.available, mode: u.mode, rustig: u.rustig, failed: u.failed?.version ? u.failed : null, running: !!u.running, proef: u.running?.proef ?? null, naar: u.running?.version ?? null, terug: !!u.running?.terug, teruggegaan: u.teruggegaan, checkError: u.checkError, echt: u.echt.eigen ? null : { onecht: u.echt.onecht, na: Object.values(u.nodes).filter((n) => n.echt && n.echt.door !== "toch").length, van: Object.keys(u.nodes).length } }; })(),
    unreachable: ready.filter((n) => n.id !== cluster.self.id && Date.now() - (peers.get(n.id)?.lastContact ?? 0) > 30_000 && Date.now() - (cluster.raft.status().leaderSince ?? 0) > 30_000).map((n) => place(n)),
    schijven: ready.filter((n) => n.id !== cluster.self.id).flatMap((n) => { const i = updates.nodeInfos(cluster)[n.id], r = i?.ruimte; return r ? [{ id: n.id, naam: place(n), ...r, vult: i.vult, nood: i.nood }] : []; }),
    costs: cluster.costs ? kostenControles(overzicht(cluster.costs)) : [],
    firewall: (() => { const f = firewalls(cluster); return protectable(cluster).map((n) => f[n.id]?.state ?? null); })(),
  };
}

export async function healthFix(cluster: ClusterService, action: string, vanzelf = false) {
  switch (action) {
    case "dkim:generate":
      health.generateDkim();
      cluster.dnsDirty = true;
      await cluster.syncDns();
      return "DKIM-sleutel gemaakt en gepubliceerd";
    case "dns:publish":
      cluster.dnsDirty = true;
      await cluster.syncDns(!vanzelf || cluster.dnsGezet.magAllesWeer());
      return cluster.dnsDirty ? "Niet alle records konden worden bijgewerkt" : "DNS-records bijgewerkt";
    case "ptr:set": {
      let n = 0;
      for (const node of cluster.nodes("status = 'ready' AND kind = 'data'")) {
        if (node.provider === "manual" || !node.server_id) continue;
        const p = cluster.provider(node.provider);
        if (p.setPtr) { await p.setPtr({ serverId: node.server_id, ipv4: node.ipv4 ?? undefined, ipv6: node.ipv6 ?? undefined }, `mail.${domain()}`); n++; }
      }
      return `Reverse DNS ingesteld voor ${n} server(s)`;
    }
    case "update:run": {
      const rel = updates.updateAvailable(cluster);
      if (!rel) return "Alle servers zijn al bijgewerkt";
      if (!updates.openUpdateJob(cluster)) { cluster.setSettingRaw("update_failed", ""); createJob(cluster, "update", { version: rel.version, image: rel.image, caddyImage: rel.caddyImage ?? null }); }
      return `Je servers worden bijgewerkt naar versie ${rel.version}`;
    }
    case "drill:run": testNu(cluster, "terug"); return "Brandoefening gestart";
    case "snapshot:run": createJob(cluster, "snapshot", {}); return "Back-up gestart";
    default: throw new Error("Onbekende reparatie");
  }
}

/** Elk kwartier op de leider: controleren, veilige dingen zelf repareren, melden bij veranderingen. */
export async function healthRound(cluster: ClusterService) {
  await cluster.refreshCosts().then((stand) => kostenRonde(stand)).catch((e) => console.error("kosten:", (e as Error).message));
  let checks = await health.runChecks(cluster.healthInfo());
  const auto: string[] = [];
  const info = cluster.healthInfo();
  if (info.dnsAutomatic) {
    if (info.dnsMail && checks.some((c) => c.id === "dns.dkim" && c.fix?.action === "dkim:generate")) auto.push("dkim:generate");
    else if (checks.some((c) => c.fix?.action === "dns:publish")) auto.push("dns:publish");
  }
  if (checks.some((c) => c.fix?.action === "ptr:set")) auto.push("ptr:set");
  for (const a of auto) {
    try { cluster.event("health", `Automatisch hersteld: ${await cluster.healthFix(a, true)}`); } catch (e) { cluster.event("health", `Automatisch herstel ${a} mislukt: ${(e as Error).message}`, "warn"); }
  }
  if (auto.length) checks = await health.runChecks(cluster.healthInfo());
  const prev = health.previousHealth();
  const { worse, fixed } = health.isMailNoticeDue(prev, checks);
  health.rememberHealth(checks);
  (await import("../../meldingen/rondes.js")).meldGezondheid(prev, checks);
  const to = cluster.getSetting("alert_email");
  if (to && (worse.length || fixed.length) && Object.keys(prev).length) {
    const url = cluster.cfg.domain ? `https://cloud.${cluster.cfg.domain}` : null;
    const subject = worse.length ? `Eigen Cloud: ${worse.length} ${worse.length === 1 ? "ding vraagt" : "dingen vragen"} aandacht` : "Eigen Cloud: alles weer in orde";
    try {
      const { sendNotice } = await import("../../mail/send.js");
      await sendNotice(to, subject, health.noticeText(worse, fixed, url));
      cluster.event("notice", `Melding gestuurd naar ${to}: ${subject}`);
    } catch (e) {
      cluster.event("notice", `Melding sturen mislukt: ${(e as Error).message}`, "warn");
    }
  }
  await cluster.reportToDienst(checks).catch((e) => console.error("dienst-melding:", (e as Error).message));
  if (cluster.due("gebruikscijfers", 6 * 3600e3)) await stuurCijfers(cluster).catch((e) => console.error("gebruikscijfers:", (e as Error).message));
  return checks;
}

/** Welke functies gebruikt worden, van wie dat zelf aanzette: één optelling per afgelopen maand (src/cijfers). */
export async function stuurCijfers(cluster: ClusterService) {
  const r = dienst(cluster), { verstuurVerslag } = await import("../../cijfers/index.js");
  await verstuurVerslag(r && (async (v) => {
    const res = await request(`${r.url}/v1/orders/${r.orderId}/gebruik`, { method: "POST", headers: { "content-type": "application/json", authorization: `Token ${r.token}` }, body: JSON.stringify(v), headersTimeout: 15_000, bodyTimeout: 15_000 });
    await res.body.dump(); return res.statusCode;
  }));
}

/** Bij welke aanbieder deze cloud hoort, en met welke toegang. */
export const dienst = (cluster: ClusterService) => dienstAdres(cluster.getSetting("dienst_report"));

/**
 * Abonnement bij een aanbieder: technische gezondheid melden (versie, problemen, opslaggebruik, aantal gebruikers,
 * servers). Nooit inhoud. De aanbieder ziet zo een storing, en zijn klant krijgt er een bericht over.
 */
export async function reportToDienst(cluster: ClusterService, checks: health.Check[]) {
  const regels = await import("../../beleid/dienst.js"), { onthoudKnop } = await import("../../koppelingen/viadienst.js"), { onthoudMicrosoft } = await import("../../bedrijfover/viadienst.js"), r = dienst(cluster);
  if (!r) { if (!cluster.getSetting("dienst_report")) { regels.wisRegels(); onthoudKnop(null); onthoudMicrosoft(null); } return; }
  const { countUsers, storageUsage } = await import("../../users.js");
  let storageUsedBytes = 0;
  for (const u of storageUsage().values()) storageUsedBytes += u.total;
  const bad = checks.filter((c) => c.status === "fail");
  const body = {
    version: VERSION(), healthy: bad.length === 0, problems: bad.map((c) => c.title).slice(0, 20), storageUsedBytes, users: countUsers(),
    nodes: cluster.nodes().map((n) => ({ id: n.id, region: n.region, status: n.status })),
    recovery: cluster.recoveryInfo(), kent: regels.kent(),
  };
  const res = await request(`${r.url}/v1/orders/${r.orderId}/health`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Token ${r.token}` }, body: JSON.stringify(body), headersTimeout: 15_000, bodyTimeout: 15_000,
  });
  const antwoord = await res.body.json().catch(() => null);
  if (res.statusCode >= 300) throw new Error(`aanbieder antwoordt ${res.statusCode}`);
  regels.pasToe(antwoord); onthoudKnop(antwoord); onthoudMicrosoft(antwoord);
}
