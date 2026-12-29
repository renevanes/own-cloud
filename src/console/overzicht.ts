/**
 * Het overzicht van de beheerconsole: hoe staat je cloud ervoor en wat kost hij. Eén keer geschreven: de console op de computer (server.ts)
 * en de app (telefoon.ts) gebruiken allebei deze functies.
 */
import { clusterStatus } from "../cluster/admin.js";
import { getAdapter } from "../cluster/adapters.js";
import type { StoreOffer } from "./catalog.js";
import { adreswijzer } from "./adreswijzer.js";
import * as costs from "./costs.js";
import type { AdminConfig } from "./vault.js";

/** De eerste server staat soms nog niet in de back-up; zijn adres weten we van het starten. */
export const bekend = (c: AdminConfig) => (c.console.firstLaunch?.clusterUrl ? [c.console.firstLaunch.clusterUrl] : []);

export async function status<L extends { done: boolean }>(c: AdminConfig, launch: L | null, appUrl: string | null) {
  const st = await clusterStatus(c, bekend(c));
  const state = launch && !launch.done ? "starting"
    : st.live?.leader ? (st.live.sleeping ? "falling-asleep" : "awake")
    : st.manifest?.state === "asleep" ? "asleep" : st.manifest ? "unreachable" : "new";
  return { state, domain: c.domain, appUrl, manifest: st.manifest, live: st.live, launch, adres: st.live?.leader && !st.live.sleeping ? await adreswijzer(c, st.live.nodes) : null };
}

export const kosten = async (c: AdminConfig, stores: StoreOffer[], vers: boolean) =>
  costs.view(c, await clusterStatus(c, bekend(c)), { stores, nameOf: (id) => getAdapter(id)?.name ?? id }, vers);

export const budget = (c: AdminConfig, bedrag: unknown) => costs.setBudget(c, bedrag);
