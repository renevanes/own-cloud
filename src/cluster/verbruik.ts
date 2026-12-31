/**
 * Wat er bij elke aanbieder echt verbruikt is, per maand, en het tegoed dat er nog is. De leider vraagt het de aanbieder (`account` in de
 * adapter, alleen lezen) en bewaart het in de database: zo blijft een maand bekend, ook als de aanbieder hem later niet meer laat zien.
 *
 * Laat een aanbieder het niet zien, dan rekent je cloud het zelf uit met zijn eigen prijslijst (prijzen.ts): elke keer wat er sinds de
 * vorige keer bij kwam. Zo'n maand heeft `geschat` = 1, en wordt vervangen zodra de aanbieder het alsnog geeft.
 */
import { maandVan, type AanbiederRekening, type Maandverbruik } from "../kosten.js";
import { getAdapter } from "./adapters.js";
import { row, type KeyCheck } from "./adapters/check.js";
import type { AccountCosts, Kostendeel, Kostenpost, ProviderAdapter } from "./adapters/types.js";
import { place } from "./places.js";
import type { ProviderCost } from "./costs.js";
import { isNotLeader } from "./fence.js";
import type { ClusterService } from "./service.js";

const UUR = 3600e3, DAG = 24 * UUR;
/** Zo lang na het eind van een maand kan een aanbieder er nog iets aan veranderen. */
const NAKOMEN = 4 * DAG;
/** Zoveel maanden halen we de eerste keer terug. */
const TERUG = 11;

interface Maandrij { aanbieder: string; maand: string; bedrag: number | null; posten: string; geschat: number; gehaald: number; klaar: number }
interface Rekening { aanbieder: string; tegoed: number | null; gelezen: number; gevraagd: number; uitleg: string | null }

const begin = (maand: string) => Date.parse(`${maand}-01T00:00:00Z`);
/** De maand die `n` maanden later begint (of eerder, met een min). */
const erbij = (maand: string, n: number) => { const [j, m] = maand.split("-").map(Number); return new Date(Date.UTC(j, m - 1 + n, 1)).toISOString().slice(0, 7); };
const voorbij = (maand: string, nu: number) => nu > begin(erbij(maand, 1)) + NAKOMEN;

const maandrij = (svc: ClusterService, id: string, maand: string) => svc.db?.prepare("SELECT * FROM verbruik WHERE aanbieder = ? AND maand = ?").get(id, maand) as Maandrij | undefined;
const rekening = (svc: ClusterService, id: string) => svc.db?.prepare("SELECT * FROM aanbieder_rekening WHERE aanbieder = ?").get(id) as Rekening | undefined;
const postenVan = (r: { posten: string }) => JSON.parse(r.posten) as Kostenpost[];

/** Schrijven kan alleen de leider. Is deze server dat net niet meer, dan doet de nieuwe het de volgende ronde. */
function schrijf(doe: () => void) { try { doe(); } catch (e) { if (!isNotLeader(e)) throw e; } }
const zetMaand = (svc: ClusterService, r: Omit<Maandrij, "posten"> & { posten: Kostenpost[] }) => svc.db?.prepare("INSERT OR REPLACE INTO verbruik (aanbieder, maand, bedrag, posten, geschat, gehaald, klaar) VALUES (?,?,?,?,?,?,?)")
  .run(r.aanbieder, r.maand, r.bedrag, JSON.stringify(r.posten), r.geschat, r.gehaald, r.klaar);
