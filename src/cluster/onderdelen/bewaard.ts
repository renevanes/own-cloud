/**
 * De tabellen onderdelen en onderdeel_log. Alleen de leider schrijft, en alleen als er echt iets veranderde: elke wijziging gaat ook naar de
 * andere servers en de back-up.
 */
import { onderdelenDagen } from "../../bewaren.js";
import type { ClusterService } from "../service.js";
import type { Eigen } from "./eigen.js";
import { naamVan } from "./namen.js";
import type { Anders, Daar, Hoort, Rij } from "./samen.js";
import type { Soort, Stand, Waarde } from "./soorten.js";

export interface Bewaard extends Omit<Rij, "los"> { los: boolean; eerst: number; gewijzigd: number; weg: number | null }
interface DbRij { id: string; aanbieder: string; soort: Soort; nummer: string; naam: string; regio: string | null; type: string | null; stand: Stand | null; gb: number | null; maand: number | null; hoort: Hoort; los: number; daar: string | null; hier: string | null; aan: string; anders: string; eerst: number; gewijzigd: number; weg: number | null }
const KOLOMMEN = "id, aanbieder, soort, nummer, naam, regio, type, stand, gb, maand, hoort, los, daar, hier, aan, anders, eerst, gewijzigd, weg";
const uit = (r: DbRij): Bewaard => ({ ...r, los: !!r.los, daar: r.daar ? JSON.parse(r.daar) as Daar : null, hier: r.hier ? JSON.parse(r.hier) as Eigen : null, aan: JSON.parse(r.aan) as string[], anders: JSON.parse(r.anders) as Anders[] });

/** Alles wat er nu is; met `ook` ook wat er niet meer is. */
export const alles = (svc: ClusterService, ook = false): Bewaard[] => ((svc.db?.prepare(`SELECT ${KOLOMMEN} FROM onderdelen ${ook ? "" : "WHERE weg IS NULL"} ORDER BY naam`).all() ?? []) as DbRij[]).map(uit);
export const ruw = (svc: ClusterService, id: string) => JSON.parse((svc.db!.prepare("SELECT ruw FROM onderdelen WHERE id = ?").pluck().get(id) as string | null) ?? "null") as unknown;

/**
 * Voor andere delen van je cloud, zoals Kosten: de lijst uit de tabel, zonder iets aan een aanbieder te vragen. `maand` alleen als de
 * aanbieder bij dit onderdeel zelf een prijs zegt. `los`: het hangt nergens aan en kost misschien onnodig geld.
 */
export const onderdelen = (svc: ClusterService) => alles(svc).map((r) => ({ id: r.id, soort: r.soort, aanbieder: r.aanbieder, regio: r.regio, naam: naamVan(svc, r), type: r.type, gb: r.gb, los: r.los, hoort: r.hoort, maand: r.maand }));
/** Hoeveel er misschien onnodig geld kost. null = nog nooit gekeken. */
export function losse(svc: ClusterService): number | null {
  const [n, los] = svc.db!.prepare("SELECT COUNT(*), COALESCE(SUM(los), 0) FROM onderdelen WHERE weg IS NULL").raw().get() as [number, number];
  return n ? los : null;
}

// ───────── Wat er veranderde ─────────

export interface Wijziging { wat: string; oud: string | null; nieuw: string | null }
/** Verandert vanzelf en vaak, of zegt hetzelfde als iets anders: geen wijziging om te onthouden. */
const STIL = new Set(["bezet", "stand-daar"]);
const tekst = (w: unknown) => (w === undefined || w === null ? null : typeof w === "boolean" ? (w ? "ja" : "nee") : String(w));
/** Van een lijst alleen wat eraf ging en wat erbij kwam. */
const lijsten = (a: Waarde | undefined, b: Waarde | undefined): [string | null, string | null] => {
  if (!Array.isArray(a) && !Array.isArray(b)) return [tekst(a), tekst(b)];
  const x = Array.isArray(a) ? a : a === undefined ? [] : [String(a)], y = Array.isArray(b) ? b : b === undefined ? [] : [String(b)];
  return [x.filter((t) => !y.includes(t)).join("\n") || null, y.filter((t) => !x.includes(t)).join("\n") || null];
};
/** `naam`: van een id naar "soort|naam", zodat later nog te lezen is waar het aan vastzat. */
export function verschil(oud: Rij, nieuw: Rij, naam: (id: string) => string): Wijziging[] {
  const l: Wijziging[] = [], zet = (wat: string, a: unknown, b: unknown) => { const [x, y] = [tekst(a), tekst(b)]; if (x !== null && x !== y) l.push({ wat, oud: x, nieuw: y }); };
  // Wisten we het eerst niet, dan is het geen verandering: we weten het alleen ineens wel.
  for (const k of ["naam", "stand", "type", "regio", "gb", "maand"] as const) zet(k, oud[k], nieuw[k]);
  if (oud.daar && nieuw.daar) {
    zet("cpus", oud.daar.cpus, nieuw.daar.cpus); zet("ram", oud.daar.ramGb, nieuw.daar.ramGb);
    for (const k of new Set([...Object.keys(oud.daar.labels ?? {}), ...Object.keys(nieuw.daar.labels ?? {})])) if ((oud.daar.labels ?? {})[k] !== (nieuw.daar.labels ?? {})[k]) l.push({ wat: "label", oud: k in (oud.daar.labels ?? {}) ? `${k}: ${oud.daar.labels![k]}` : null, nieuw: k in (nieuw.daar.labels ?? {}) ? `${k}: ${nieuw.daar.labels![k]}` : null });
  }
  for (const [a, b] of [[oud.daar?.feiten, nieuw.daar?.feiten], [oud.hier?.feiten, nieuw.hier?.feiten]] as const) if (a && b)
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const [x, y] = lijsten(a[k as never], b[k as never]);
      if (!STIL.has(k) && x !== y && !l.some((w) => w.wat === `feit:${k}`)) l.push({ wat: `feit:${k}`, oud: x, nieuw: y });
    }
  const eraf = oud.aan.filter((id) => !nieuw.aan.includes(id)), erbij = nieuw.aan.filter((id) => !oud.aan.includes(id));
  if (eraf.length || erbij.length) l.push({ wat: "aan", oud: eraf.map(naam).join("\n") || null, nieuw: erbij.map(naam).join("\n") || null });
  return l;
}

