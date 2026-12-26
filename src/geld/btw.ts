/**
 * Btw per kwartaal, in de vakken van de aangifte van de Belastingdienst. Het is een rekenhulp: jij doet de aangifte zelf.
 * Vrijgestelde omzet staat niet in de aangifte. Bedragen gaan naar hele euro's, in je voordeel.
 */
import { db } from "../db.js";
import { hier, maakt } from "../omgevingen/zaken.js";
import { telOp, type Btw, type Regel } from "../facturen/rekenen.js";

export type Vak = "1a" | "1b" | "1e" | "3a" | "3b" | "4a" | "4b" | "5b";
const VAK: Partial<Record<Btw, Vak>> = { hoog: "1a", laag: "1b", nul: "1e", verlegd: "1e", export: "3a", eu: "3b" };
export const EU = /^(AT|BE|BG|CY|CZ|DE|DK|EE|EL|ES|FI|FR|HR|HU|IE|IT|LT|LU|LV|MT|PL|PT|RO|SE|SI|SK|XI)$/;
const VERLEGD = 21;

export const kwartaalVan = (dag: string) => ({ jaar: Number(dag.slice(0, 4)), kwartaal: Math.ceil(Number(dag.slice(5, 7)) / 3) });
export const vorig = (j: number, k: number) => (k === 1 ? { jaar: j - 1, kwartaal: 4 } : { jaar: j, kwartaal: k - 1 });
export function periode(jaar: number, k: number) {
  const dag = (maand: number, d: number) => new Date(Date.UTC(jaar, maand, d)).toISOString().slice(0, 10);
  /** `voor`: de laatste dag van de maand erna; dan moeten de aangifte en de betaling binnen zijn. */
  return { van: dag(k * 3 - 3, 1), tot: dag(k * 3, 0), voor: dag(k * 3 + 1, 0) };
}

const omlaag = (c: number) => Math.floor(c / 100), omhoog = (c: number) => Math.ceil(c / 100);
interface Inkoop { id: string; incl: number; btw: number | null; valuta: string; categorie: string; leverancier: string; kenmerken: string | null }

/** Welke kwartalen je al aangaf. Je eerste bedrijf staat in btw_aangiften, elk ander in btw_zaken. */
export function aangifteVan(me: number, jaar: number, kwartaal: number) {
  const m = maakt(me);
  return (m < 0 ? db.prepare("SELECT dag, saldo FROM btw_zaken WHERE maker = ? AND jaar = ? AND kwartaal = ?") : db.prepare("SELECT dag, saldo FROM btw_aangiften WHERE user_id = ? AND jaar = ? AND kwartaal = ?")).get(m, jaar, kwartaal) as { dag: string; saldo: number } | undefined;
}
export function zetAangifte(me: number, jaar: number, kwartaal: number, a: { dag: string; saldo: number } | null) {
  const m = maakt(me);
  if (!a) (m < 0 ? db.prepare("DELETE FROM btw_zaken WHERE maker = ? AND jaar = ? AND kwartaal = ?") : db.prepare("DELETE FROM btw_aangiften WHERE user_id = ? AND jaar = ? AND kwartaal = ?")).run(m, jaar, kwartaal);
  else if (m < 0) db.prepare("INSERT INTO btw_zaken (maker,user_id,jaar,kwartaal,dag,saldo) VALUES (?,?,?,?,?,?) ON CONFLICT(maker,jaar,kwartaal) DO UPDATE SET dag = excluded.dag, saldo = excluded.saldo").run(m, me, jaar, kwartaal, a.dag, a.saldo);
  else db.prepare("INSERT INTO btw_aangiften (user_id,jaar,kwartaal,dag,saldo) VALUES (?,?,?,?,?) ON CONFLICT(user_id,jaar,kwartaal) DO UPDATE SET dag = excluded.dag, saldo = excluded.saldo").run(me, jaar, kwartaal, a.dag, a.saldo);
}

