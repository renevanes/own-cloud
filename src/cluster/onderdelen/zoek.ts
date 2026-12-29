/** Je servers, schijven, adressen en opslag in de zoekbalk, alleen voor de eigenaar. Op naam, IP-adres of nummer. */
import { db } from "../../db.js";
import { zoekbron } from "../../zoeken.js";

const ICOON: Record<string, string> = { server: "server", schijf: "opslag", kopie: "kopieer", netwerk: "stekker", firewall: "beveiligd", opslag: "archief", sleutel: "sleutel", certificaat: "slot", overig: "pakket" };
interface Rij { id: string; soort: string; naam: string; daar: string | null; hier: string | null }
zoekbron({ soort: "onderdelen", titel: "Servers en onderdelen", icoon: "server", zoek(_me, woorden, aantal, vanaf, k) {
  // Eén los cijfer of een kort woord komt in bijna elk nummer voor.
  if (!k.eigenaar || !woorden.some((w) => w.length > 2)) return { totaal: 0, items: [] };
  const waar = `weg IS NULL AND ${woorden.map(() => "instr(plat(concat_ws(' ', naam, nummer, type, json_extract(daar, '$.feiten.ipv4'), json_extract(hier, '$.feiten.ipv4'))), ?)").join(" AND ")}`;
  const l = db.prepare(`SELECT id, soort, naam, daar, hier FROM onderdelen WHERE ${waar} ORDER BY hoort = 'cloud' DESC, soort = 'server' DESC, naam`).all(...woorden) as Rij[];
  const ip = (r: Rij) => [r.daar, r.hier].map((x) => (x ? (JSON.parse(x) as { feiten?: { ipv4?: string[] } }).feiten?.ipv4?.[0] : "")).find(Boolean) ?? "";
  return { totaal: l.length, items: l.slice(vanaf, vanaf + aantal).map((r) => ({ id: r.id, titel: r.naam, sub: ip(r) === r.naam ? "" : ip(r), icoon: ICOON[r.soort] ?? "wereld", naar: `#instellingen/onderdelen/${r.id}` })) };
} });
