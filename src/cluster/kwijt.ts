/**
 * Bestanden waar je cloud nog naar verwijst, maar die op geen enkele server en in geen enkele opslag te vinden zijn. Dat hoort nooit te
 * gebeuren. Gebeurt het toch, dan staat het bij Gezondheid in plaats van dat de server er in stilte naar blijft zoeken.
 */
import type Database from "better-sqlite3";

const KEREN = 5, NA = 10 * 60_000;
export type Kwijt = { rel: string; soort: string; id: number | null; datum: number | null; waarom: string };

/** Waar een pad bij kan horen, en van wanneer het is. */
const PLEKKEN: [string, string][] = [
  ["mails", "SELECT id, date AS datum FROM messages WHERE raw_path = ?"],
  ["bijlagen", "SELECT m.id, m.date AS datum FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.path = ?"],
  ["foto's en video's", "SELECT id, taken_at AS datum FROM photos WHERE path = ?"],
  ["voorbeelden van foto's", "SELECT id, taken_at AS datum FROM photos WHERE thumb_path = ?"],
  ["bestanden", "SELECT id, updated AS datum FROM files WHERE path = ?"],
  ["oude versies van bestanden", "SELECT id, updated AS datum FROM file_versions WHERE path = ?"],
];

/** Houdt bij waar vergeefs naar gezocht is. Een opslag die niet antwoordt telt niet: dan weten we het niet. */
export class Zoektocht {
  private mis = new Map<string, { n: number; sinds: number; waarom: string }>();
  /** Welke server zei zelf dat hij het niet heeft ("bestand" → servers). */
  private niet = new Map<string, Set<string>>();
  heeftNiet(rel: string, server: string) { this.niet.set(rel, (this.niet.get(rel) ?? new Set()).add(server)); }
  gezocht(rel: string, server: string) { return !!this.niet.get(rel)?.has(server); }
  gevonden(rel: string) { this.mis.delete(rel); this.niet.delete(rel); }
  nergens(rel: string, waarom: string, nu = Date.now()) {
    const w = this.mis.get(rel);
    if (w) { w.n++; w.waarom = waarom; } else if (this.mis.size < 5000) this.mis.set(rel, { n: 1, sinds: nu, waarom });
  }
  /** Wat echt kwijt is: vaak genoeg en lang genoeg gezocht, en er wordt nog naar verwezen. */
  lijst(db: Database.Database, nodig: (rel: string) => boolean, nu = Date.now()): Kwijt[] {
    const uit: Kwijt[] = [];
    for (const [rel, w] of this.mis) {
      if (!nodig(rel)) { this.mis.delete(rel); continue; }
      if (w.n < KEREN || nu - w.sinds < NA) continue;
      let gevonden: Kwijt | null = null;
      for (const [soort, sql] of PLEKKEN) {
        const r = db.prepare(sql).get(rel) as { id: number; datum: number } | undefined;
        if (r) { gevonden = { rel, soort, id: r.id, datum: r.datum, waarom: w.waarom }; break; }
      }
      uit.push(gevonden ?? { rel, soort: "andere bestanden", id: null, datum: null, waarom: w.waarom });
    }
    return uit;
  }
}

/** "40 mails, 14 foto's en video's" */
export function telling(l: Pick<Kwijt, "soort">[]) {
  const n = new Map<string, number>();
  for (const k of l) n.set(k.soort, (n.get(k.soort) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([soort, aantal]) => `${aantal} ${soort}`).join(", ");
}
