/** Wat er over het overzetten bewaard wordt: welk bedrijf, wie er meekomt en welke gedeelde schijven. */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { blocked as koppelenDicht } from "../koppelingen/index.js";
import { registreerVertrek } from "../vertrek/index.js";
import { BEDRIJF_OVER } from "./viadienst.js";

export const DAG = 864e5;
/** Zo lang mag de cloud erbij. Daarna rondt het vanzelf af, tenzij de eigenaar het verlengt. */
export const DUUR = 90 * DAG;
export interface Delen { mail: boolean; agenda: boolean; contacten: boolean; taken: boolean; bestanden: boolean; /** Mail vanaf deze dag (JJJJ-MM-DD); null = alles. */ vanaf: string | null }
export const ALLES: Delen = { mail: true, agenda: true, contacten: true, taken: true, bestanden: true, vanaf: null };
export interface Over {
  koppeling_id: string; user_id: number; naam: string; stand: "lezen" | "kiezen" | "loopt" | "afronden" | "klaar" | "gestopt"; delen: string; mist: string; tot: number; gelezen: number | null; wacht: number; fout: string | null;
  gemaakt: number; gestart: number | null; binnen: number | null; afronden: number | null; klaar: number | null;
}
export interface Mens {
  id: number; koppeling_id: string; extern: string; naam: string; adres: string; uit: number; doel: "niet" | "nieuw" | "bestaand" | "postvak"; lokaal: string; user_id: number | null; stand: "" | "bezig" | "klaar";
  lezer_id: string | null; klaargezet: number | null; gezet: number; aantal: number; gekeken: number | null; beurt: number; wacht: number; fout: string | null; verteld: number | null; klaar: number | null;
}
export interface Schijf {
  id: number; koppeling_id: string; extern: string; naam: string; grootte: number; leden: string; doel: "niet" | "nieuw" | "groep"; user_id: number | null; stand: "" | "bezig" | "klaar"; lezer_id: string | null; aantal: number; fout: string | null; klaar: number | null;
}
registreerVertrek({ id: "bedrijfover", naam: "Een bedrijf overzetten", eigen: true, tabellen: ["bedrijf_over_mail", "bedrijf_over_map", "bedrijf_over_schijf", "bedrijf_over_mens"] });

export const blocked = () => koppelenDicht()
  ?? (runtime.featureMissing(BEDRIJF_OVER) ? "Je servers worden nog bijgewerkt. Een bedrijf overzetten kan zodra alle dataservers de nieuwste versie draaien." : null);

const zet = (tabel: string, sleutel: string) => (id: string | number, v: object) => { const n = Object.keys(v); db.prepare(`UPDATE ${tabel} SET ${n.map((x) => `${x} = ?`).join(", ")} WHERE ${sleutel} = ?`).run(...Object.values(v), id); };
export const zetOver: (id: string, v: Partial<Over>) => void = zet("bedrijf_over", "koppeling_id");
export const zetMens: (id: number, v: Partial<Mens>) => void = zet("bedrijf_over_mens", "id");
export const zetSchijf: (id: number, v: Partial<Schijf>) => void = zet("bedrijf_over_schijf", "id");

/** De laatste keer, ook als die klaar is. Er loopt er nooit meer dan één. */
export const laatste = () => db.prepare("SELECT * FROM bedrijf_over ORDER BY gemaakt DESC LIMIT 1").get() as Over | undefined;
export const LOOPT = ["lezen", "kiezen", "loopt", "afronden"];
export const huidig = () => { const o = laatste(); return o && LOOPT.includes(o.stand) ? o : undefined; };
export const delenVan = (o: Pick<Over, "delen">): Delen => ({ ...ALLES, ...JSON.parse(o.delen) as Partial<Delen> });
export const mensenVan = (id: string, extra = "") => db.prepare(`SELECT * FROM bedrijf_over_mens WHERE koppeling_id = ? ${extra}`).all(id) as Mens[];
export const mensVan = (id: number) => db.prepare("SELECT * FROM bedrijf_over_mens WHERE id = ?").get(id) as Mens | undefined;
export const schijvenVan = (id: string, extra = "") => db.prepare(`SELECT * FROM bedrijf_over_schijf WHERE koppeling_id = ? ${extra}`).all(id) as Schijf[];
/** Een fout in woorden. Zonder eigen zin is het een fout van ons: die komt in het logboek. */
export function zin(e: unknown): string {
  if ((e as { statusCode?: number }).statusCode) return (e as Error).message;
  console.error("bedrijf overzetten:", (e as { code?: string }).code ?? (e as Error).message); return "Er ging iets mis. We proberen het vanzelf opnieuw.";
}
