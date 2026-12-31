/**
 * Je eigen apparaten die je cloud helpen zonder er een server van te zijn: een telefoon die meebeslist (cluster/telefoon) of een kopie bewaart
 * (telefoonkopie.ts), en een NAS met een kopie thuis (thuiskopie.ts). Ze staan in de overzichten naast je servers, met wat erop draait.
 *
 * Het zijn met opzet geen servers (de tabel nodes): je cloud werkt ze niet bij, wacht er nooit op, vervangt ze niet als ze stil zijn en geeft ze de
 * sleutel van je cloud niet. Een telefoon ligt uit, wisselt van netwerk en raakt weleens kwijt.
 */
import { meting, telefoons } from "../cluster/telefoon/leden.js";
import type { ClusterService } from "../cluster/service.js";
import { toestelKort } from "../toestellen/index.js";
import { kopieVers } from "../kastjes/gezond.js";
import { kastjes } from "../kastjes/leden.js";
import { leesThuis, telefoonKopieen, thuisGeldt, VERS_MS, VERS_TELEFOON_MS } from "./kopiestand.js";

export interface Apparaat {
  /** Van een telefoon zijn nummer in de lijst met toestellen, als we dat weten; van de NAS "thuiskopie"; van een kastje thuis zijn nummer (src/kastjes). */
  id: string; soort: "telefoon" | "nas" | "kastje"; naam: string; /** Van de app op de telefoon. */ versie: string | null; laatst: number | null;
  /** `nu`: hij telt nu mee. `er`: hij is nu te bereiken. `procent`: van de tijd dat hij er was. */
  beslist: { nu: boolean; er: boolean; procent: number | null } | null;
  /** `heel`: zo oud is de kopie. `deels`: niet alles staat erop. `mis`: waarom het niet verder gaat. */
  kopie: { heel: number | null; vers: boolean; bytes: number; deels: boolean; mis: "vol" | "verlopen" | "stuk" | null } | null;
}

export function eigenApparaten(svc: ClusterService, nu = Date.now()): Apparaat[] {
  const per = new Map<string, Apparaat>(), laatste = (...t: (number | null | undefined)[]) => Math.max(0, ...t.map((x) => x ?? 0)) || null;
  // Eén telefoon kan allebei doen. Dat zien we aan het toestel waarop de app is ingelogd.
  const telefoon = (x: { id: string; naam: string; toestel?: string }) => {
    const t = x.toestel ? toestelKort(x.toestel) : null, id = t && x.toestel ? x.toestel : x.id, was = per.get(id);
    if (was) return was;
    const a: Apparaat = { id, soort: "telefoon", naam: t?.naam || x.naam, versie: t?.versie ?? null, laatst: t?.laatst ?? null, beslist: null, kopie: null };
    per.set(id, a); return a;
  };
  if (telefoons(svc).length) {
    const er = svc.raft.telefoonsEr();
    for (const t of telefoons(svc)) { const a = telefoon(t), m = meting(svc, t.id); a.beslist = { nu: svc.raft.stemtTelefoon === t.id, er: er.has(t.id), procent: m.procent }; a.laatst = laatste(a.laatst, m.laatst); }
  }
  for (const k of telefoonKopieen()) {
    const a = telefoon(k); a.laatst = laatste(a.laatst, k.gezien);
    a.kopie = { heel: k.heel ?? null, vers: !!k.heel && nu - k.heel < VERS_TELEFOON_MS, bytes: k.bytes ?? 0, deels: !!k.rest || !k.delen?.includes("fotos"), mis: k.reden === "vol" ? "vol" : null };
  }
  const uit = [...per.values()], thuis = thuisGeldt();
  if (thuis.aan) {
    const b = leesThuis();
    uit.push({ id: "thuiskopie", soort: "nas", naam: "Kopie thuis", versie: null, laatst: b.gezien ?? null, beslist: null, kopie: { heel: b.heel ?? null, vers: !!b.heel && nu - b.heel < VERS_MS, bytes: b.bytes ?? 0, deels: false, mis: thuis.verlopen ? "verlopen" : null } });
  }
  for (const k of kastjes()) {
    const c = k.stand.kopie;
    uit.push({ id: k.id, soort: "kastje", naam: k.naam, versie: k.stand.versie || null, laatst: k.gezien, beslist: null,
      kopie: k.rol === "kopie" ? { heel: c?.heel ?? null, vers: kopieVers(k, nu), bytes: c?.bytes ?? 0, deels: false, mis: c?.fase === "vol" ? "vol" : c?.fase === "mis" ? "stuk" : null } : null });
  }
  return uit;
}
