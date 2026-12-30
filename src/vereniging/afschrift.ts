/**
 * Een bankafschrift naast de contributie leggen. Wat zeker klopt, wordt meteen op betaald gezet; de rest komt met een voorstel op een lijstje.
 *
 * Alleen wat binnenkomt wordt bewaard. Hoort iets niet bij de contributie, dan blijven er alleen de dag en het bedrag van over: van wie de huur of een gift kwam, gaat de ledenlijst niets aan.
 */
import { db } from "../db.js";
import { ibanGoed } from "../facturen/rekenen.js";
import { leesAfschrift } from "../geld/bank.js";
import { plat } from "../plat.js";
import { DAG, fout, noteer, zetVereniging, type Vereniging } from "./basis.js";
import { betaal, OPEN, openVan, post, type Post } from "./contributie.js";
import { incassoGedaan, incassos, storno, terugTeBoeken } from "./incasso.js";

export interface BankRij { groep_id: number; id: string; dag: string; bedrag: number; naam: string; iban: string; tekst: string; stand: "open" | "klaar" | "niet" }
export interface Voorstel { posten: Post[]; zeker: boolean; waarom: "kenmerk" | "rekening" | "naam" }

const kenmerken = (s: string) => [...new Set([...s.matchAll(/(?<![A-Z0-9])C(\d+)[-\s./]{1,2}(\d+)[-\s./]{1,2}(\d+)(?!\d)/gi)].map((m) => `C${m[1]}-${m[2]}-${m[3]}`))];
/** Kijkt per betaling bij wie hij hoort. Eén keer maken voor een heel afschrift: hij leest alle open posten vooraf. */
export function zoeker(v: Vereniging) {
  const open = db.prepare(`SELECT p.*, l.iban AS l_iban, l.achter AS l_achter FROM vereniging_posten p LEFT JOIN vereniging_leden l ON l.id = p.lid_id WHERE p.groep_id = ? AND ${OPEN} > 0 ORDER BY p.verval, p.id`).all(v.id) as (Post & { l_iban: string | null; l_achter: string | null })[];
  const eerder = db.prepare("SELECT DISTINCT p.lid_id FROM vereniging_bankregels r JOIN vereniging_betalingen b ON b.groep_id = r.groep_id AND b.regel = r.id JOIN vereniging_posten p ON p.id = b.post_id WHERE r.groep_id = ? AND r.iban = ? AND r.stand = 'klaar'").pluck();
  const kan = () => open.filter((p) => openVan(p) > 0), som = (l: Post[]) => l.reduce((n, p) => n + openVan(p), 0);
  /** Samen precies dit bedrag: alles wat openstaat, alles wat betaald had moeten zijn, of de oudste die precies past. */
  const past = (l: Post[], r: Pick<BankRij, "bedrag" | "dag">): Post[] | null => { if (!l.length) return null; if (som(l) === r.bedrag) return l; const laat = l.filter((p) => p.verval <= r.dag); if (laat.length && som(laat) === r.bedrag) return laat; const een = l.find((p) => openVan(p) === r.bedrag); return een ? [een] : null; };
  function voor(r: Pick<BankRij, "bedrag" | "dag" | "naam" | "iban" | "tekst">): Voorstel | null {
    const l = kan(), k = kenmerken(r.tekst), met = l.filter((p) => k.includes(p.kenmerk)); if (met.length) return { posten: met, zeker: r.bedrag <= som(met), waarom: "kenmerk" };
    if (r.iban) { const wie = new Set(eerder.all(v.id, r.iban) as number[]), p = past(l.filter((x) => x.l_iban === r.iban || wie.has(x.lid_id)), r); if (p) return { posten: p, zeker: true, waarom: "rekening" }; }
    const woorden = new Set(plat(`${r.naam} ${r.tekst}`).split(/[^\p{L}\p{N}]+/u)), namen = l.filter((p) => { const a = plat(p.l_achter ?? "").split(/[^\p{L}\p{N}]+/u).filter(Boolean); return a.length > 0 && a.every((w) => woorden.has(w)); }), leden = [...new Set(namen.map((p) => p.lid_id))];
    const goed = leden.map((id) => past(namen.filter((p) => p.lid_id === id), r)).filter((x) => x !== null); return goed.length === 1 ? { posten: goed[0]!, zeker: false, waarom: "naam" } : null;
  }
  return { voor, /** Er is net betaald: wat er nu nog openstaat. */ bij: (ids: number[]) => { for (const p of open) if (ids.includes(p.id)) p.betaald = post(p.id)!.betaald; } };
}
/** Het bedrag over de posten verdelen, de oudste eerst. Wat er over is, komt bij de laatste. */
export function verdeel(ik: number | null, r: BankRij, posten: Post[]) {
  let rest = r.bedrag; const l = [...posten].sort((a, b) => a.verval.localeCompare(b.verval) || a.id - b.id);
  l.forEach((p, i) => { const deel = i === l.length - 1 ? rest : Math.min(rest, Math.max(0, openVan(post(p.id)!))); if (deel > 0) betaal(ik, p, { dag: r.dag, bedrag: deel, hoe: "bank", regel: r.id }); rest -= deel; });
  db.prepare("UPDATE vereniging_bankregels SET stand = 'klaar' WHERE groep_id = ? AND id = ?").run(r.groep_id, r.id);
}
export const bankRij = (v: number, id: string) => db.prepare("SELECT * FROM vereniging_bankregels WHERE groep_id = ? AND id = ?").get(v, id) as BankRij | undefined;
export const openRijen = (v: number) => db.prepare("SELECT * FROM vereniging_bankregels WHERE groep_id = ? AND stand = 'open' ORDER BY dag DESC, id LIMIT 2000").all(v) as BankRij[];
export function nietVanOns(r: BankRij) { db.prepare("UPDATE vereniging_bankregels SET stand = 'niet', naam = '', iban = '', tekst = '' WHERE groep_id = ? AND id = ?").run(r.groep_id, r.id); }

