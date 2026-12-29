/** Wat OVHcloud verkoopt, tegen welke prijs, en er één kopen. Kopen kan alleen als de eigenaar het aanzette (stand.ts, `kopenVan`). */
import type { SizeOption } from "../../cluster/adapters/types.js";
import { ApiError } from "../aanroep.js";
import { euro, fromCents, toCents } from "../bedrag.js";
import type { Ctx } from "../context.js";
import { trySend } from "../mail.js";
import { OVH, OvhApi } from "./api.js";
import { type OvhServer, gekocht, kopenVan, nieuw, zet } from "./stand.js";

export const heeftOvh = (ctx: Ctx) => !!(ctx.cfg.ovh.appKey && ctx.cfg.ovh.appSecret && ctx.cfg.ovh.consumerKey);
export const ovhApi = (ctx: Ctx) => new OvhApi(ctx.cfg.ovh);

/** Onze plekken heten zoals bij hun Public Cloud (GRA11); een VPS bestel je in het datacenter (GRA). */
export const datacenter = (plek: string) => /^[a-z-]*/i.exec(plek)![0].toUpperCase();
export const SYSTEEM = "Ubuntu 24.04";

/** Een VPS uit hun prijslijst: per maand in centen zonder btw, los en met een jaar vooruit betaald. */
export interface Vps { code: string; naam: string; cpus: number; ramGb: number; schijfGb: number; maand: number; jaar: number | null; plekken: string[] }
interface Prijs { mode?: string; interval?: number; intervalUnit?: string; price?: number; commitment?: number; capacities?: string[] }

/** De maten staan in de technische gegevens. Ontbreken ze daar, dan in de naam ("… 2-4-40": processors, geheugen, schijf). */
function maten(p: any): { cpus: number; ramGb: number; schijfGb: number } | null {
  const t = p.blobs?.technical, g = (x: unknown) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : 0);
  const uit = { cpus: g(t?.cpu?.cores), ramGb: g(t?.memory?.size), schijfGb: g(t?.storage?.disks?.[0]?.capacity) };
  if (uit.cpus && uit.ramGb) return uit;
  const m = /(\d{1,4})-(\d{1,4})-(\d{1,4})$/.exec(String(p.invoiceName ?? "").trim()) ?? /-(\d{1,4})-(\d{1,4})-(\d{1,4})$/.exec(String(p.planCode ?? ""));
  return m ? { cpus: Number(m[1]), ramGb: Number(m[2]), schijfGb: Number(m[3]) } : null;
}
/** Bedragen in de catalogus staan in honderdmiljoensten van een euro. */
const cent = (n: number) => Math.round(n / 1e6);
export function leesCatalogus(cat: any): Vps[] {
  const uit: Vps[] = [];
  for (const p of cat?.plans ?? []) {
    const m = maten(p), code = String(p.planCode ?? ""), prijzen = (p.pricings ?? []) as Prijs[];
    const los = prijzen.find((x) => x.mode === "default" && x.interval === 1 && x.intervalUnit === "month" && Number(x.price) > 0);
    if (!m || !los || !/^vps-[a-z0-9.-]{1,40}$/i.test(code)) continue;
    // Een jaar vooruit: één bedrag voor twaalf maanden.
    const vooruit = prijzen.find((x) => x.mode === "upfront12" && Number(x.price) > 0);
    const plekken = ((p.configurations ?? []) as { name?: string; values?: string[] }[]).find((c) => c.name === "vps_datacenter")?.values ?? [];
    uit.push({ code, naam: String(p.invoiceName ?? code), ...m, maand: cent(los.price!), jaar: vooruit ? Math.round(cent(vooruit.price!) / 12) : null, plekken: plekken.map((x) => x.toUpperCase()) });
  }
  return uit.sort((a, b) => a.maand - b.maand);
}

const bewaard = new Map<string, { at: number; lijst: Vps[] }>();
export async function catalogus(ctx: Ctx): Promise<Vps[]> {
  const { url, land } = ctx.cfg.ovh, sleutel = `${url} ${land}`, hit = bewaard.get(sleutel);
  if (hit && Date.now() - hit.at < 3600_000) return hit.lijst;
  const lijst = leesCatalogus(await ovhApi(ctx).open(`/order/catalog/public/vps?ovhSubsidiary=${encodeURIComponent(land)}`));
  if (!lijst.length) throw new ApiError(OVH, 502, "OVHcloud gaf geen prijslijst voor VPS terug");
  bewaard.set(sleutel, { at: Date.now(), lijst });
  return lijst;
}
export const vergeetCatalogus = () => bewaard.clear();

/** Voor het kiezen in het beheer, en voor de cloud van een klant. */
export async function formaten(ctx: Ctx, plek: string): Promise<SizeOption[]> {
  const dc = datacenter(plek);
  return (await catalogus(ctx)).filter((v) => !v.plekken.length || v.plekken.includes(dc))
    .map((v) => ({ size: v.code, label: `${v.cpus} vCPU, ${v.ramGb} GB, ${v.schijfGb} GB schijf`, ramGb: v.ramGb, cpus: v.cpus, monthly: v.maand / 100 }));
}

