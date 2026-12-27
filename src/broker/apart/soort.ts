/** Alleen hulp: waaraan je zo'n bestelling herkent. */
import { type OrderRow, getSetting } from "../db.js";
import type { Ctx } from "../context.js";
import type { Bundle } from "../config.js";
import { todayNl } from "../dag.js";
import { UserError } from "../fout.js";

/** Het "pakket" van zo'n bestelling. Staat niet in het aanbod: je bestelt het vanuit een cloud die je al hebt. */
export const APART = "alleen-hulp";
export const isApart = (o: Pick<OrderRow, "bundle">) => o.bundle === APART;
/** `prijs`: per maand, met btw. Staat uit tot de aanbieder het aanzet. */
export interface Aanbod { aan: boolean; prijs: string }
export const aanbod = (ctx: Ctx): Aanbod => ({ aan: false, prijs: "7.50", ...getSetting<Partial<Aanbod>>(ctx.db, "alleen_hulp") });
export const apartBundel = (ctx: Ctx): Bundle => ({
  id: APART, title: "Alleen hulp", description: "", monthly: { currency: "EUR", value: aanbod(ctx).prijs }, extraUserMonthly: null, placement: [], storage: [],
  includes: { dataServers: 0, witnesses: 0, storageGb: 0, mail: false, domain: false, users: 0 },
});
/** De hulp is afgelopen: dan neemt de Dienst ook geen meldingen van die cloud meer aan. */
export const apartVoorbij = (o: OrderRow) => isApart(o) && o.status === "cancelled" && (!o.ends_at || o.ends_at <= todayNl());
/** Dingen die alleen kunnen als wij de servers regelen. */
export function nietApart(o: OrderRow) { if (isApart(o)) throw new UserError(409, "Dit regel je zelf: de servers en het adres staan op jouw naam"); }