export function leesBank(ik: number, v: Vereniging, inhoud: string) {
  const alle = leesAfschrift(inhoud); if (!alle.length) throw fout(400, "Hier staan geen betalingen in die we kunnen lezen. Download bij je bank een afschrift als CAMT.053 of MT940.");
  const rekeningen = [...new Set(alle.map((r) => r.rekening))]; let eigen = v.gegevens.iban, nieuweRekening = false;
  if (!eigen && rekeningen.length === 1 && ibanGoed(rekeningen[0])) { eigen = rekeningen[0]; nieuweRekening = true; }
  if (eigen && !rekeningen.includes(eigen)) throw fout(400, "Dit afschrift is van een andere rekening dan die van de vereniging"); const regels = eigen ? alle.filter((r) => r.rekening === eigen) : alle;
  const zet = db.prepare("INSERT OR IGNORE INTO vereniging_bankregels (groep_id, id, dag, bedrag, naam, iban, tekst, stand, gemaakt) VALUES (?,?,?,?,?,?,?,?,?)"), nu = Date.now(), uit = { gelezen: regels.length, nieuw: 0, betaald: 0, bedrag: 0, terug: 0, incasso: 0 };
  db.transaction(() => {
    if (nieuweRekening) { zetVereniging(v.id, v.naam, { ...v.gegevens, iban: eigen }); noteer(v.id, ik, "rekening"); } const z = zoeker(v), lopend = incassos(v.id).filter((i) => !i.gedaan);
    for (const r of [...regels].sort((a, b) => a.dag.localeCompare(b.dag))) {
      const rij: BankRij = { groep_id: v.id, id: r.id, dag: r.dag, bedrag: r.bedrag, naam: r.naam, iban: r.iban, tekst: r.tekst, stand: "open" };
      if (r.bedrag < 0) { // teruggeboekt: alleen als er een kenmerk van ons in staat waar een incasso voor was
        const p = kenmerken(r.tekst).map((k) => db.prepare("SELECT * FROM vereniging_posten WHERE groep_id = ? AND kenmerk = ?").get(v.id, k) as Post | undefined).find((x) => x && terugTeBoeken(x.id) === -r.bedrag);
        if (p && zet.run(v.id, r.id, r.dag, r.bedrag, r.naam, r.iban, r.tekst, "klaar", nu).changes) { storno(ik, p, r.dag, r.id); uit.nieuw++; uit.terug++; } continue;
      }
      if (!zet.run(v.id, r.id, r.dag, r.bedrag, r.naam, r.iban, r.tekst, "open", nu).changes) continue; uit.nieuw++;
      const i = lopend.findIndex((x) => x.bedrag === r.bedrag && (r.tekst.includes(x.kenmerk) || Math.abs(Date.parse(r.dag) - Date.parse(x.dag)) <= 4 * DAG));
      if (i >= 0) { const x = lopend.splice(i, 1)[0]; incassoGedaan(ik, x, r.dag); db.prepare("UPDATE vereniging_bankregels SET stand = 'klaar' WHERE groep_id = ? AND id = ?").run(v.id, r.id); z.bij(x.regels.map((y) => y.post)); uit.incasso++; continue; }
      const w = z.voor(rij); if (!w?.zeker) continue; verdeel(ik, rij, w.posten); uit.betaald++; uit.bedrag += r.bedrag; z.bij(w.posten.map((p) => p.id));
    }
    if (uit.nieuw) noteer(v.id, ik, "afschrift", { nieuw: uit.nieuw, betaald: uit.betaald });
  })(); return uit;
}