/** Nu even niet: er is niets over, of jij liet het niet toe. De bestelling van de klant wacht dan (grenzen.ts). */
export const nietNu = (code: "resource_unavailable" | "kopen_dicht", zin: string) => new ApiError(OVH, 412, zin, { error: { code, message: zin } });

/** Zoveel mag een server duurder zijn dan in je kostentabel; daarboven kopen we niet, want dan klopt je prijs niet meer. */
const SPELING = 1.1;

/**
 * Een server kopen voor een maand, die OVHcloud vanzelf verlengt. Tot de laatste vraag kost het niets. Valt de Dienst juist dan uit, dan weten we
 * niet of er gekocht is: de regel staat er dan al en gaat naar `nakijken`, zodat we nooit twee keer kopen.
 */
export async function koop(ctx: Ctx, orderId: string | null, plek: string, formaat: string): Promise<OvhServer> {
  const mag = kopenVan(ctx), api = ovhApi(ctx), dc = datacenter(plek);
  if (!mag.aan) throw nietNu("kopen_dicht", "Servers kopen bij OVHcloud staat uit");
  if (gekocht(ctx.db) >= mag.hoogstens) throw nietNu("kopen_dicht", `Het hoogste aantal nieuwe servers in dertig dagen is bereikt (${mag.hoogstens})`);
  const vps = (await catalogus(ctx)).find((v) => v.code === formaat);
  if (!vps) throw nietNu("resource_unavailable", `OVHcloud verkoopt ${formaat} niet meer`);
  const bedacht = ctx.cfg.costs.servers[formaat], grens = Math.floor(toCents(bedacht ?? fromCents(vps.maand)) * SPELING);
  if (vps.maand > grens) throw nietNu("kopen_dicht", `${vps.naam} kost nu ${euro(fromCents(vps.maand))} per maand, en jij rekent met ${euro(bedacht)}. Pas eerst je kosten aan`);
  const voorraad = await api.open(`/vps/order/rule/datacenter?ovhSubsidiary=${encodeURIComponent(api.land)}&planCode=${encodeURIComponent(formaat)}`);
  const hier = ((voorraad?.datacenters ?? []) as { datacenter?: string; code?: string; status?: string; linuxStatus?: string }[]).find((x) => [x.datacenter, x.code].some((n) => n?.toUpperCase() === dc));
  if (hier && (hier.linuxStatus ?? hier.status ?? "available") !== "available") throw nietNu("resource_unavailable", `OVHcloud heeft in ${dc} geen ${vps.naam} meer over`);

  const wagen = `/order/cart/${encodeURIComponent((await api.vraag("POST", "/order/cart", { ovhSubsidiary: api.land, description: "Eigen Cloud Dienst" })).cartId)}`;
  await api.vraag("POST", `${wagen}/assign`);
  const { itemId } = await api.vraag("POST", `${wagen}/vps`, { planCode: formaat, duration: "P1M", pricingMode: "default", quantity: 1 });
  for (const [label, value] of [["vps_datacenter", dc], ["vps_os", SYSTEEM]]) await api.vraag("POST", `${wagen}/item/${encodeURIComponent(itemId)}/configuration`, { label, value });
  const som = (await api.get(`${wagen}/checkout`))?.prices?.withoutTax?.value;
  if (typeof som !== "number" || Math.round(som * 100) > grens) {
    await api.vraag("DELETE", wagen).catch(() => {});
    throw nietNu("kopen_dicht", typeof som === "number" ? `OVHcloud vraagt ${euro(som.toFixed(2))} voor ${vps.naam}, meer dan de ${euro(fromCents(vps.maand))} uit zijn prijslijst` : "OVHcloud zei niet wat de server kost");
  }
  const s = nieuw(ctx.db, { order_id: orderId, plek, formaat, prijs: vps.maand });
  try {
    const { orderId: nummer } = await api.vraag("POST", `${wagen}/checkout`, { autoPayWithPreferredPaymentMethod: true, waiveRetractationPeriod: true });
    if (!Number(nummer)) throw new ApiError(OVH, 502, "OVHcloud gaf geen bestelnummer terug");
    return zet(ctx.db, s.id, { stand: "besteld", bestelling: Number(nummer) });
  } catch (e) {
    // Een duidelijk nee: er is niets gekocht. Al het andere is onzeker.
    if (e instanceof ApiError && (e.permanent || e.status === 429)) { zet(ctx.db, s.id, { stand: "weg", order_id: null, fout: e.message }); throw e; }
    await kijkNa(ctx, zet(ctx.db, s.id, { stand: "nakijken", fout: "We weten niet of deze bestelling is geplaatst" }));
    throw e;
  }
}

/** De eigenaar hoort één keer dat hij ergens naar moet kijken. */
export async function kijkNa(ctx: Ctx, s: OvhServer) {
  await trySend(ctx.mail, ctx.cfg.adminEmail, "Kijk naar een server bij OVHcloud", `Een server van je Dienst bij OVHcloud vraagt je aandacht.\n\nServer: ${s.dienst ?? s.id} (${s.formaat}, ${datacenter(s.plek)})\nWat er is: ${s.fout}\n\nJe ziet hem in het beheer bij Aanbod, onder Servers bij OVHcloud. Daar staat wat je kunt doen.`);
}