export function btwOverzicht(me: number, jaar: number, kwartaal: number) {
  const p = periode(jaar, kwartaal), som = new Map<Vak, { omzet: number; btw: number }>(), bij = (v: Vak, omzet: number, btw: number) => { const s = som.get(v) ?? { omzet: 0, btw: 0 }; s.omzet += omzet; s.btw += btw; som.set(v, s); };
  let vrij = 0, kor = false;
  for (const f of db.prepare(`SELECT soort, regels, kop FROM facturen WHERE user_id = ? AND definitief IS NOT NULL AND datum BETWEEN ? AND ?${hier(me, "maker", "maker")}`).all(me, p.van, p.tot) as { soort: string; regels: string; kop: string }[]) {
    const zonder = !!(JSON.parse(f.kop) as { bedrijf: { kor: boolean } }).bedrijf.kor, min = f.soort === "credit" ? -1 : 1; kor ||= zonder;
    for (const x of telOp(JSON.parse(f.regels) as Regel[], zonder).per) { const v = VAK[x.soort]; if (v) bij(v, min * x.grondslag, min * x.btw); else vrij += min * x.grondslag; }
  }
  let eten = 0, zonderBtw = 0, vreemd = 0, verlegd = 0;
  for (const i of db.prepare(`SELECT i.id, i.incl, i.btw, i.valuta, i.categorie, i.leverancier, l.kenmerken FROM inkoop i LEFT JOIN leveranciers l ON l.id = i.leverancier_id WHERE i.user_id = ? AND i.status = 'goed' AND i.datum BETWEEN ? AND ?${hier(me, "inkoop", "i.id")}`).all(me, p.van, p.tot) as Inkoop[]) {
    if (i.valuta !== "EUR") { vreemd++; continue; }
    if (i.btw) { if (i.categorie === "eten") eten += i.btw; else bij("5b", 0, i.btw); continue; }
    // Een buitenlandse leverancier zonder btw op de factuur: dan geef jij de btw aan, en trek je hem meteen weer af.
    const land = (JSON.parse(i.kenmerken ?? "[]") as string[]).find((x) => x.startsWith("b:"))?.slice(2, 4);
    if (land && land !== "NL") { const btw = Math.round((i.incl * VERLEGD) / 100); bij(EU.test(land) ? "4b" : "4a", i.incl, btw); bij("5b", 0, btw); verlegd++; } else if (i.incl) zonderBtw++;
  }
  const vakken = (["1a", "1b", "1e", "3a", "3b", "4a", "4b", "5b"] as Vak[]).filter((v) => som.has(v)).map((vak) => { const s = som.get(vak)!; return { vak, omzet: omlaag(s.omzet), btw: vak === "5b" ? omhoog(s.btw) : omlaag(s.btw) }; });
  const verschuldigd = vakken.filter((v) => v.vak !== "5b").reduce((n, v) => n + v.btw, 0), aftrek = vakken.find((v) => v.vak === "5b")?.btw ?? 0;
  const tel = (sql: string) => db.prepare(sql).pluck().get(me, p.van, p.tot) as number;
  const gedaan = aangifteVan(me, jaar, kwartaal);
  return { jaar, kwartaal, ...p, vakken, verschuldigd, aftrek, saldo: verschuldigd - aftrek, kor, gedaan: gedaan ?? null,
    let: { nakijken: tel(`SELECT COUNT(*) FROM inkoop WHERE user_id = ? AND status = 'nieuw' AND datum BETWEEN ? AND ?${hier(me, "inkoop", "inkoop.id")}`), concepten: tel(`SELECT COUNT(*) FROM facturen WHERE user_id = ? AND definitief IS NULL AND COALESCE(datum, tot) BETWEEN ? AND ?${hier(me, "maker", "maker")}`), vreemd, zonderBtw, verlegd, eten: Math.round(eten), vrij, export: som.has("3a") } };
}
