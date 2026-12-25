/** Gezin in de zoekbalk: recepten, briefjes, boodschappen en gegevens. Wat alleen voor ouders is, vindt alleen een ouder. */
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { plat, zoekbron, type Zoekresultaat } from "../zoeken.js";
import { dagVan, gezinnenVan, ledenLijst } from "./basis.js";

zoekbron({ soort: "gezin", titel: "Gezin", icoon: "huis", zoek(me, woorden, aantal, vanaf, k) {
  const zeg = (s: string) => vertaalBericht(k.taal, s, { los: true });
  if (!onderdeelAan("thuis", me)) return { totaal: 0, items: [] };
  const alle = gezinnenVan(me).flatMap((g, i): Zoekresultaat[] => {
    const ouder = !!ledenLijst(g.id).find((l) => l.id === me)?.ouder, bij = i ? `@${g.id}` : ""; // in een tweede gezin opent het scherm dat gezin
    const rijen = <T>(sql: string, ...p: unknown[]) => db.prepare(sql).all(g.id, ...p) as T[], past = (...t: string[]) => { const s = plat(t.join(" ")); return woorden.every((w) => s.includes(w)); };
    return [
      ...rijen<{ id: string; naam: string; waarde: string; notitie: string }>(`SELECT id,naam,waarde,notitie FROM gezin_gegevens WHERE user_id=? ${ouder ? "" : "AND ouders=0"} ORDER BY naam COLLATE NOCASE`)
        .filter((x) => past(x.naam, x.waarde, x.notitie)).map((x) => ({ id: x.id, titel: x.naam, sub: zeg("Belangrijke gegevens"), icoon: "info", naar: `#thuis/gegevens/${x.id}${bij}` })),
      ...rijen<{ id: string; naam: string; nodig: string }>("SELECT id,naam,nodig FROM recepten WHERE user_id=? ORDER BY naam COLLATE NOCASE")
        .filter((x) => past(x.naam, x.nodig)).map((x) => ({ id: x.id, titel: x.naam, sub: zeg("Recept"), icoon: "lijst", naar: `#thuis/recepten/${x.id}${bij}` })),
      ...rijen<{ id: string; tekst: string; gemaakt: number }>("SELECT id,tekst,gemaakt FROM prikbord WHERE user_id=? AND (tot IS NULL OR tot>=?) ORDER BY gemaakt DESC", dagVan())
        .filter((x) => past(x.tekst)).map((x) => ({ id: x.id, titel: x.tekst.slice(0, 120), sub: zeg("Prikbord"), datum: x.gemaakt, icoon: "vast", naar: `#thuis/prikbord/${bij}` })),
      ...rijen<{ id: string; naam: string }>("SELECT id,naam FROM boodschappen WHERE user_id=? AND af IS NULL ORDER BY naam")
        .filter((x) => past(x.naam)).map((x) => ({ id: x.id, titel: x.naam, sub: zeg("Op de boodschappenlijst"), icoon: "lijst", naar: `#thuis/boodschappen/${bij}` })),
    ];
  });
  return { totaal: alle.length, items: alle.slice(vanaf, vanaf + aantal) };
} });