const heeftDelen = (svc: ClusterService) => !!svc.db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'verbruik_delen'").get();
function zetDelen(svc: ClusterService, aanbieder: string, maand: string, delen: Kostendeel[] | undefined, verwacht: number | null | undefined) {
  if (!svc.db || !heeftDelen(svc)) return;
  svc.db.prepare("DELETE FROM verbruik_delen WHERE aanbieder = ? AND maand = ?").run(aanbieder, maand);
  const zet = svc.db.prepare("INSERT INTO verbruik_delen (aanbieder, maand, id, naam, bedrag) VALUES (?,?,?,?,?)");
  for (const d of delen ?? []) zet.run(aanbieder, maand, d.id, d.naam, d.bedrag);
  if (typeof verwacht === "number") svc.db.prepare("INSERT OR REPLACE INTO aanbieder_verwacht (aanbieder, bedrag, bij) VALUES (?,?,?)").run(aanbieder, verwacht, Date.now());
}
const deelNaam = (svc: ClusterService, aanbieder: string, id: string, naam: string) => {
  const n = svc.nodes?.().find((x) => x.provider === aanbieder && x.server_id && (x.server_id === id || x.server_id.split("/").includes(id)));
  return n ? place(n) : naam;
};
const zetRekening = (svc: ClusterService, r: Rekening) => svc.db?.prepare("INSERT OR REPLACE INTO aanbieder_rekening (aanbieder, tegoed, gelezen, gevraagd, uitleg) VALUES (?,?,?,?,?)").run(r.aanbieder, r.tegoed, r.gelezen, r.gevraagd, r.uitleg);

/** De adapter en sleutels om het te vragen, of waarom dat niet kan. */
function bron(svc: ClusterService, id: string): { vraag: (maand: string) => Promise<AccountCosts> } | { uitleg?: string } {
  const s = getAdapter(id)?.servers, velden = svc.cfg.providers[id] as Record<string, string> | undefined;
  if (!s?.account) return { uitleg: s?.accountUitleg };
  if (!velden) return { uitleg: "Je cloud heeft geen sleutel van deze aanbieder waarmee hij je verbruik kan lezen." };
  if (velden.api) return {};
  return { vraag: (maand) => s.account!(velden, maand) };
}

/** De regel die zegt dat een sleutel je verbruik niet mag lezen. Het scherm Aanbieders laat die meteen zien. */
export const MAG_NIET = "verbruik-mag-niet";
/**
 * Voor 'Controle van je sleutels': komt je verbruik met deze sleutel binnen? Nooit een afkeuring (`false`), want zonder dit werkt je cloud
 * gewoon en rekent hij het zelf uit. Geldt voor elke aanbieder: een nieuwe adapter hoeft er niets voor te doen.
 */
export async function verbruikCheck(a: ProviderAdapter, velden: Record<string, string>, nu = Date.now()): Promise<KeyCheck[]> {
  const s = a.servers, label = "Verbruik lezen";
  if (velden.api || !s?.account) return []; // geeft de aanbieder het niet door, dan staat dat bij Kosten
  const c = await s.account(velden, maandVan(nu)).catch(() => null);
  return [!c ? row("verbruik", label, null, "Dat was nu niet na te kijken. Je cloud probeert het elk uur opnieuw.") : row(c.magNiet ? MAG_NIET : "verbruik", label, c.uitleg ? null : true, c.uitleg)];
}
/** Een nieuwe sleutel: het verbruik mag meteen opnieuw gevraagd worden, ook als dat met de oude niet mocht. */
export function nieuweSleutel(svc: ClusterService, id: string) {
  for (const k of gevraagd.keys()) if (k.startsWith(`${id}/`)) gevraagd.delete(k);
  schrijf(() => svc.db?.prepare("UPDATE aanbieder_rekening SET gevraagd = 0, uitleg = NULL WHERE aanbieder = ?").run(id));
}