/** Waardoor iets veranderde. Weten we het niet zeker, dan zeggen we dat ook: "buiten" is alleen als je cloud zelf niets deed. */
export function waardoor(w: Wijziging, r: Rij, werk: string[]): string {
  if (w.wat === "feit:versie") return "update";
  if (w.wat === "maand") return "prijs";
  if (r.hoort === "account") return "account";
  if (w.wat === "feit:rol") return "wissel";
  if (/^feit:(status|mail-open|fw-stand|cloudadres|doel|map|geldig-van|geldig-tot|uitgever|vingerafdruk|namen)$/.test(w.wat) && r.hier) return "cloud";
  const taak = ["move", "spawn", "remove", "sleep", "drill", "herstart"].find((t) => werk.includes(t));
  if (taak && (taak !== "herstart" || w.wat === "stand")) return `taak:${taak}`;
  // Je cloud zet zelf ook DNS-regels, poorten en labels goed, bijvoorbeeld als een andere server de leiding neemt. Dan zeggen we niet dat iemand anders het deed.
  return r.soort !== "dns" && r.soort !== "firewall" && /^(naam|type|gb|cpus|ram|stand|regio|nieuw|weg|terug|aan|feit:ipv4)$/.test(w.wat) ? "buiten" : "misschien";
}

/**
 * De nieuwe stand bewaren. Wat er niet meer in staat, is weg. `rauw`: technische
 * gegevens van wat net bij de aanbieder is gelezen. `werk`: welke taken er sinds de vorige keer liepen.
 */
