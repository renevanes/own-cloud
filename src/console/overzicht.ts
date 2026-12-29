/**
 * Het overzicht van de beheerconsole: hoe staat je cloud ervoor en wat kost hij. Eén keer geschreven: de console op de computer (server.ts)
 * en de app (telefoon.ts) gebruiken allebei deze functies.
 */
import { clusterStatus, type Manifest } from "../cluster/admin.js";
import { getAdapter } from "../cluster/adapters.js";
import { bereik } from "../cluster/bereik.js";
import type { StoreOffer } from "./catalog.js";
import { adreswijzer } from "./adreswijzer.js";
import * as costs from "./costs.js";
import type { AdminConfig } from "./vault.js";

/** De eerste server staat soms nog niet in de back-up; zijn adres weten we van het starten. */
export const bekend = (c: AdminConfig) => (c.console.firstLaunch?.clusterUrl ? [c.console.firstLaunch.clusterUrl] : []);

/** Zegt niemand iets, dan kost nakijken seconden. Het overzicht vraagt vaker, dus hetzelfde antwoord geldt even. */
let gekeken: { van: string; op: number; wat: ReturnType<typeof bereik> } | null = null;
function waarom(c: AdminConfig, m: Manifest, appUrl: string | null, nu = Date.now()) {
  if (gekeken?.van !== c.cluster || nu - gekeken.op > 15_000) gekeken = { van: c.cluster, op: nu, wat: bereik(c, m, appUrl, 0, bekend(c)) };
  return gekeken.wat;
}

/** `blocked`: hij draait, maar vanaf dit netwerk kan Beheer er niet bij. `half`: er is nog een server, maar je cloud werkt niet. */
export async function status<L extends { done: boolean }>(c: AdminConfig, launch: L | null, appUrl: string | null) {
  const st = await clusterStatus(c, bekend(c));
  const stil = !(launch && !launch.done) && !st.live?.leader && st.manifest && st.manifest.state !== "asleep" ? await waarom(c, st.manifest, appUrl) : null;
  const state = launch && !launch.done ? "starting"
    : st.live?.leader ? (st.live.sleeping ? "falling-asleep" : "awake")
    : st.manifest?.state === "asleep" ? "asleep" : stil === "draait" || stil === "dicht" ? "blocked" : st.manifest || c.herkomst ? "unreachable" : "new";
  return { state, ...(stil === "half" ? { half: true } : {}), domain: c.domain, appUrl, manifest: st.manifest, live: st.live, launch, adres: st.live?.leader && !st.live.sleeping ? await adreswijzer(c, st.live.nodes) : null };
}

export const kosten = async (c: AdminConfig, stores: StoreOffer[], vers: boolean) =>
  costs.view(c, await clusterStatus(c, bekend(c)), { stores, nameOf: (id) => getAdapter(id)?.name ?? id }, vers);

export const budget = (c: AdminConfig, bedrag: unknown) => costs.setBudget(c, bedrag);
