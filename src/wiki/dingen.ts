/**
 * Waar een pagina naar wijst, en wat naar een pagina wijst (src/verwijzen.ts). Een verwijzing naar een taak, notitie, bestand of afspraak weet zo zelf hoe het nu heet, en
 * wie er niet bij mag ziet alleen dat er iets staat.
 */
import { access } from "../bestanden/delen.js";
import { db } from "../db.js";
import { notitieAccessSql, takenAccessSql } from "../delen/toegang.js";
import { onderdeelAan } from "../gebruik/index.js";
import { magApp } from "../rechten/stand.js";
import { ding, kanVerwijzen, kent, wijstNaar, type Ding } from "../verwijzen.js";
import { DEEL, magRuimte, RUIMTES } from "./basis.js";
import { adressenIn, dingVan } from "./tekst.js";

const NAAMLOOS = "Pagina zonder titel";
kanVerwijzen(DEEL, (ik, id) => {
  const p = onderdeelAan(DEEL, ik) ? db.prepare("SELECT p.titel, p.ruimte_id, r.name FROM wiki_paginas p JOIN wiki_ruimtes r ON r.id = p.ruimte_id WHERE p.id = ? AND p.deleted_at IS NULL").get(Number(id)) as { titel: string; ruimte_id: number; name: string } | undefined : undefined;
  return p && magRuimte(p.ruimte_id, ik) ? { titel: p.titel || NAAMLOOS, naar: `#deel/${DEEL}/${id}`, icoon: "wiki", sub: p.name } : null;
});
wijstNaar(DEEL, (ik, soort, id) => (!onderdeelAan(DEEL, ik) ? [] : (db.prepare(`SELECT p.id, p.titel, r.name FROM wiki_verwijst v JOIN wiki_paginas p ON p.id = v.pagina_id JOIN wiki_ruimtes r ON r.id = p.ruimte_id
  WHERE v.soort = ? AND v.ding = ? AND p.deleted_at IS NULL AND p.sjabloon = 0 AND p.ruimte_id IN ${RUIMTES} ORDER BY p.titel COLLATE NOCASE, p.id LIMIT 100`).all(soort, id, ik, ik) as { id: number; titel: string; name: string }[])
  .map((p) => ({ id: String(p.id), titel: p.titel || NAAMLOOS, naar: `#deel/${DEEL}/${p.id}`, icoon: "wiki", sub: p.name }))));

// Van de vaste apps. Een onderdeel dat er later bij komt, meldt zich in zijn eigen bestand aan.
kanVerwijzen("taken", (ik, id) => {
  const t = magApp(ik, "taken") ? db.prepare(`SELECT t.title, t.done_at FROM tasks t WHERE t.id = ? AND t.deleted_at IS NULL AND ${takenAccessSql("t")}`).get(Number(id), ik, ik) as { title: string; done_at: number | null } | undefined : undefined;
  return t ? { titel: t.title, naar: `#taken/${id}`, icoon: "taken", ...(t.done_at ? { sub: "klaar" } : {}) } : null;
});
kanVerwijzen("notities", (ik, id) => {
  const n = magApp(ik, "notities") ? db.prepare(`SELECT n.title, substr(n.body, 1, 80) AS begin FROM user_notes n WHERE n.id = ? AND n.deleted_at IS NULL AND ${notitieAccessSql("n")}`).get(Number(id), ik, ik) as { title: string; begin: string } | undefined : undefined;
  return n ? { titel: n.title || n.begin.replace(/\s+/g, " ").trim() || "Notitie zonder titel", naar: `#notities/${id}`, icoon: "notitie" } : null;
});
kanVerwijzen("bestanden", (ik, id) => {
  const f = magApp(ik, "bestanden") ? access(Number(id), ik)?.file : undefined; return f && !f.deleted_at ? { titel: f.name, naar: `#bestanden/${id}`, icoon: f.is_folder ? "map" : "bestand" } : null;
});

/** Hoe alles waar deze tekst naar wijst nu heet. Null: weg, of niet voor deze persoon. Wat niemand bijhoudt staat er niet bij. */
export function dingenIn(tekst: string, ik: number): Record<string, Ding | null> {
  const uit: Record<string, Ding | null> = {}; for (const a of adressenIn(tekst).slice(0, 500)) { const d = dingVan(a); if (d && kent(d.soort)) uit[a] = ding(ik, d.soort, d.id); } return uit;
}
