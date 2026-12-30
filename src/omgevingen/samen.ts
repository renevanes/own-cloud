/** Met wie je samenwerkt in een omgeving: de groepen die er hangen, en de mensen en gasten met wie je iets deelt wat daar hoort. */
import { db } from "../db.js";
import { gast, groepenVan, ledenVan } from "../groepen/index.js";
import { delingenVan } from "../groepen/delen.js";
import { getUser } from "../users.js";
import { DINGEN } from "./dingen.js";
import { plekVan, type DingSoort } from "./index.js";
import type { SharedKind } from "../delen/toegang.js";

/** Wat je kunt delen, met hoe het bij delen heet. */
const KINDS: [DingSoort, SharedKind][] = [["bestand", "file"], ["agenda", "calendar"], ["takenlijst", "tasklist"], ["album", "album"], ["adresboek", "addressbook"], ["wiki", "wiki"]];

export function samen(me: number, omgeving: number) {
  const naam = (id: number) => getUser(id)?.name ?? "", mensen = new Map<number, { id: number; naam: string; gast: boolean; dingen: string[] }>();
  const groepen = groepenVan(me).filter((g) => plekVan(me, "groep", g.id)?.id === omgeving).map((g) => ({ id: g.id, naam: g.naam, leden: ledenVan(g.id).filter((l) => l.id !== me).map((l) => naam(l.id)) }));
  const metGroep = delingenVan({ owner: me }), dingen: { kind: SharedKind; id: number; naam: string }[] = [];
  for (const [soort, kind] of KINDS) for (const d of DINGEN[soort].lijst(me)) {
    if (d.eigenaar !== me || !d.id || plekVan(me, soort, d.id, me)?.id !== omgeving) continue;
    const id = Number(d.id); if (kind !== "addressbook") dingen.push({ kind, id, naam: d.naam });
    const wie = db.prepare("SELECT member_id FROM resource_shares WHERE kind = ? AND resource_id = ? AND owner_id = ? AND status IN ('accepted', 'invited') AND id NOT LIKE 'groep:%'").pluck().all(kind, id, me) as number[];
    for (const m of [...wie, ...metGroep.filter((g) => g.kind === kind && g.resource_id === id).map((g) => g.groep_id)]) {
      const er = mensen.get(m) ?? { id: m, naam: naam(m), gast: !!gast(m), dingen: [] }; er.dingen.push(d.naam); mensen.set(m, er);
    }
  }
  return { groepen, mensen: [...mensen.values()].sort((a, b) => a.naam.localeCompare(b.naam, "nl")), dingen };
}
