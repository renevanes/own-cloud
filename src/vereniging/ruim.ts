/** Opruimen: gegevens van wie allang geen lid meer is, en een vereniging die sluit. */
import { contributieDagen, ledenpostDagen, oudledenDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { noteer, plusDagen, verenigingAan } from "./basis.js";

const TABELLEN = ["vereniging_overdrachten", "vereniging_tips", "vereniging_leden", "vereniging_soorten", "vereniging_termijnen", "vereniging_functies", "vereniging_logboek", "vereniging_rondes", "vereniging_posten", "vereniging_betalingen", "vereniging_bankregels", "vereniging_incassos", "vereniging_post", "vereniging_post_aan"];
export const wisVereniging = db.transaction((v: number) => { for (const t of TABELLEN) db.prepare(`DELETE FROM ${t} WHERE groep_id = ?`).run(v); db.prepare("DELETE FROM verenigingen WHERE groep_id = ?").run(v); });

/** Wat er van iemand overblijft: het lidnummer, de soort en van wanneer tot wanneer. Zo kloppen de aantallen van vroeger nog. */
const LEEG="voor='', tussen='', achter='', geboren=NULL, mail='', telefoon='', ouder='', oudermail='', oudertelefoon='', straat='', postcode='', plaats='', land='', teams='[]', reden='', iban='', tenaam='', mandaat='', mandaat_op=NULL, nieuws=0, notitie='', velden='{}'";
/** Elke dag. */
export function ruimOudLeden(nu = dagHier()) {
  const dagen = oudledenDagen(); if (!runtime.isLeader() || !verenigingAan() || !dagen) return;
  const weg = db.prepare("SELECT id, groep_id FROM vereniging_leden WHERE gewist IS NULL AND tot < ? LIMIT 500").all(plusDagen(nu, -dagen)) as { id: number; groep_id: number }[]; if (!weg.length) return;
  db.transaction(() => {
    for (const l of weg) { db.prepare(`UPDATE vereniging_leden SET ${LEEG}, gewist = ?, gewijzigd = ? WHERE id = ?`).run(Date.now(), Date.now(), l.id); db.prepare("DELETE FROM vereniging_logboek WHERE lid_id = ?").run(l.id); }
    for (const v of new Set(weg.map((l) => l.groep_id))) db.prepare("DELETE FROM vereniging_post_aan WHERE groep_id = ? AND EXISTS (SELECT 1 FROM json_each(leden) WHERE value IN (SELECT value FROM json_each(?)))").run(v, JSON.stringify(weg.filter((l) => l.groep_id === v).map((l) => l.id)));
    for (const v of new Set(weg.map((l) => l.groep_id))) noteer(v, null, "gewist", { aantal: weg.filter((l) => l.groep_id === v).length });
  })();
}

const OUD_GELD = ["DELETE FROM vereniging_betalingen WHERE post_id IN (SELECT id FROM vereniging_posten WHERE ronde_id = ?)", "DELETE FROM vereniging_posten WHERE ronde_id = ?", "DELETE FROM vereniging_rondes WHERE id = ?"];
/** Elke dag: contributie van boekjaren die lang genoeg voorbij zijn, met de regels van de bank en de incasso's uit die tijd. */
export function ruimContributie(nu = dagHier()) {
  const dagen = contributieDagen(); if (!runtime.isLeader() || !verenigingAan() || !dagen) return;
  const grens = plusDagen(nu, -dagen), oud = db.prepare("SELECT id FROM vereniging_rondes WHERE tot < ? LIMIT 20").pluck().all(grens) as number[];
  db.transaction(() => {
    for (const id of oud) for (const q of OUD_GELD) db.prepare(q).run(id);
    for (const v of db.prepare("SELECT groep_id FROM verenigingen").pluck().all() as number[]) for (const t of ["vereniging_bankregels", "vereniging_incassos"]) db.prepare(`DELETE FROM ${t} WHERE groep_id = ? AND dag < ?`).run(v, grens);
  })();
}
/** Elke dag: berichten aan leden van lang geleden, met de lijst van wie ze kregen. Wat nog klaarstaat blijft. */
export function ruimLedenpost(nu = Date.now()) {
  const dagen = ledenpostDagen(); if (!runtime.isLeader() || !verenigingAan() || !dagen) return;
  db.transaction(() => { for (const id of db.prepare("SELECT id FROM vereniging_post WHERE stand IN ('weg', 'zelf', 'gestopt') AND gewijzigd < ? LIMIT 200").pluck().all(nu - dagen * 864e5) as number[]) for (const q of ["DELETE FROM vereniging_post_aan WHERE post_id = ?", "DELETE FROM vereniging_post WHERE id = ?"]) db.prepare(q).run(id); })();
}
