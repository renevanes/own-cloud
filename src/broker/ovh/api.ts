/**
 * De API van OVHcloud voor de Dienst: VPS'en bestellen, inrichten en opzeggen. Nagelezen op 29-12-2026 in de naslag van OVHcloud zelf
 * (developers.eu.ovhcloud.com/reference: orders/cart, bare-metal-cloud/vps, subscriptions). Alleen tegen een nagebootste API getest
 * (test/helpers/nep-ovh.ts); met een echt account is dit nog niet geprobeerd.
 */
import { ovhSign } from "../../cluster/adapters/ovh.js";
import { ApiError, call } from "../aanroep.js";

export const OVH = "OVHcloud";
/** `land`: de vestiging van OVHcloud waar je account bij hoort (ovhSubsidiary). */
export interface OvhToegang { appKey: string; appSecret: string; consumerKey: string; url: string; land: string }

/** Verschil met de klok van OVHcloud, per adres. De handtekening bevat de tijd. */
const klok = new Map<string, number>();

export class OvhApi {
  constructor(private c: OvhToegang) {}
  get land() { return this.c.land; }
  /** Openbare vragen (prijzen, voorraad): zonder handtekening. */
  async open(pad: string): Promise<any> { return (await call(OVH, this.c.url + pad, {})).json; }
  async vraag(method: "GET" | "POST" | "PUT" | "DELETE", pad: string, body?: unknown): Promise<any> {
    if (!klok.has(this.c.url)) klok.set(this.c.url, Number(await this.open("/auth/time")) - Math.floor(Date.now() / 1000));
    const url = this.c.url + pad, raw = body === undefined ? "" : JSON.stringify(body), tijd = Math.floor(Date.now() / 1000) + (klok.get(this.c.url) || 0);
    return (await call(OVH, url, {
      method, raw: raw || undefined,
      headers: {
        "content-type": "application/json", "X-Ovh-Application": this.c.appKey, "X-Ovh-Consumer": this.c.consumerKey, "X-Ovh-Timestamp": String(tijd),
        "X-Ovh-Signature": ovhSign(this.c.appSecret, this.c.consumerKey, method, url, raw, tijd),
      },
    })).json;
  }
  get(pad: string) { return this.vraag("GET", pad); }
  /** Als `get`, maar null als het er niet (meer) is. */
  async kijk(pad: string) { try { return await this.get(pad); } catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; } }
}

/** Een klok die verliep of een sleutel die ingetrokken is: de volgende keer de tijd opnieuw vragen. */
export const vergeetKlok = () => klok.clear();
