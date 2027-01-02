/** Wat er in de draaiende cloud verandert als je bij een aanbieder een ander pakket kiest, of na opschorten weer verdergaat. */
import { adminProof, clusterStatus, sendJob } from "../cluster/admin.js";
import { keysFor } from "../cluster/config.js";
import { rpc } from "../cluster/transport.js";
import { DIENST_URL } from "./extras.js";
import { pushAdminConfig } from "./gelijk.js";
import { bekend } from "./overzicht.js";
import type { AdminConfig } from "./vault.js";

interface Server { id: string; kind: "data" | "witness"; status: string; provider: string; region: string; isLeader?: boolean }

/** Heeft de opslag laten zien dat hij mee kan beslissen? Je cloud test dat zodra de keuze aankomt; dat duurt meestal een paar tellen. */
async function opslagKan(c: AdminConfig, url: string, keren: number) {
  for (let i = 0; i < keren; i++) {
    if ((await rpc<{ opslagKlaar?: boolean }>(keysFor(c).cluster, url, { type: "clusterSummary" }, 5000).catch(() => null))?.opslagKlaar) return true;
    await new Promise((r) => setTimeout(r, 5000));
  }
  return false;
}

/**
 * Het aantal servers van het nieuwe pakket. Meer servers bouwt je cloud zelf bij; servers die er te veel zijn, gaan er hier uit, want
 * anders blijven ze draaien zonder dat iemand het ziet. Een server gaat pas weg als alles ook ergens anders staat (jobs.ts, `remove`).
 * Nooit de leider, en eerst een plek die niet in het nieuwe pakket zit. Lukt het nu niet, dan de volgende keer dat je het abonnement opent.
 * Klaar is het pas als de cloud zei welke servers er zijn én elke opdracht aannam: anders blijft er een staan en geld kosten.
 */
export async function pasServersAan(c: AdminConfig, wachten = 12) {
  const d = c.console.dienst;
  if (!c.console.done || !d?.serversAanpassen) return;
  const st = await clusterStatus(c, bekend(c));
  if (!st.leaderUrl) return;
  // Eerst de nieuwe plekken, dan pas het nieuwe aantal: anders komt een server erbij op een plek van het oude pakket.
  if (!(await pushAdminConfig(c, DIENST_URL(), st.leaderUrl))) return;
  const policy = { minDataNodes: c.policy.minDataNodes, witnesses: c.policy.witnesses };
  if (!(await rpc<{ ok: boolean }>(keysFor(c).cluster, st.leaderUrl, { type: "setPolicy", policy, proof: adminProof(c.masterKey!, policy) }, 5000)).ok) return;
  if (!st.live?.nodes) return; // geen antwoord, of hij is net geen hoofdserver meer
  const servers = (st.live.nodes as Server[]).filter((n) => ["provisioning", "syncing", "ready"].includes(n.status));
  // Een opdracht van de vorige keer die nog loopt: eerst afwachten, anders gaat er een te veel weg.
  const bezigMet = ((st.live.jobs ?? []) as { type: string; status: string }[]).some((j) => ["spawn", "move", "remove"].includes(j.type) && ["pending", "running"].includes(j.status));
  const past = (n: Server) => c.policy.placement.some((p) => p.kind === n.kind && p.provider === n.provider && p.region === n.region);
  for (const [kind, nodig] of [["data", policy.minDataNodes], ["witness", policy.witnesses]] as const) {
    const van = servers.filter((n) => n.kind === kind), over = van.length - nodig;
    if (over <= 0) continue;
    if (bezigMet || van.some((n) => n.status !== "ready")) return; // eerst afwachten wat er nog in aanbouw is
    if (kind === "witness" && c.console.opslagBeslist && !(await opslagKan(c, st.leaderUrl, wachten))) return; // eerst weten dat je opslag het overneemt
    for (const n of van.filter((x) => !x.isLeader).sort((a, b) => Number(past(a)) - Number(past(b))).slice(0, over)) if (!(await sendJob(c, st.leaderUrl, "remove", { nodeId: n.id })).ok) return;
  }
  delete d.serversAanpassen;
}

/**
 * Na opschorten heeft de cloud een nieuwe sleutel: het pakket opnieuw overnemen (`haal`) en doorgeven aan de draaiende cloud. Pas klaar als
 * die hem heeft; anders de volgende keer opnieuw. Een DNS-aanbieder die je er zelf bij zette, blijft staan.
 */
export async function geefToegangDoor(c: AdminConfig, toegang: number, haal: () => Promise<unknown>) {
  const eigen = c.dns.filter((d) => d.name !== "dienst");
  await haal();
  c.dns = [...c.dns.filter((d) => d.name === "dienst"), ...eigen];
  if (c.console.done && !(await pushAdminConfig(c, DIENST_URL()))) return;
  c.console.dienst = { ...c.console.dienst, toegang };
}

let bezig = false;
/** Wat nog moet gebeuren sinds de vorige keer, op de achtergrond en nooit twee tegelijk. */
export function werkPakketBij(c: AdminConfig, b: { status: string; toegang?: number }, haal: () => Promise<unknown>, bewaar: () => void) {
  const d = c.console.dienst, toegang = b.toegang && d?.applied && b.toegang !== d.toegang && ["ready", "payment_problem"].includes(b.status) ? b.toegang : null;
  if (bezig || !(toegang || d?.serversAanpassen)) return;
  bezig = true;
  void (async () => {
    if (toegang) await geefToegangDoor(c, toegang, haal);
    await pasServersAan(c);
    bewaar();
  })().catch(() => {}).finally(() => { bezig = false; });
}