/** Verbruik en tegoed van deze maand bij een aanbieder, uit de database zolang dat jonger is dan `maxOud`. Lukt vragen even niet, dan wat we al hadden. */
export async function ditVerbruik(svc: ClusterService, id: string, maxOud: number, nu = Date.now()): Promise<AccountCosts> {
  const maand = maandVan(nu), b = bron(svc, id), oud = rekening(svc, id);
  if (!("vraag" in b)) return { spent: null, balance: null, uitleg: b.uitleg };
  if (!oud || nu - oud.gevraagd >= maxOud) {
    const c = await b.vraag(maand).catch(() => null);
    schrijf(() => svc.db?.transaction(() => {
      zetRekening(svc, c ? { aanbieder: id, tegoed: c.balance, gelezen: c.uitleg ? oud?.gelezen ?? 0 : nu, gevraagd: nu, uitleg: c.uitleg ?? null } : { aanbieder: id, tegoed: oud?.tegoed ?? null, gelezen: oud?.gelezen ?? 0, gevraagd: nu, uitleg: oud?.uitleg ?? null });
      if (c && c.spent !== null) { zetMaand(svc, { aanbieder: id, maand, bedrag: c.spent, posten: c.posten ?? [], geschat: 0, gehaald: nu, klaar: 0 }); zetDelen(svc, id, maand, c.delen, c.verwacht); }
    })());
    if (c && !svc.db) return c;
  }
  const r = rekening(svc, id), m = maandrij(svc, id, maand);
  return { spent: m && !m.geschat ? m.bedrag : null, balance: r?.tegoed ?? null, uitleg: r?.uitleg ?? undefined };
}

/** Zelf bijhouden wat een aanbieder deze maand kost, als hij het niet laat zien. Geeft wat het tot nu toe is. */
export function schat(svc: ClusterService, p: ProviderCost, gemaakt: { monthly: number | null; created: number }[], nu = Date.now()): number | null {
  if (!svc.db || (p.servers === null && p.storage === null)) return null;
  const maand = maandVan(nu), van = begin(maand), duur = begin(erbij(maand, 1)) - van, r = maandrij(svc, p.id, maand);
  if (r && !r.geschat) return null;
  if (!r && !p.total) return 0;
  if (r && nu - r.gehaald < UUR) return r.bedrag;
  const was = r ? postenVan(r) : [], had = (naam: string) => was.find((x) => x.naam === naam)?.bedrag ?? 0, deel = (sinds: number) => Math.max(0, nu - sinds) / duur;
  // De eerste keer: elke server vanaf dat hij er staat, of vanaf het begin van de maand.
  const servers = r ? had("Servers") + (p.servers ?? 0) * deel(r.gehaald) : gemaakt.reduce((a, s) => a + (s.monthly ?? 0) * deel(Math.max(van, s.created)), 0);
  const opslag = had("Opslag") + (p.storage ?? 0) * deel(r?.gehaald ?? van);
  const verkeer = had("Netwerk en verkeer") + (p.verkeer ?? 0) * deel(r?.gehaald ?? van), tijdelijk = had("Tijdelijke servers") + (p.tijdelijk ?? 0) * deel(r?.gehaald ?? van);
  const posten = [{ naam: "Servers", bedrag: servers }, { naam: "Opslag", bedrag: opslag }, { naam: "Netwerk en verkeer", bedrag: verkeer }, { naam: "Tijdelijke servers", bedrag: tijdelijk }].filter((x) => x.bedrag > 0), bedrag = posten.reduce((a, x) => a + x.bedrag, 0);
  schrijf(() => zetMaand(svc, { aanbieder: p.id, maand, bedrag, posten, geschat: 1, gehaald: nu, klaar: 0 }));
  return bedrag;
}

