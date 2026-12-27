/**
 * Alles wat in de ene omgeving hoort in één keer naar een andere, voor als wat je al had verkeerd terechtkwam.
 *
 * Er verandert alleen waar iets hoort; er gaat niets weg en een ander merkt er niets van. Terug kan een week lang: bij elk ding staat
 * in `omgeving_plek` onder `terug:<soort>` waar het vandaan kwam. Zette je het daarna zelf ergens anders neer, dan blijft dat zo.
 */
import { db, getSetting, setSetting } from "../db.js";
import { DINGEN } from "./dingen.js";
import { inOmgevingSql, omgevingen, plekVan, zetPlek, type DingSoort } from "./index.js";

/** `vast` = `van` was je vaste omgeving en `naar` is het geworden. */
interface Terug { van: number; naar: number; op: number; n: number; klaar: boolean; vast: boolean }
const WEEK = 7 * 864e5, STUK = 1000, sleutel = (me: number) => `omgeving-terug:${me}`;
const lees = (me: number): Terug | null => { try { return JSON.parse(getSetting(sleutel(me)) ?? "null") as Terug | null; } catch { return null; } };
const even = () => new Promise<void>((r) => setImmediate(r));

/** Van deze zijn er te veel voor een lijst. Ook wat in de prullenbak ligt gaat mee, anders komt het bij terugzetten op de oude plek. */
const LOS = { foto: ["photos", "1", ""], bestand: ["files", "parent_id IS NULL", "file"], notitie: ["user_notes", "1", "note"] } as const;
type Los = keyof typeof LOS;
const losSql = (me: number, van: number, soort: Los) => {
  const [tabel, boven, deel] = LOS[soort], ik = Number(me);
  return `FROM ${tabel} WHERE ((user_id = ${ik} AND ${boven})${deel ? ` OR id IN (SELECT resource_id FROM resource_shares WHERE kind = '${deel}' AND member_id = ${ik} AND status = 'accepted')` : ""})
    AND ${inOmgevingSql(me, van, soort, `${tabel}.id`, deel ? `${tabel}.user_id` : undefined)}`;
};
const losse = Object.keys(LOS) as Los[], inLijst = (Object.keys(DINGEN) as DingSoort[]).filter((s) => !(s in LOS) && s !== "gesprek");
/** Mail die hier los van zijn postvak staat (gesprek.ts); mail die bij zijn postvak hoort gaat daarmee mee. */
const GESPREKKEN = "FROM omgeving_plek WHERE user_id = ? AND soort = 'gesprek' AND omgeving_id = ?";
const lijst = (me: number, van: number, soort: DingSoort) => DINGEN[soort].lijst(me).filter((d) => plekVan(me, soort, d.id, d.eigenaar)?.id === van).map((d) => d.id);

/** Hoeveel er per soort in deze omgeving hoort. */
export const telling = (me: number, van: number): Record<string, number> => Object.fromEntries([
  ...inLijst.map((s) => [s, lijst(me, van, s).length]), ...losse.map((s) => [s, Number(db.prepare(`SELECT COUNT(*) ${losSql(me, van, s)} AND deleted_at IS NULL`).pluck().get())]),
  ["gesprek", Number(db.prepare(`SELECT COUNT(*) ${GESPREKKEN}`).pluck().get(me, van))],
]) as Record<string, number>;

/** De laatste keer, zolang het nog terug kan. */
export function laatste(me: number): { van: string; naar: string } | null {
  const t = lees(me); if (!t || Date.now() - t.op > WEEK) return null;
  const alle = omgevingen(me), van = alle.find((o) => o.id === t.van), naar = alle.find((o) => o.id === t.naar);
  return van && naar ? { van: van.naam, naar: naar.naam } : null;
}
const maakVast = (me: number, id: number) => { db.prepare("UPDATE omgevingen SET vast = (id = ?) WHERE user_id = ?").run(id, me); };

/** In stukken, zodat de cloud intussen gewoon antwoordt. Breekt het af, dan doet nog een keer hetzelfde de rest. `later` = ook wat er nog bij komt. */
export async function verhuis(me: number, van: number, naar: number, later: boolean): Promise<number> {
  const er = () => { const l = omgevingen(me); return l.some((o) => o.id === van) && l.some((o) => o.id === naar); };
  const oud = lees(me), verder = !!oud && !oud.klaar && oud.van === van && oud.naar === naar; let n = verder ? oud.n : 0;
  const bewaar = (klaar: boolean, vast = false) => setSetting(sleutel(me), JSON.stringify({ van, naar, op: Date.now(), n, klaar, vast } satisfies Terug));
  const zet = (soort: DingSoort, id: number | string) => { zetPlek(me, soort, id, naar); zetPlek(me, `terug:${soort}`, id, van); n++; };
  db.transaction(() => {
    if (!verder) db.prepare("DELETE FROM omgeving_plek WHERE user_id = ? AND soort LIKE 'terug:%'").run(me);
    // Eerst alles opzoeken: verhuist een groep, dan lijkt wat van die groep is al mee te zijn.
    for (const [soort, ids] of inLijst.map((s) => [s, lijst(me, van, s)] as const)) for (const id of ids) zet(soort, id);
    bewaar(false);
  })();
  for (const soort of losse) for (let na = 0; er();) {
    const ids = db.prepare(`SELECT id ${losSql(me, van, soort)} AND id > ? ORDER BY id LIMIT ${STUK}`).pluck().all(na) as number[]; if (!ids.length) break;
    db.transaction(() => { for (const id of ids) zet(soort, id); bewaar(false); })(); na = ids.at(-1)!; await even();
  }
  while (er()) {
    const ids = db.prepare(`SELECT ding ${GESPREKKEN} LIMIT ${STUK}`).pluck().all(me, van) as string[]; if (!ids.length) break;
    db.transaction(() => { for (const id of ids) zet("gesprek", id); bewaar(false); })(); await even();
  }
  db.transaction(() => { const vast = later && er() && omgevingen(me)[0].id === van; if (vast) maakVast(me, naar); bewaar(true, vast); })();
  return n;
}

export async function zetTerug(me: number): Promise<void> {
  const t = lees(me); if (!t || !laatste(me)) throw Object.assign(new Error("Dit kan niet meer terug"), { statusCode: 409 });
  const pak = db.prepare(`SELECT soort, ding FROM omgeving_plek WHERE user_id = ? AND soort LIKE 'terug:%' LIMIT ${STUK}`), weg = db.prepare("DELETE FROM omgeving_plek WHERE user_id = ? AND soort = ? AND ding = ?");
  const zet = db.prepare("UPDATE omgeving_plek SET omgeving_id = ? WHERE user_id = ? AND soort = ? AND ding = ? AND omgeving_id = ?");
  if (t.vast && omgevingen(me)[0].id === t.naar) maakVast(me, t.van);
  for (let l = pak.all(me) as { soort: string; ding: string }[]; l.length; l = pak.all(me) as typeof l) {
    db.transaction(() => { for (const r of l) { zet.run(t.van, me, r.soort.slice(6), r.ding, t.naar); weg.run(me, r.soort, r.ding); } })(); await even();
  }
  db.prepare("DELETE FROM settings WHERE key = ?").run(sleutel(me));
}
