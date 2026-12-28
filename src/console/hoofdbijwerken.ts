import crypto from "node:crypto";
import { sleep } from "../cluster/adapters/http.js";
import { keysFor, type ClusterConfig } from "../cluster/config.js";
import type { ObjectStore } from "../cluster/stores.js";
import { rpc } from "../cluster/transport.js";
import { compareVersions } from "../version.js";
import { resolveImage, type NodeInfo } from "../cluster/updates.js";
import { verseBackup, type Overleg } from "./versebackup.js";

export type Bericht = (url: string, m: { type: string } & Record<string, unknown>) => Promise<unknown>;

/** De nieuwste uitgave van de software die deze cloud draait. Server en webserver horen bij elkaar. */
export async function nieuwsteUitgave(c: ClusterConfig, zoek: typeof resolveImage) {
  const ref = c.image.ref, caddyRef = (c.image as { caddyRef?: string }).caddyRef;
  if (!ref) throw new Error("Het is niet bekend welke software je cloud gebruikt; er is niets veranderd");
  const repo = (r: string) => r.replace(/@sha256:[0-9a-f]{64}$/, "").replace(/:[^/:]+$/, "");
  const app = await zoek(`${repo(ref)}:latest`);
  if (!app.version) throw new Error("De nieuwste versie heeft geen nummer; er is niets veranderd");
  return { app, caddy: caddyRef ? await zoek(`${repo(caddyRef)}:v${app.version}`) : null };
}

/**
 * 'hoofd-bijwerken': alleen de hoofdcloud krijgt de nieuwste versie, op de plek zelf. Voor als de reserve stil ligt: je cloud wacht dan met
 * bijwerken, ook als de nieuwe versie juist het probleem oplost. Dit slaat de gewone update-taak over, want die zou de stille server
 * vervangen door een nieuwe. De updater op de server zet zelf de vorige versie terug als de nieuwe niet gezond opkomt.
 */
export async function hoofdBijwerken(o: {
  c: ClusterConfig; met: Overleg; stores: ObjectStore[]; zoek?: typeof resolveImage; bericht?: Bericht; log(s: string): void; wachtMs: number; maxWachtMs: number;
}): Promise<{ ok: boolean; versie: string }> {
  const bericht: Bericht = o.bericht ?? ((url, m) => rpc(keysFor(o.c).cluster, url, m, 5000));
  const { app, caddy } = await nieuwsteUitgave(o.c, o.zoek ?? resolveImage);
  const { leaderUrl: url } = await o.met.stand(o.c).catch(() => ({ leaderUrl: null }));
  if (!url) throw new Error("Je hoofdcloud antwoordt nu niet; er is niets veranderd");
  const info = async () => (await bericht(url, { type: "nodeInfo" })) as NodeInfo;
  const nu = await info();
  if (compareVersions(nu.version, app.version) !== -1) { o.log(`✓ Je hoofdcloud draait al versie ${nu.version}`); return { ok: true, versie: nu.version }; }
  if (!nu.updater) throw new Error("Deze server kan zichzelf niet bijwerken; er is niets veranderd");
  // Hij is even de enige met je gegevens: zonder verse kopie elders gaat het niet door.
  if (!(await verseBackup({ c: o.c, met: o.met, stores: o.stores, wachtMs: o.wachtMs, maxWachtMs: Math.min(o.maxWachtMs, 10 * 60_000) }))) throw new Error("Een verse volledige back-up lukte niet; er is niets veranderd");
  o.log("✓ Je hoofdcloud maakte eerst een verse volledige back-up");
  const id = `${app.version}-alleen-${crypto.randomBytes(4).toString("hex")}`;
  await bericht(url, { type: "applyUpdate", id, app: app.pinned, caddy: caddy?.pinned ?? null, version: app.version, saveApp: null, saveCaddy: null });
  o.log(`  Je hoofdcloud gaat van versie ${nu.version} naar ${app.version} en is daarbij even weg`);
  for (const eind = Date.now() + o.maxWachtMs; Date.now() < eind; await sleep(o.wachtMs)) {
    const i = await info().catch(() => null);
    if (i?.result?.id !== id) continue;
    if (i.result.ok) { o.log(`✓ Je hoofdcloud draait versie ${i.version}`); return { ok: true, versie: i.version }; }
    throw new Error(`Bijwerken lukte niet: ${i.result.error}. ${i.result.rolledBack ? "De vorige versie draait weer." : "Er is niets veranderd."}`);
  }
  throw new Error("De hoofdcloud meldde zich niet op tijd terug. Kies 'status'.");
}
