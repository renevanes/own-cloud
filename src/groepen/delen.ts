/**
 * Delen met een groep. In `groep_delingen` staat wat er met de groep gedeeld is; daaruit komt voor elk lid een gewone rij in
 * `resource_shares` (meteen aangenomen, id "groep:…"). Alles wat met delen werkt, werkt daardoor ook voor een groep. Roep na elke
 * wijziging van leden of delingen `werkBij` aan. Wat iemand rechtstreeks deelde en aangenomen is, blijft daarbuiten.
 */
import { db } from "../db.js";
import { OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { groep, ledenVan } from "./index.js";
import type { SharedKind } from "../delen/toegang.js";
import { doetNietMeerMee } from "../delen/stoppen.js";

export interface Deling { groep_id: number; kind: SharedKind; resource_id: number; owner_id: number; role: "read" | "write" }
interface Rij { id: string; kind: string; resource_id: number; member_id: number; role: string; status: string }

export const delingId = (d: Pick<Deling, "groep_id" | "kind" | "resource_id">) => `groep:${d.groep_id}:${d.kind}:${d.resource_id}`;
/** Een rij van een lid die uit een groep komt: die kan het lid niet zelf stoppen. */
export const uitGroep = (id: string) => id.startsWith("groep:");
export function delingVan(id: string): Deling | undefined {
  const m = /^groep:(\d{1,15}):([a-z]+):(\d{1,15})$/.exec(id);
  return m ? db.prepare("SELECT * FROM groep_delingen WHERE groep_id=? AND kind=? AND resource_id=?").get(Number(m[1]), m[2], Number(m[3])) as Deling | undefined : undefined;
}
/** De naam van de groep waar een rij van een lid uit komt. */
export const groepVanRij = (id: string) => (uitGroep(id) ? groep(Number(id.split(":")[1]))?.naam ?? null : null);
export const delingenVan = (wat: { groep?: number; owner?: number } = {}) => db.prepare(`SELECT * FROM groep_delingen WHERE (@groep IS NULL OR groep_id=@groep) AND (@owner IS NULL OR owner_id=@owner) ORDER BY created DESC`)
  .all({ groep: wat.groep ?? null, owner: wat.owner ?? null }) as Deling[];

/** Zet de rijen van de leden gelijk aan wat er met hun groepen gedeeld is. */
export function werkBij(kind: string, id: number) {
  const wil = new Map<number, Deling>();
  for (const d of db.prepare("SELECT * FROM groep_delingen WHERE kind=? AND resource_id=? ORDER BY groep_id").all(kind, id) as Deling[])
    for (const l of ledenVan(d.groep_id)) if (l.id !== d.owner_id && wil.get(l.id)?.role !== "write") wil.set(l.id, d); // in twee groepen: het ruimste recht telt
  db.transaction(() => {
    const weg = db.prepare("DELETE FROM resource_shares WHERE id=?");
    for (const r of db.prepare("SELECT * FROM resource_shares WHERE kind=? AND resource_id=?").all(kind, id) as Rij[]) {
      const d = wil.get(r.member_id);
      if (!uitGroep(r.id)) { if (d && r.status !== "accepted") weg.run(r.id); else wil.delete(r.member_id); continue; }
      if (d && r.id === `${delingId(d)}:${r.member_id}` && r.role === d.role) { wil.delete(r.member_id); continue; }
      if (!d || (kind === "tasklist" && d.role === "read")) doetNietMeerMee(r);
      weg.run(r.id);
    }
    const erbij = db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES (?,?,?,?,?,?,'accepted',?)");
    for (const [lid, d] of wil) erbij.run(`${delingId(d)}:${lid}`, kind, id, d.owner_id, lid, d.role, Date.now());
  })();
}
export const werkGroepBij = (id: number) => { for (const d of delingenVan({ groep: id })) werkBij(d.kind, d.resource_id); };

export function deelMetGroep(d: Deling) {
  db.transaction(() => {
    db.prepare("INSERT INTO groep_delingen (groep_id, kind, resource_id, owner_id, role, created) VALUES (?,?,?,?,?,?) ON CONFLICT(groep_id, kind, resource_id) DO UPDATE SET role=excluded.role")
      .run(d.groep_id, d.kind, d.resource_id, d.owner_id, d.role, Date.now());
    werkBij(d.kind, d.resource_id);
  })();
  return delingId(d);
}
export function stopDeling(d: Deling) {
  db.transaction(() => {
    db.prepare("DELETE FROM groep_delingen WHERE groep_id=? AND kind=? AND resource_id=?").run(d.groep_id, d.kind, d.resource_id);
    werkBij(d.kind, d.resource_id);
  })();
}

/** Wie erin zit en wie beheert. Bij een groep met een adres mogen de leden ook in het postvak. */
export function zetGroepsleden(id: number, leden: { id: number; beheer: boolean }[]) {
  db.transaction(() => {
    const had = new Set(ledenVan(id).map((l) => l.id)), nu = Date.now(), blijft = new Set(leden.map((l) => l.id));
    for (const lid of had) if (!blijft.has(lid)) db.prepare("DELETE FROM groep_leden WHERE groep_id=? AND user_id=?").run(id, lid);
    const zet = db.prepare("INSERT INTO groep_leden (groep_id, user_id, beheer, sinds) VALUES (?,?,?,?) ON CONFLICT(groep_id, user_id) DO UPDATE SET beheer=excluded.beheer");
    for (const l of leden) zet.run(id, l.id, l.beheer ? 1 : 0, nu);
    // Wie iets van zichzelf met de groep deelde en er niet meer in zit, deelt dat niet langer.
    for (const d of delingenVan({ groep: id })) if (had.has(d.owner_id) && !blijft.has(d.owner_id)) stopDeling(d);
    zetPostvak(id);
    werkGroepBij(id);
  })();
}
export function zetPostvak(id: number) {
  if (!groep(id)?.adres) return;
  db.prepare("DELETE FROM postvak_leden WHERE postvak_id=? AND user_id NOT IN (SELECT user_id FROM groep_leden WHERE groep_id=?)").run(id, id);
  db.prepare("INSERT OR IGNORE INTO postvak_leden (postvak_id, user_id, notify, created) SELECT ?, user_id, 1, ? FROM groep_leden WHERE groep_id=?").run(id, Date.now(), id);
}

/** Iemand vertrekt, of een groep verdwijnt. Een groep zonder leden gaat naar de eigenaar van de cloud: er gaat niets verloren. */
registreerVertrek({ id: "groepen", naam: "Groepen", eigen: true, wissen: (id) => {
  const geraakt = [...delingenVan({ groep: id }), ...delingenVan({ owner: id })], groepen = db.prepare("SELECT groep_id FROM groep_leden WHERE user_id=?").pluck().all(id) as number[];
  db.prepare("DELETE FROM groep_delingen WHERE groep_id=? OR owner_id=?").run(id, id);
  db.prepare("DELETE FROM groep_leden WHERE groep_id=?").run(id);
  for (const d of geraakt) werkBij(d.kind, d.resource_id);
  for (const g of groepen) {
    const over = ledenVan(g).filter((l) => l.id !== id);
    zetGroepsleden(g, over.length ? over : [{ id: OWNER_ID, beheer: true }]);
  }
} });
