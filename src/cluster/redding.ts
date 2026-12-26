/**
 * Een server die niet meer op gang komt, helpt zichzelf. Bijwerken gaat normaal via de leider, en die moet de server daarvoor kunnen bereiken.
 * Valt de cloud op een server steeds om door een fout die al is opgelost, dan zou hij die oplossing dus nooit krijgen.
 *  - `redJezelf`: na een paar mislukte starts kijkt de server zelf of er een nieuwere versie is, en vraagt die aan bij de updater op de server.
 *    Komt die niet gezond op, dan zet de updater de vorige terug, net als anders.
 *  - `ruimHalveKopieen` en `ruimDubbele`: elke keer terughalen laat een database achter. Zonder opruimen loopt de schijf vol en lukt terughalen
 *    en bijwerken allebei niet meer. Alleen wat zeker nog ergens anders staat gaat weg.
 * Dit draait vóór het terughalen: laad hier niets wat de database opent.
 */
import fs from "node:fs";
import path from "node:path";
import type { ClusterConfig } from "./config.js";
import type { ClusterService } from "./service.js";

const MIN = 60_000;
/** Zo vaak opgestart in een uur, zonder tussendoor een tijd goed te draaien, is niet meer gewoon. */
export const TE_VAAK = 4;
const GOED_NA = 10 * MIN;

interface Stand { starts: number[]; /** Laatst zelf gezocht. */ gezocht?: number; /** Van toen het nog goed ging: mag deze cloud zichzelf bijwerken, en op welke lijn? */ gezond?: { modus: string; dienst?: string } }
const bestand = (map: string) => path.join(map, "redding.json");
const lees = (map: string): Stand => { try { const s = JSON.parse(fs.readFileSync(bestand(map), "utf8")) as Stand; return Array.isArray(s.starts) ? s : { starts: [] }; } catch { return { starts: [] }; } };
const bewaar = (map: string, s: Stand) => { try { fs.writeFileSync(`${bestand(map)}.tmp`, JSON.stringify(s)); fs.renameSync(`${bestand(map)}.tmp`, bestand(map)); } catch { /* schijf vol: dan zonder */ } };

/** Bij het opstarten. Geeft de versie die is aangevraagd, of null. */
export async function redJezelf(cfg: ClusterConfig, map: string, nu = Date.now()): Promise<string | null> {
  const s = lees(map);
  s.starts = [...s.starts.filter((t) => t <= nu && nu - t < 60 * MIN), nu];
  const zoek = s.starts.length >= TE_VAAK && nu - (s.gezocht ?? 0) > 30 * MIN && !!s.gezond && s.gezond.modus === "auto";
  if (zoek) s.gezocht = nu;
  bewaar(map, s);
  if (!zoek) return null;
  const { modus, dienst } = s.gezond!;
  console.warn(`🛟 ${s.starts.length} keer opgestart in een uur: zelf kijken of er een nieuwere versie is`);
  const werk = async () => {
    const { latestRelease, localNodeInfo, writeUpdateRequest } = await import("./updates.js"), { VERSION, compareVersions } = await import("../version.js");
    const rel = await latestRelease({ cfg, getSetting: (k: string) => ({ update_mode: modus, dienst_report: dienst })[k] } as unknown as ClusterService);
    const hier = localNodeInfo();
    if (!rel || compareVersions(VERSION(), rel.version) !== -1 || !hier.updater) return null;
    if (hier.result && !hier.result.ok && hier.result.version === rel.version) return null; // die kwam hier al eens niet goed op
    writeUpdateRequest({ id: `redding-${rel.version}-${nu.toString(36)}`, app: rel.image, caddy: rel.caddyImage ?? null, version: rel.version });
    console.warn(`🛟 Versie ${rel.version} aangevraagd`);
    return rel.version;
  };
  let klok: NodeJS.Timeout | undefined;
  const teLang = new Promise<null>((r) => { klok = setTimeout(() => r(null), 25_000); });
  return Promise.race([werk().catch((e) => { console.warn("🛟 Zoeken naar een nieuwere versie lukte niet:", (e as Error).message); return null; }), teLang]).finally(() => clearTimeout(klok));
}

/** Draait hij een tijd goed, dan beginnen we met een schone lei. Onthoudt ook wat er straks zonder database nodig is. */
export function onthoudGezond(svc: Pick<ClusterService, "getSetting">, map: string, na = GOED_NA) {
  const schrijf = () => {
    try {
      const modus = svc.getSetting("update_mode") || "auto", dienst = svc.getSetting("dienst_report") || undefined;
      bewaar(map, { starts: [], gezond: { modus, ...(dienst ? { dienst } : {}) } });
    } catch { /* database even dicht: de volgende keer */ }
  };
  setTimeout(schrijf, na).unref();
  setInterval(schrijf, 60 * MIN).unref();
}

/** Een kopie die nog werd opgehaald toen de cloud stopte. Die staat heel in de opslag. */
export function ruimHalveKopieen(map: string) {
  for (const n of fs.readdirSync(map)) if (/^restore-[A-Za-z0-9]{6}$/.test(n)) { try { fs.rmSync(path.join(map, n), { recursive: true }); console.log(`🧹 Halve kopie ${n} opgeruimd`); } catch { /* volgende keer */ } }
}

/**
 * Na het terughalen: een opzij gezette database (orphans/) mag weg als zijn laatste wijzigingen precies zo in de nieuwe database staan. Dan zit er
 * niets in wat nergens anders staat. Bij twijfel blijft hij staan.
 */
export async function ruimDubbele(map: string, dbFile: string) {
  const base = path.join(map, "orphans");
  if (!fs.existsSync(base)) return [];
  const Database = (await import("better-sqlite3")).default, weg: string[] = [];
  const LAATSTE = "SELECT seq, term, ts, tbl, op, data FROM _changelog ORDER BY seq DESC LIMIT 1";
  const nieuw = new Database(dbFile, { readonly: true });
  try {
    for (const n of fs.readdirSync(base)) {
      const f = path.join(base, n, "eigen-cloud.sqlite");
      if (!fs.existsSync(f)) continue;
      try {
        const oud = new Database(f); // niet alleen-lezen: wat nog in de -wal staat hoort erbij
        let rij: { seq: number } | undefined;
        try { rij = oud.prepare(LAATSTE).get() as { seq: number } | undefined; } finally { oud.close(); }
        const hier = rij && nieuw.prepare("SELECT seq, term, ts, tbl, op, data FROM _changelog WHERE seq = ?").get(rij.seq);
        if (hier && JSON.stringify(hier) === JSON.stringify(rij)) { fs.rmSync(path.join(base, n), { recursive: true }); weg.push(n); }
      } catch { /* niet te lezen: laten staan */ }
    }
  } finally { nieuw.close(); }
  if (weg.length) console.log(`🧹 ${weg.length} oude database(s) opgeruimd die helemaal in de nieuwe zit(ten)`);
  return weg;
}
