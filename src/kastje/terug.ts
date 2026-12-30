/**
 * Verdergaan op een leeg kastje met de back-up van een schijf: het oude kastje is stuk, of je zet alles over op een beter kastje. De herstelsleutel opent de
 * instellingen die bij de back-up staan; de gegevens zelf haalt de cloud daarna op zoals na elke andere storing (cluster/recovery.ts).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { readManifest } from "../cluster/admin.js";
import { keysFor, type ClusterConfig } from "../cluster/config.js";
import { nieuwBegin, schrijf } from "../cluster/opvolging.js";
import { makeStore } from "../cluster/stores.js";
import { leesMetBlad } from "../console/herstelsleutel.js";
import type { Kastje } from "./config.js";
import { kastjeStand, opslagVan, vanSchijf, vraagKastje } from "./host.js";

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/** Zoals iemand hem van papier overtypt: met spaties en hoofdletters, en een letter O of I waar een cijfer hoort. null: er mist iets. */
export function leesSleutel(t: string): string | null {
  const s = t.toLowerCase().replace(/[\s.\-–—]/g, "").replace(/o/g, "0").replace(/[il]/g, "1");
  return /^[0-9a-f]{64}$/.test(s) ? s : null;
}

/** De schijven die er nu aan zitten. Welke een back-up heeft weten we pas als hij aangekoppeld is, en dat gebeurt pas als iemand hem kiest. */
export const schijven = () => (kastjeStand()?.schijven ?? []).filter((d) => d.id && d.kan).map((d) => ({ id: d.id!, naam: d.naam, bytes: d.bytes }));

export async function uitBackup(gekozen: string, getypt: string): Promise<ClusterConfig & { kastje: Kastje }> {
  const sleutel = leesSleutel(getypt);
  if (!sleutel) throw fout(400, "Een herstelsleutel heeft acht groepjes van acht letters en cijfers. Kijk of je niets oversloeg.");
  const schijf = schijven().find((d) => d.id === gekozen)?.id; // de naam uit onze eigen lijst: wat iemand opstuurt wordt nooit zelf een pad
  if (!schijf) throw fout(404, "Deze schijf zit niet meer aan je kastje. Kijk of de stekker goed vastzit.");
  await vraagKastje({ doe: "schijf", schijf });
  const store = opslagVan(schijf);
  if (!fs.existsSync(store.dir!) || !(await makeStore(store).getBuffer("admin-config.enc"))) {
    await vraagKastje({ doe: "los", schijf }).catch(() => {});
    throw fout(404, "Op deze schijf staat geen back-up van een kastje.");
  }
  let kopie;
  try { kopie = await leesMetBlad(sleutel, store); } catch (e) {
    if (/past niet/.test((e as Error).message)) throw fout(400, "Deze sleutel hoort niet bij de back-up op deze schijf. Kijk alle acht groepjes nog eens na.");
    throw fout(409, "Je kastje kan de back-up op deze schijf niet lezen. Probeer het nog eens, of neem een andere schijf met je back-up.");
  }
  const { console: _console, ...rest } = kopie;
  // Een andere schijf die aan het oude kastje zat hangt hier niet aan. Opslag ergens anders blijft meedoen.
  const c: ClusterConfig & { kastje: Kastje } = {
    ...rest, nodeId: `n-${crypto.randomBytes(3).toString("hex")}`, kind: "data", advertise: { clusterUrl: `http://127.0.0.1:${rest.clusterPort}` }, seeds: [], bootstrapLeader: true,
    selfInfo: { provider: "manual", region: "thuis" }, stores: [...rest.stores.filter((s) => !vanSchijf(s)), store], policy: { ...rest.policy, minDataNodes: 1, witnesses: 0, autoHeal: false },
    kastje: { sleutel },
  };
  const m = await readManifest(c);
  if (!m) throw fout(409, "De back-up op deze schijf is nog niet af. Neem een andere schijf met je back-up.");
  const stores = c.stores.map(makeStore), manifest = keysFor(c).manifest!;
  c.bootstrapTerm = m.term + 1; c.opvolging = await nieuwBegin(stores, manifest);
  await schrijf(stores, manifest, { nr: c.opvolging, node: c.nodeId });
  return c;
}