const gevraagd = new Map<string, number>();
/** Alleen voor tests. */
export const vergeetGevraagd = () => gevraagd.clear();
/** Op de leider, elk uur: eerdere maanden ophalen die nog niet vaststaan. Hooguit drie vragen per aanbieder per keer. */
export async function verbruikRonde(svc: ClusterService, nu = Date.now()): Promise<void> {
  await Promise.all(Object.keys(svc.cfg.providers).map(async (id) => {
    const b = bron(svc, id);
    if (!("vraag" in b) || rekening(svc, id)?.uitleg) return;
    for (let i = 1, keer = 0; i <= TERUG && keer < 3; i++) {
      const maand = erbij(maandVan(nu), -i), key = `${id}/${maand}`;
      if (maandrij(svc, id, maand)?.klaar || nu - (gevraagd.get(key) ?? 0) < (i === 1 ? 6 * UUR : DAG)) continue;
      gevraagd.set(key, nu); keer++;
      const c = await b.vraag(maand).catch(() => null);
      if (!c) continue; // even niet te bereiken: later nog eens
      if (c.uitleg) return;
      const klaar = voorbij(maand, nu) ? 1 : 0;
      // Geeft de aanbieder niets, dan blijft een eigen schatting staan.
      if (c.spent !== null || !maandrij(svc, id, maand)?.geschat) schrijf(() => { zetMaand(svc, { aanbieder: id, maand, bedrag: c.spent, posten: c.posten ?? [], geschat: 0, gehaald: nu, klaar }); zetDelen(svc, id, maand, c.delen, null); });
      else if (klaar) schrijf(() => svc.db!.prepare("UPDATE verbruik SET klaar = 1 WHERE aanbieder = ? AND maand = ?").run(id, maand));
    }
  }));
}

/** Wat aanbieders zelf over een maand opgaven, bij elkaar. null zolang de maand nog kan veranderen, of als geen enkele het laat zien. */
export function maandTotaal(svc: ClusterService, maand: string, nu = Date.now()): number | null {
  if (!voorbij(maand, nu)) return null;
  const r = (svc.db?.prepare("SELECT bedrag FROM verbruik WHERE maand = ? AND geschat = 0 AND bedrag IS NOT NULL").all(maand) ?? []) as { bedrag: number }[];
  return r.length ? r.reduce((a, x) => a + x.bedrag, 0) : null;
}

/** Alle maanden, per aanbieder. */
export const maanden = (svc: ClusterService): Maandverbruik[] => ((svc.db?.prepare("SELECT * FROM verbruik WHERE bedrag > 0 ORDER BY maand DESC, aanbieder").all() ?? []) as Maandrij[])
  .map((r) => ({ maand: r.maand, naam: getAdapter(r.aanbieder)?.name ?? r.aanbieder, bedrag: r.bedrag!, geschat: !!r.geschat }));

/** Alles over één aanbieder, voor het venster in Kosten. */
export function rekeningVan(svc: ClusterService, id: string): AanbiederRekening | null {
  const a = getAdapter(id), r = rekening(svc, id), b = bron(svc, id), rijen = (svc.db?.prepare("SELECT * FROM verbruik WHERE aanbieder = ? AND bedrag > 0 ORDER BY maand DESC").all(id) ?? []) as Maandrij[];
  if (!a && !rijen.length) return null;
  const delen = (maand: string) => !heeftDelen(svc) ? [] : (svc.db!.prepare("SELECT id, naam, bedrag FROM verbruik_delen WHERE aanbieder = ? AND maand = ? ORDER BY bedrag DESC").all(id, maand) as Kostendeel[]).map((d) => ({ naam: deelNaam(svc, id, d.id, d.naam), bedrag: d.bedrag }));
  const verwacht = svc.db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'aanbieder_verwacht'").get() ? (svc.db.prepare("SELECT bedrag FROM aanbieder_verwacht WHERE aanbieder = ?").get(id) as { bedrag: number } | undefined)?.bedrag ?? null : null;
  return { naam: a?.name ?? id, tegoed: r?.tegoed ?? null, gelezen: r?.gelezen || null, uitleg: ("vraag" in b ? r?.uitleg : b.uitleg) ?? null, url: a?.signupUrl || null, verwacht,
    maanden: rijen.map((x) => ({ maand: x.maand, bedrag: x.bedrag!, geschat: !!x.geschat, posten: postenVan(x), delen: delen(x.maand) })) };
}
