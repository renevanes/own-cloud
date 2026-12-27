/** Wat bij een bestelling is ingevuld, en de geheimen die erbij horen. */
import type { Ctx } from "./context.js";
import { type OrderRow, getOrder } from "./db.js";

export const readInput = (ctx: Ctx, o: OrderRow) => ctx.secrets.open<OrderInput>(o.input_enc, `input:${o.id}`) ?? {};
export const readSecrets = (ctx: Ctx, o: OrderRow) => ctx.secrets.open<OrderSecrets>(o.secrets_enc, `secrets:${o.id}`) ?? {};
export function writeSecrets(ctx: Ctx, id: string, patch: Partial<OrderSecrets>) {
  const o = getOrder(ctx.db, id)!;
  const s = { ...readSecrets(ctx, o), ...patch };
  ctx.db.prepare("UPDATE orders SET secrets_enc = ? WHERE id = ?").run(ctx.secrets.seal(s, `secrets:${id}`), id);
  return s;
}

export interface OrderInput {
  registrant?: Registrant;
  authCode?: string;
  /** Gratis adres meenemen van een andere aanbieder: de overdrachtscode van de klant. */
  transferCode?: string;
}
interface OrderSecrets {
  apiKey?: { accessKey: string; secretKey: string };
  dnsToken?: string;
  /** Gratis adres via de adressendienst: deSEC-token dat alleen in de zone van dit adres mag schrijven. */
  zoneToken?: string;
  /** En de overdrachtscode van de klant (ook in het pakket). */
  transferCode?: string;
  /** Token voor de serverproxy (UpCloud en Hetzner via de Dienst, zie servers.ts). */
  serverToken?: string;
}

export interface Registrant {
  firstName: string; lastName: string; company?: string;
  street: string; number: string; zipcode: string; city: string; country: string;
  phone: string; email: string;
}
