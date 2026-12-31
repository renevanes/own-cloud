/**
 * Wat in het archief van een aanbieder staat is niet zomaar te lezen: eerst terugvragen, en dan uren wachten. De dagelijkse controle (backupheel.ts) ziet
 * daar dus alleen dat een bestand er staat. Daarom vraagt je cloud elk kwartaal per opslag een paar bestanden terug, en kijkt hij ze een dag later na. Hij
 * pakt ze willekeurig uit wat die dag aan de beurt was. Het blijft klein, want terugvragen kost geld: bij Scaleway minder dan een tiende cent per keer.
 */
import { GeenAntwoord, haalEnVergelijk } from "./bestandproef.js";
import type { ClusterService } from "./service.js";
import { InArchief, kenmerk, type ObjectStore, type StoreConfig } from "./stores.js";
import { verwijzing, type Verwijzing } from "./verwijzingen.js";

const DAG = 864e5, STAND = "archief_proef";
const KWARTAAL = 90 * DAG, HOOGUIT = 5, HOOGUIT_BYTES = 100e6;
/** Zo lang blijft een bestand leesbaar nadat het uit het archief kwam. Is het dan nog niet gelukt, dan probeert je cloud het met andere. */
const LEESBAAR = 7;

interface Bezig { sinds: number; wacht: string[]; goed: number; mis: number }
/** `at`: wanneer de laatste steekproef klaar was, met hoeveel er goed en niet goed waren. */
export interface ArchiefProef { at?: number; goed?: number; mis?: number; bezig?: Bezig }
type Lees = { getSetting: (key: string) => string | null | undefined };
const alle = (svc: Lees): Record<string, ArchiefProef> => { try { return (JSON.parse(svc.getSetting(STAND) || "{}") as Record<string, ArchiefProef> | null) ?? {}; } catch { return {}; } };
export const archiefProefVan = (svc: Lees, s: StoreConfig): ArchiefProef | null => alle(svc)[kenmerk(s)] ?? null;

/** Willekeurig een paar bestanden, samen niet te groot. */
export function kiesSteekproef<T extends { size: number | null }>(l: T[], kans = Math.random): T[] {
  const over = l.filter((r) => r.size !== null && r.size <= HOOGUIT_BYTES), uit: T[] = []; let bytes = 0;
  while (over.length && uit.length < HOOGUIT) { const [r] = over.splice(Math.floor(kans() * over.length), 1); if (bytes + r.size! <= HOOGUIT_BYTES) { uit.push(r); bytes += r.size!; } }
  return uit;
}

/**
 * Eén stap voor deze opslag: nakijken wat eerder is teruggevraagd, of een nieuwe steekproef beginnen. `gezien`: wat vandaag in het archief bleek te staan.
 * `herstel` kijkt een bestand dat niet klopt nog een keer na en zet het zo nodig opnieuw neer. Geeft hoeveel er stuk is en blijft.
 */
export async function archiefProef(svc: ClusterService, s: ObjectStore, gezien: Verwijzing[], herstel: (r: Verwijzing) => Promise<boolean>, tussendoor: () => Promise<void>, nu = Date.now()): Promise<number> {
  if (!s.uitArchief) return 0;
  const k = kenmerk(s.config), was = alle(svc)[k], p: ArchiefProef = { ...was };
  if (p.bezig) {
    const b: Bezig = { ...p.bezig, wacht: [] };
    for (const rel of p.bezig.wacht) {
      await tussendoor();
      const r = verwijzing(svc.db!, rel); if (!r) continue; // intussen weggegooid
      try { if (await haalEnVergelijk(s, svc.keys.blobs!, r) !== null || await herstel(r)) b.goed++; else b.mis++; } catch (e) {
        if (e instanceof InArchief || e instanceof GeenAntwoord) b.wacht.push(rel); else if (await herstel(r)) b.goed++; else b.mis++;
      }
    }
    if (!b.wacht.length || nu - b.sinds > LEESBAAR * DAG) { delete p.bezig; if (b.goed + b.mis) Object.assign(p, { at: nu, goed: b.goed, mis: b.mis }); } else p.bezig = b;
  } else if (gezien.length && nu - (p.at ?? 0) >= KWARTAAL) {
    const wacht: string[] = [];
    for (const r of kiesSteekproef(gezien)) { await tussendoor(); try { await s.uitArchief(`blobs/${r.p}`, LEESBAAR); wacht.push(r.p); } catch { /* morgen met andere */ } }
    if (wacht.length) p.bezig = { sinds: nu, wacht, goed: 0, mis: 0 };
  }
  if (JSON.stringify(p) !== JSON.stringify(was ?? {}) && svc.raft.isLeader()) {
    const er = new Set(svc.stores.map((x) => kenmerk(x.config)));
    svc.setSettingRaw(STAND, JSON.stringify({ ...Object.fromEntries(Object.entries(alle(svc)).filter(([x]) => er.has(x))), [k]: p }));
  }
  return p.at === nu ? p.mis ?? 0 : 0;
}
