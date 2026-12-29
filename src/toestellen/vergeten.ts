/** Toestellen die al een tijd niet gebruikt zijn maar nog wel zijn ingelogd. Wie de cloud beheert sluit ze in één keer af (src/compliance). */
import { seintje } from "../push.js";
import { noteer } from "../security/logboek.js";
import { getUser, listUsers } from "../users.js";
import { beheert, dicht, sluit, toestellenVan } from "./index.js";
import { vertel } from "./vertel.js";

/** Na zoveel dagen zonder gebruik is een toestel vergeten. */
export const VERGETEN_DAGEN = 60;
export const vergetenSinds = (nu = Date.now()) => nu - VERGETEN_DAGEN * 864e5;
export interface Vergeten { id: string; wie: number; naam: string; toestel: string; laatst: number }
/** `mag`: die deze persoon mag afsluiten. `anderen`: mensen die hun toestellen zelf regelen en er ook een hebben. */
export function vergeten(door: number, na: number): { mag: Vergeten[]; anderen: string[] } {
  const mag: Vergeten[] = [], anderen: string[] = [];
  for (const u of listUsers().filter((x) => x.status === "active")) {
    const oud = toestellenVan(u.id).filter((t) => t.ingelogd && t.laatst !== null && t.laatst < na); if (!oud.length) continue;
    if (beheert(door, u.id)) mag.push(...oud.map((t) => ({ id: t.id, wie: u.id, naam: u.name, toestel: t.naam, laatst: t.laatst! }))); else anderen.push(u.name);
  }
  return { mag, anderen };
}
/** Sluit af wat er op dit moment nog steeds vergeten is; `ids` zijn de toestellen die iemand zag. Geeft terug welke dat waren. */
export function sluitVergeten(door: number, na: number, ids?: string[]): Vergeten[] {
  const why = dicht(); if (why) throw Object.assign(new Error(why), { statusCode: 409 });
  const l = vergeten(door, na).mag.filter((v) => !ids || ids.includes(v.id));
  for (const wie of new Set(l.map((v) => v.wie))) {
    const weg = l.filter((v) => v.wie === wie), namen = weg.map((v) => v.toestel);
    sluit(wie, door, weg.map((v) => v.id));
    noteer(wie, "toestel-dicht", { ip: "", detail: [namen.join(", ").slice(0, 120), wie === door ? "" : `Door ${getUser(door)?.name ?? ""}`].filter(Boolean).join(" · ") });
    if (wie !== door) vertel(wie, door, namen);
    seintje(wie, "melding", "telefoon");
  }
  return l;
}
