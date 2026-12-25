/**
 * Alleen hulp van een aanbieder, bij een cloud die je zelf regelt (src/broker/apart). Servers, opslag en adres blijven op jouw naam;
 * de aanbieder krijgt geen sleutel. `dienst.hulp` is de code waarmee je cloud meldt of de techniek goed werkt.
 */
import { baseOf, dienstCall } from "./extras.js";
import type { AdminConfig } from "./vault.js";

export const ALLEEN_HULP = "alleen-hulp";
export const heeftHulp = (c: AdminConfig) => c.console.dienst?.bundle === ALLEEN_HULP && !!c.console.dienst.orderId;

export async function hulpBestellen(c: AdminConfig, b: { acceptTerms?: boolean }) {
  const d = c.console.dienst;
  if (!c.console.done) throw new Error("Maak eerst je cloud");
  if (!d?.token) throw new Error("Log eerst in bij je aanbieder");
  if (d.orderId && !heeftHulp(c)) throw new Error("Je hebt al een abonnement bij een aanbieder");
  if (d.hulp) throw new Error("Je hebt al hulp van een aanbieder");
  if (!b.acceptTerms) throw new Error("Ga akkoord met de voorwaarden om verder te gaan");
  const r = await dienstCall("/v1/orders/alleen-hulp", { token: d.token, base: baseOf(c), body: { domain: c.domain, acceptTerms: true } });
  c.console.dienst = { ...d, orderId: r.orderId, bundle: ALLEEN_HULP, applied: false };
  return { ok: true, orderId: r.orderId, checkoutUrl: r.checkoutUrl };
}

/** Hoe staat het ervoor? Is er betaald, dan koppelen we je cloud. Is het voorbij, dan vergeten we het abonnement. */
export async function hulpStand(c: AdminConfig): Promise<{ status: string; gewijzigd: boolean }> {
  const d = c.console.dienst;
  if (!heeftHulp(c) || !d?.token) return { status: "geen", gewijzigd: false };
  const o = { token: d.token, base: baseOf(c) }, st = await dienstCall(`/v1/orders/${d.orderId}`, o);
  if (st.status === "cancelled" && (!st.endsAt || st.endsAt <= new Date().toISOString().slice(0, 10))) {
    const { orderId: _o, bundle: _b, hulp: _h, ...rest } = d;
    c.console.dienst = rest;
    return { status: "geen", gewijzigd: true };
  }
  if (st.status === "ready" && !d.hulp) {
    c.console.dienst = { ...d, hulp: (await dienstCall(`/v1/orders/${d.orderId}/koppeling`, o)).token };
    return { status: "ready", gewijzigd: true };
  }
  return { status: st.status, gewijzigd: false };
}