export function bewaar(svc: ClusterService, nieuw: Rij[], o: { rauw?: Map<string, string>; werk: string[]; bekend: (aanbieder: string) => boolean; nu: number }) {
  const db = svc.db!, oud = new Map(alles(svc, true).map((r) => [r.id, r])), namen = new Map([...oud.values(), ...nieuw].map((r) => [r.id, `${r.soort}|${r.naam}`])), naam = (id: string) => namen.get(id) ?? "";
  const zet = db.prepare(`INSERT INTO onderdelen (id, aanbieder, soort, nummer, naam, regio, type, stand, gb, maand, hoort, los, daar, hier, aan, anders, ruw, eerst, gewijzigd, weg)
    VALUES (@id, @aanbieder, @soort, @nummer, @naam, @regio, @type, @stand, @gb, @maand, @hoort, @los, @daar, @hier, @aan, @anders, @ruw, @nu, @nu, NULL)
    ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, regio = excluded.regio, type = excluded.type, stand = excluded.stand, gb = excluded.gb, maand = excluded.maand, hoort = excluded.hoort, los = excluded.los,
      daar = excluded.daar, hier = excluded.hier, aan = excluded.aan, anders = excluded.anders, ruw = COALESCE(excluded.ruw, ruw), gewijzigd = CASE WHEN @echt THEN excluded.gewijzigd ELSE gewijzigd END, weg = NULL`);
  const log = db.prepare("INSERT INTO onderdeel_log (onderdeel, at, wat, oud, nieuw, door) VALUES (?, ?, ?, ?, ?, ?)");
  db.transaction(() => {
    for (const r of nieuw) {
      const was = oud.get(r.id), rauw = o.rauw?.get(r.id) ?? null, w = was && !was.weg ? verschil(was, r, naam) : [];
      const vorm = (x: Rij) => JSON.stringify([x.naam, x.regio, x.type, x.stand, x.gb, x.maand, x.hoort, x.los, x.daar, x.hier, x.aan, x.anders]);
      if (was && !was.weg && vorm(was) === vorm(r) && (rauw === null || rauw === db.prepare("SELECT ruw FROM onderdelen WHERE id = ?").pluck().get(r.id))) continue;
      zet.run({ ...r, los: r.los ? 1 : 0, daar: r.daar && JSON.stringify(r.daar), hier: r.hier && JSON.stringify(r.hier), aan: JSON.stringify(r.aan), anders: JSON.stringify(r.anders), ruw: rauw, nu: o.nu, echt: !was || was.weg || w.length ? 1 : 0 });
      for (const x of w) log.run(r.id, o.nu, x.wat, x.oud, x.nieuw, waardoor(x, r, o.werk));
      // De eerste keer dat we bij een aanbieder kijken is alles nieuw voor ons, maar niet echt nieuw.
      if (was?.weg) log.run(r.id, o.nu, "terug", null, null, waardoor({ wat: "terug", oud: null, nieuw: null }, r, o.werk));
      else if (!was && o.bekend(r.aanbieder)) log.run(r.id, o.nu, "nieuw", null, null, waardoor({ wat: "nieuw", oud: null, nieuw: null }, r, o.werk));
    }
    const er = new Set(nieuw.map((r) => r.id)), perWie = new Map(nieuw.filter((r) => r.hier).map((r) => [`${r.soort}|${r.hier!.wie}`, r.id]));
    for (const r of oud.values()) if (!r.weg && !er.has(r.id)) {
      // Hetzelfde ding met een ander nummer: eerst kende alleen je cloud het, nu ook de aanbieder. Dan gaat wat er gebeurde mee.
      const zelfde = r.hier && !r.daar ? perWie.get(`${r.soort}|${r.hier.wie}`) : undefined;
      if (zelfde) {
        db.prepare("DELETE FROM onderdeel_log WHERE onderdeel = ? AND wat = 'nieuw'").run(zelfde);
        db.prepare("UPDATE onderdeel_log SET onderdeel = ? WHERE onderdeel = ?").run(zelfde, r.id); db.prepare("DELETE FROM onderdelen WHERE id = ?").run(r.id); continue;
      }
      db.prepare("UPDATE onderdelen SET weg = ?, gewijzigd = ?, los = 0 WHERE id = ?").run(o.nu, o.nu, r.id);
      log.run(r.id, o.nu, "weg", null, null, waardoor({ wat: "weg", oud: null, nieuw: null }, r, o.werk));
    }
    const grens = o.nu - onderdelenDagen() * 864e5;
    db.prepare("DELETE FROM onderdeel_log WHERE at < ?").run(grens);
    db.prepare("DELETE FROM onderdelen WHERE weg IS NOT NULL AND weg < ?").run(grens);
  })();
}

// ───────── Wat jij zelf deed ─────────

const WEG = "onderdelen_weggehaald";
/** Wat je de laatste tijd zelf weghaalde: id en wanneer. */
export function weggehaaldDoorJou(svc: ClusterService): Record<string, number> { try { return JSON.parse(svc.getSetting(WEG) || "{}") as Record<string, number>; } catch { return {}; } }
export const logJij = (svc: ClusterService, id: string, wat: string, oud: string | null, nieuw: string | null, nu = Date.now()) => svc.db!.prepare("INSERT INTO onderdeel_log (onderdeel, at, wat, oud, nieuw, door) VALUES (?, ?, ?, ?, ?, 'jij')").run(id, nu, wat, oud, nieuw);
/** Dit haalde de eigenaar net weg bij de aanbieder. */
export function merkWeg(svc: ClusterService, id: string, nu = Date.now()) {
  svc.db!.transaction(() => {
    svc.db!.prepare("UPDATE onderdelen SET weg = ?, gewijzigd = ?, los = 0 WHERE id = ?").run(nu, nu, id);
    logJij(svc, id, "weg", null, null, nu);
    svc.setSettingRaw(WEG, JSON.stringify({ ...Object.fromEntries(Object.entries(weggehaaldDoorJou(svc)).filter(([, t]) => nu - t < 864e5)), [id]: nu }));
  })();
}

export interface LogRij { id: number; at: number; wat: string; oud: string | null; nieuw: string | null; door: string }
export const logVan = (svc: ClusterService, id: string, voor: number, aantal: number) => svc.db!.prepare("SELECT id, at, wat, oud, nieuw, door FROM onderdeel_log WHERE onderdeel = ? AND id < ? ORDER BY id DESC LIMIT ?").all(id, voor, aantal) as LogRij[];
