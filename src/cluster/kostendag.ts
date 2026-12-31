/**
 * Elke dag bewaren wat elke server en elke opslagplek kost. Het scherm laat dit nog niet zien; de geschiedenis begint wel.
 * Bedragen zijn zonder btw, zoals de rest van de kosten. Een dag is een dag in Nederland.
 */
import { KEEP_MONTHS } from "../kosten.js";
import { r2 } from "./costs.js";
import { isNotLeader } from "./fence.js";
import { place } from "./places.js";
import type { ClusterService } from "./service.js";
import { FEATURES, featureMissing } from "./updates.js";

const KENT = "kostendag-v1";
FEATURES.push(KENT);

/** Een maandprijs maal 730 uur. Eén dag is 24 van die uren. */
const PER_DAG = 24 / 730;

export const dagVan = (nu: number) => new Date(nu).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

type Maat = ClusterService["opslagMaten"][number];

/** Wat één opslagplek per maand kost. Bij een blok telt het blok voor alle plekken van die aanbieder samen, verdeeld naar wat er staat. */
export function opslagMaand(stores: Maat[]): Map<string, number | null> {
  const uit = new Map<string, number | null>();
  const blok = new Map<string, Maat[]>();
  for (const s of stores) {
    if (s.step) { const id = s.provider ?? s.name; blok.set(id, [...(blok.get(id) ?? []), s]); continue; }
    const oud = s.oud?.bytes ?? 0;
    uit.set(s.name, s.bytes === null || s.pricePerGbMonth === null ? null : (s.bytes / 1e9) * s.pricePerGbMonth + (oud ? s.oud!.kosten ?? (oud / 1e9) * s.pricePerGbMonth : 0));
  }
  for (const groep of blok.values()) {
    const stap = groep[0].step!, bekend = groep.every((s) => s.bytes !== null);
    const bytes = bekend ? groep.reduce((a, s) => a + s.bytes! + (s.oud?.bytes ?? 0), 0) : 0;
    const samen = bekend ? Math.max(1, Math.ceil(bytes / (stap.gb * 1e9))) * stap.price : null;
    for (const s of groep) uit.set(s.name, samen === null ? null : bytes ? samen * ((s.bytes! + (s.oud?.bytes ?? 0)) / bytes) : samen / groep.length);
  }
  return uit;
}

const dagBedrag = (maand: number | null) => (maand === null ? null : Math.round(maand * PER_DAG * 1e4) / 1e4);

/** Op de leider, na het bijwerken van de kosten: de stand van vandaag vastleggen. */
export function bewaarDag(cluster: ClusterService, servers: { id: string; provider: string; monthly: number | null }[], stores: Maat[], nu = Date.now()) {
  // Een nagebootste cloud in een proef heeft niet altijd een eigen server. Zonder die server valt er niets te bewaren.
  if (!cluster.db || !cluster.self || cluster.raft?.isLeader?.() === false || featureMissing(cluster, KENT)) return;
  if (!cluster.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cost_dagen'").get()) return;
  const dag = dagVan(nu), zet = cluster.db.prepare(`INSERT INTO cost_dagen (dag, soort, id, aanbieder, naam, maand, bedrag, bij)
    VALUES (@dag, @soort, @id, @aanbieder, @naam, @maand, @bedrag, @bij)
    ON CONFLICT (dag, soort, id) DO UPDATE SET aanbieder = excluded.aanbieder, naam = excluded.naam, maand = excluded.maand, bedrag = excluded.bedrag, bij = excluded.bij`);
  const schrijf = cluster.db.transaction(() => {
    const namen = new Map(cluster.nodes().map((n) => [n.id, place(n)]));
    for (const n of servers) {
      zet.run({ dag, soort: "server", id: n.id, aanbieder: n.provider, naam: namen.get(n.id) ?? n.id, maand: n.monthly === null ? null : r2(n.monthly), bedrag: dagBedrag(n.monthly), bij: nu });
    }
    const opslag = opslagMaand(stores);
    for (const s of stores) {
      const m = opslag.get(s.name) ?? null;
      zet.run({ dag, soort: "opslag", id: s.name, aanbieder: s.provider ?? s.name, naam: s.name, maand: m === null ? null : r2(m), bedrag: dagBedrag(m), bij: nu });
    }
    const [jaar, maand, dagdeel] = dag.split("-").map(Number);
    const grens = new Date(Date.UTC(jaar, maand - 1 - KEEP_MONTHS, dagdeel)).toISOString().slice(0, 10);
    cluster.db!.prepare("DELETE FROM cost_dagen WHERE dag < ?").run(grens);
  });
  try { schrijf(); } catch (e) { if (!isNotLeader(e)) throw e; }
}
