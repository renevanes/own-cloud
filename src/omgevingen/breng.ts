/**
 * Losse dingen naar een andere omgeving brengen, of er een kopie van maken: één mailgesprek, een stapel foto's of alles wat bij een klant hoort.
 *
 * Een foto, notitie, album of iets dat bovenaan in Bestanden staat krijgt alleen een andere plek in `omgeving_plek`, en een mailgesprek ook
 * (gesprek.ts). Een afspraak, taak of contact gaat naar een agenda, lijst of adresboek van die omgeving; een bestand uit een map komt bovenaan
 * te staan, of in een map die je kiest. Een heel postvak of een hele agenda gaat in één keer (geheel.ts), en alle mail zonder zoekwoord dus ook.
 * Van alles onthouden we wat het was: terugzetten kan zolang iemand dat bij Regels koos (bewaren.ts).
 *
 * Alles gaat in stukken, zodat de cloud intussen gewoon antwoordt; elk stuk staat er meteen helemaal of helemaal niet.
 */
import crypto from "node:crypto";
import { access, kijktMee } from "../bestanden/delen.js";
import { getFile } from "../bestanden/basis.js";
import { change, childByName, copyTree, freeName, pathOf, trash, treeSize } from "../bestanden/store.js";
import { verhuisDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { contactWeg, boekVan, magWijzigen, zetInBoek } from "../contacten/boeken.js";
import { parseVCard } from "../dav.js";
import { bewaarNu } from "../samen/index.js";
import { db } from "../db.js";
import { bestandErbij, erbij } from "../delen/erbij.js";
import { notitieAccessSql, resourceAccess, resourceOwner, takenAccessSql } from "../delen/toegang.js";
import { magDaarheen } from "../kluis/plek.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import type { TaskRow } from "../taken/basis.js";
import { zetTeam } from "../taken/team.js";
import { reserveSpace } from "../work.js";
import { thuisIn } from "./binnen.js";
import { DINGEN } from "./dingen.js";
import { apart, brengApart, brengHeel, gesprekkenVan, HEEL, heelDicht, heelNaam, heelTerug, houd, isHeel, ruimApart, vakkenIn, type Heel } from "./geheel.js";
import { gesprek, losDicht, plekGesprek, zetGesprek } from "./gesprek.js";
import { omgevingen, plekVan, zetPlek, type DingSoort, type Omgeving } from "./index.js";
import { legPlek, naarPlek, plekNu, plekTerug, type Stap } from "./leg.js";
import { alleLos, toonLos, type Filter, type Los } from "./kiezen.js";

const STUK = 250, MAX_KOPIE = 1000, DAG = 864e5;
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const even = () => new Promise<void>((r) => setImmediate(r));
/** Waar het precies in komt: het nummer van een agenda, takenlijst, adresboek (0 = zonder) of map. Zonder keuze zoeken we een goede plek. */
export type Plek = { afspraak?: number; taak?: number; contact?: number; bestand?: number };
/** Zelf aangewezen dingen, of alles wat bij de vraag past behalve `niet`. */
export type Wat = { soort: Los | Heel; ids: (number | string)[] } | { soort: Los; alles: true; niet?: (number | string)[] };
/** `mee`: bij een heel postvak ook de gesprekken die iemand zelf ergens anders zette. */
export interface Opdracht { naar: Omgeving; van?: number; keuze: Wat[]; filter?: Filter; plek?: Plek; kopie?: boolean; mee?: boolean }
interface Werk { me: number; naar: Omgeving; plek: Plek; kopie: boolean; /** Alles van deze soort in deze opdracht: wat in een gekozen map zit gaat al mee. */ alle: Set<string>; mis: (reden: string) => void; foto: Stap[] }

const KIJKEN = "Dit mag je alleen bekijken", ERBIJ_AL = "Dit staat daar al", WEG = "Dit is er niet meer";
const opPlek = (soort: DingSoort) => ({ me, naar }: Werk, id: number | string, eigenaar?: number) => naarPlek(me, soort, id, naar.id, eigenaar);
/** Waar een afspraak, taak of contact in komt. 0 = Mijn taken of Mijn contacten. */
const doel = (w: Werk, los: "afspraak" | "taak" | "contact", soort: DingSoort) => (w.plek[los] ??= thuisIn(w.me, w.naar, soort));

interface Soort {
  /** Alles in `ids` hoort al bij deze persoon of wordt hier nagekeken. */
  breng: (w: Werk, ids: (number | string)[]) => Stap[];
  kopie?: (w: Werk, id: number | string) => Stap[];
  /** false = intussen ergens anders neergezet, gewijzigd of weg: dan blijft het zo. */
  terug: (me: number, s: Stap) => boolean;
  kopieWeg?: (me: number, s: Stap) => boolean;
}
type Afspraak = { id: number; uid: string; calendar_id: number; user_id: number; updated: number };
/** De afspraak zelf, met de keren die apart gewijzigd zijn. */
const reeks = (e: Afspraak) => [e, ...(e.uid.includes("#") ? [] : db.prepare("SELECT id, uid, calendar_id, user_id, updated FROM events WHERE user_id = ? AND uid >= ? AND uid < ?").all(e.user_id, `${e.uid}#`, `${e.uid}$`) as Afspraak[])];
function afspraak(id: number | string): Afspraak | undefined {
  const e = db.prepare("SELECT id, uid, calendar_id, user_id, updated FROM events WHERE id = ?").get(id) as Afspraak | undefined;
  return e?.uid.includes("#") ? db.prepare("SELECT id, uid, calendar_id, user_id, updated FROM events WHERE user_id = ? AND uid = ?").get(e.user_id, e.uid.split("#")[0]) as Afspraak | undefined ?? e : e;
}
function zetAfspraak(e: Afspraak, agenda: number): boolean {
  const eigenaar = resourceOwner("calendar", agenda)!, alle = reeks(e);
  if (eigenaar !== e.user_id && alle.some((x) => db.prepare("SELECT 1 FROM events WHERE user_id = ? AND uid = ?").get(eigenaar, x.uid))) return false;
  for (const x of alle) db.prepare("UPDATE events SET calendar_id = ?, user_id = ?, updated = ? WHERE id = ?").run(agenda, eigenaar, Math.max(Date.now(), (x.updated ?? 0) + 1), x.id);
  return true;
}
const taak = (id: number | string) => db.prepare("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL").get(id) as TaskRow | undefined;
function zetTaak(me: number, t: TaskRow, lijst: number) {
  const eigenaar = lijst ? resourceOwner("tasklist", lijst)! : me;
  if (eigenaar !== t.user_id) db.prepare("UPDATE tasks SET list_id = NULL WHERE id = ?").run(t.id); // eerst los, zodat de oude lijst bij iedereen ververst (src/stand.ts)
  db.prepare("UPDATE tasks SET user_id = ?, list_id = ?, updated = ? WHERE id = ?").run(eigenaar, lijst || null, Math.max(Date.now(), t.updated + 1), t.id);
  zetTeam(me, taak(t.id)!, {});
}
const KOPIE_LEEG = new Set(["id", "reminded_at"]);
/** Dezelfde rij nog eens, met andere waarden waar dat moet. */
function dubbel(tabel: "events" | "tasks" | "user_notes", id: number, anders: Record<string, unknown>): number {
  const rij = db.prepare(`SELECT * FROM ${tabel} WHERE id = ?`).get(id) as Record<string, unknown>, nieuw = Object.fromEntries(Object.entries({ ...rij, ...anders }).filter(([k]) => !KOPIE_LEEG.has(k))), k = Object.keys(nieuw);
  return Number(db.prepare(`INSERT INTO ${tabel} (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).run(...Object.values(nieuw)).lastInsertRowid);
}

const SOORT: Record<Los, Soort> = {
  bericht: {
    breng: ({ me, naar, mis }, ids) => {
      const vakken = new Set(mijnPostvakken(me)), rijen = db.prepare("SELECT DISTINCT user_id, thread_key FROM messages WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)) as { user_id: number; thread_key: string | null }[];
      return rijen.flatMap((m): Stap[] => {
        if (!vakken.has(m.user_id)) { mis(WEG); return []; }
        if (plekGesprek(me, m.user_id, m.thread_key)?.id === naar.id) return [];
        const ding = gesprek(m.user_id, m.thread_key), was = plekNu(me, "gesprek", ding); zetGesprek(me, m.user_id, m.thread_key, naar.id); return [[ding, was, plekNu(me, "gesprek", ding)]];
      });
    },
    terug: (me, s) => plekTerug(me, "gesprek", s),
  },
  afspraak: {
    breng: (w, ids) => {
      const naar = doel(w, "afspraak", "agenda"), uit = ids.flatMap((id): Stap[] => {
        const e = afspraak(id); if (!e || !resourceAccess("calendar", e.calendar_id, w.me)) { w.mis(WEG); return []; }
        if (!resourceAccess("calendar", e.calendar_id, w.me, true)) { w.mis(KIJKEN); return []; }
        if (e.calendar_id === naar) return [];
        if (!zetAfspraak(e, naar)) { w.mis(ERBIJ_AL); return []; } return [[e.id, e.calendar_id, naar]];
      });
      erbij("calendar", naar, uit.map((s) => s[0]), w.me); return uit;
    },
    // Een kopie heeft geen gasten: die zijn al uitgenodigd.
    kopie: (w, id) => {
      const naar = doel(w, "afspraak", "agenda"), e = afspraak(id); if (!e || !resourceAccess("calendar", e.calendar_id, w.me)) { w.mis(WEG); return []; }
      const nieuw = crypto.randomUUID(), nu = Date.now(), eigenaar = resourceOwner("calendar", naar)!, los = e.uid.includes("#");
      const [eerste] = reeks(e).map((x) => dubbel("events", x.id, { uid: x === e || los ? nieuw : `${nieuw}#${x.uid.slice(e.uid.length + 1)}`, calendar_id: naar, user_id: eigenaar, updated: nu }));
      erbij("calendar", naar, [eerste], w.me); return [[eerste, 0, naar, nu]];
    },
    terug: (me, [id, was, nu]) => { const e = afspraak(id); return !!e && e.calendar_id === nu && resourceAccess("calendar", was, me, true) && resourceAccess("calendar", nu, me, true) && zetAfspraak(e, was); },
    kopieWeg: (me, [id, , , op]) => { const e = afspraak(id); if (!e || e.updated !== op || !resourceAccess("calendar", e.calendar_id, me, true)) return false; for (const x of reeks(e)) db.prepare("DELETE FROM events WHERE id = ?").run(x.id); return true; },
  },
  taak: {
    breng: (w, ids) => {
      const naar = doel(w, "taak", "takenlijst"), uit = ids.flatMap((id): Stap[] => {
        const t = taak(id); if (!t || !db.prepare(`SELECT 1 FROM tasks t WHERE t.id = ? AND ${takenAccessSql("t")}`).get(t.id, w.me, w.me)) { w.mis(WEG); return []; }
        if (t.user_id !== w.me && !resourceAccess("tasklist", t.list_id, w.me, true)) { w.mis(KIJKEN); return []; }
        if ((t.list_id ?? 0) === naar) return []; zetTaak(w.me, t, naar); return [[t.id, t.list_id ?? 0, naar]];
      });
      if (naar) erbij("tasklist", naar, uit.map((s) => s[0]), w.me); return uit;
    },
    kopie: (w, id) => {
      const naar = doel(w, "taak", "takenlijst"), t = taak(id), nu = Date.now(); if (!t || !db.prepare(`SELECT 1 FROM tasks t WHERE t.id = ? AND ${takenAccessSql("t")}`).get(t.id, w.me, w.me)) { w.mis(WEG); return []; }
      const nieuw = dubbel("tasks", t.id, { list_id: naar || null, user_id: naar ? resourceOwner("tasklist", naar) : w.me, created: nu, updated: nu }); if (naar) erbij("tasklist", naar, [nieuw], w.me); return [[nieuw, 0, naar, nu]];
    },
    terug: (me, [id, was, nu]) => { const t = taak(id); if (!t || (t.list_id ?? 0) !== nu || (was && !resourceAccess("tasklist", was, me, true)) || (t.user_id !== me && !resourceAccess("tasklist", nu, me, true))) return false; zetTaak(me, t, was); return true; },
    kopieWeg: (me, [id, , , op]) => { const t = taak(id); if (!t || t.updated !== op || (t.user_id !== me && !resourceAccess("tasklist", t.list_id, me, true))) return false; db.prepare("UPDATE tasks SET deleted_at = ?, updated = ? WHERE id = ?").run(Date.now(), Date.now(), t.id); return true; },
  },
  contact: {
    breng: (w, ids) => ids.flatMap((id): Stap[] => {
      const c = String(id), naar = doel(w, "contact", "adresboek"), was = boekVan(c) ?? 0; if (was === naar && db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(c)) return [];
      try { if (magWijzigen(c, w.me) === null) { w.mis(WEG); return []; } } catch { w.mis(KIJKEN); return []; }
      zetInBoek(c, naar || null, w.me); return [[c, was, naar]];
    }),
    kopie: (w, id) => {
      const naar = doel(w, "contact", "adresboek"), van = magLezen(w.me, String(id)); if (!van) { w.mis(WEG); return []; }
      const nieuw = crypto.randomUUID(), c = parseVCard(van.replace(/^((?:[^:;\r\n]+\.)?UID)[^\r\n]*(\r?\n[ \t][^\r\n]*)*/im, `UID:${nieuw}`), nieuw);
      db.prepare("INSERT INTO contacts VALUES (?,?,?,?,?,?,1,?)").run(nieuw, w.me, c.name, c.email, c.phone, c.data, Date.now()); if (naar) zetInBoek(nieuw, naar, w.me); return [[nieuw, 0, naar]];
    },
    terug: (me, [id, was, nu]) => { const c = String(id); try { if ((boekVan(c) ?? 0) !== nu || magWijzigen(c, me) === null || (was && !resourceAccess("addressbook", was, me, true))) return false; } catch { return false; } zetInBoek(c, was || null, me, true); return true; },
    kopieWeg: (me, [id]) => { const c = String(id); try { if (magWijzigen(c, me) === null || db.prepare("SELECT revision FROM contacts WHERE id = ?").pluck().get(c) !== 1) return false; } catch { return false; } contactWeg(c); return true; },
  },
  notitie: {
    breng: (w, ids) => ids.flatMap((id) => { const van = resourceOwner("note", id); if (van === null || !resourceAccess("note", id, w.me)) { w.mis(WEG); return []; } return opPlek("notitie")(w, id, van); }),
    kopie: (w, id) => {
      bewaarNu("notitie", Number(id));
      if (!db.prepare(`SELECT 1 FROM user_notes n WHERE n.id = ? AND n.deleted_at IS NULL AND ${notitieAccessSql("n")}`).get(id, w.me, w.me)) { w.mis(WEG); return []; }
      const nu = Date.now(), nieuw = dubbel("user_notes", Number(id), { user_id: w.me, pinned: 0, created: nu, updated: nu }); zetPlek(w.me, "notitie", nieuw, w.naar.id); return [[nieuw, 0, w.naar.id, nu]];
    },
    terug: (me, s) => plekTerug(me, "notitie", s),
    kopieWeg: (me, [id, , , op]) => db.prepare("UPDATE user_notes SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL AND updated = ?").run(Date.now(), id, me, op).changes > 0,
  },
  bestand: {
    breng: (w, ids) => ids.flatMap((id): Stap[] => {
      const { me, naar } = w, f = getFile(Number(id)), a = access(id, me), map = w.plek.bestand ?? 0; if (!f || !a || f.deleted_at) { w.mis(WEG); return []; }
      if (f.parent_id !== null && pathOf(db, f.parent_id).some((p) => w.alle.has(String(p.id)))) return [];
      // Wat een ander deelt krijgt bij jou een andere plek; het bestand zelf blijft waar het staat.
      if (!a.owner) { if (a.root !== f.id) { w.mis("Dit staat in een map van iemand anders. Die map kun je wel als geheel verplaatsen."); return []; } return opPlek("bestand")(w, f.id, f.user_id); }
      if (!map && f.parent_id === null) return opPlek("bestand")(w, f.id, me);
      if (map ? f.parent_id === map : plekVan(me, "bestand", pathOf(db, f.parent_id)[0].id, me)?.id === naar.id) return [];
      const was = plekNu(me, "bestand", f.id), uit = f.parent_id ?? 0;
      try { magDaarheen(me, f.id, map, kijktMee); change(f, { parent: map || null, name: freeName(me, map || null, f.name, !!f.is_folder) }); } catch (e) { if (!(e as { statusCode?: number }).statusCode) throw e; w.mis((e as Error).message); return []; }
      if (map) bestandErbij(f.id, me, f.parent_id); else zetPlek(me, "bestand", f.id, naar.id);
      return [[f.id, was, map ? 0 : naar.id, uit, map, f.name]];
    }),
    kopie: (w, id) => {
      const { me, naar } = w, f = getFile(Number(id)), map = w.plek.bestand || null; if (!f || f.deleted_at || !access(id, me)) { w.mis(WEG); return []; }
      if (f.parent_id !== null && pathOf(db, f.parent_id).some((p) => w.alle.has(String(p.id)))) return [];
      const vrij = reserveSpace(me, treeSize(f.id)), naam = freeName(me, map, f.name, !!f.is_folder);
      try { copyTree(f, me, map, naam); } finally { vrij(); }
      const nieuw = childByName(me, map, naam)!; if (map) bestandErbij(nieuw.id, me); else zetPlek(me, "bestand", nieuw.id, naar.id); return [[nieuw.id, 0, naar.id]];
    },
    terug: (me, s) => {
      const [id, was, , uit, map, naam] = s; if (uit === undefined) return plekTerug(me, "bestand", s);
      const f = getFile(Number(id)); if (!f || f.deleted_at || f.user_id !== me || (f.parent_id ?? 0) !== map) return false;
      const terug = Number(uit) || null, ouder = terug === null ? null : getFile(terug); if (terug !== null && (!ouder || ouder.deleted_at)) return false;
      change(f, { parent: terug, name: freeName(me, terug, String(naam), !!f.is_folder, f.id) }); legPlek(me, "bestand", f.id, terug === null ? was : 0); return true;
    },
    kopieWeg: (me, [id]) => { const f = getFile(Number(id)); if (!f || f.deleted_at || f.user_id !== me) return false; trash(f); return true; },
  },
  foto: {
    breng: (w, ids) => ids.flatMap((id) => (DINGEN.foto.mag!(w.me, id) ? opPlek("foto")(w, id) : (w.mis(WEG), []))),
    terug: (me, s) => plekTerug(me, "foto", s),
  },
  // Je eigen foto's uit het album gaan mee, ook als ze nog in een ander album staan.
  album: {
    breng: (w, ids) => ids.flatMap((id) => {
      const van = resourceOwner("album", id); if (van === null || !resourceAccess("album", id, w.me)) { w.mis(WEG); return []; }
      for (const p of db.prepare("SELECT p.id FROM album_photos ap JOIN photos p ON p.id = ap.photo_id WHERE ap.album_id = ? AND p.user_id = ?").pluck().all(id, w.me) as number[]) w.foto.push(...opPlek("foto")(w, p));
      return opPlek("album")(w, id, van);
    }),
    terug: (me, s) => plekTerug(me, "album", s),
  },
};
const magLezen = (me: number, contact: string) => { try { return magWijzigen(contact, me) !== null ? db.prepare("SELECT vcard FROM contacts WHERE id = ?").pluck().get(contact) as string : null; } catch { return db.prepare("SELECT vcard FROM contacts WHERE id = ?").pluck().get(contact) as string; } };
export const kanKopie = (soort: Los) => !!SOORT[soort].kopie;

/** "gesprek" = wat er bij een heel postvak aan aparte gesprekken veranderde. */
type StapSoort = Los | Heel | "gesprek";
const bewaarStappen = (id: string, me: number, soort: StapSoort, stappen: Stap[]) => { if (stappen.length) db.prepare("INSERT INTO omgeving_verhuis_stap (verhuis_id, nr, user_id, soort, stappen) VALUES (?, (SELECT COALESCE(MAX(nr), 0) + 1 FROM omgeving_verhuis_stap WHERE verhuis_id = ?), ?, ?, ?)").run(id, id, me, soort, JSON.stringify(stappen)); };
/** Mag je hier iets in zetten, en hoort het bij de omgeving waar je het heen brengt? */
function controleerPlek(me: number, naar: Omgeving, plek: Plek) {
  for (const [los, soort, deel] of [["afspraak", "agenda", "calendar"], ["taak", "takenlijst", "tasklist"], ["contact", "adresboek", "addressbook"]] as const) {
    const id = plek[los]; if (id === undefined) continue;
    if ((id && !resourceAccess(deel, id, me, true)) || (!id && soort === "agenda") || plekVan(me, soort, id, id ? resourceOwner(deel, id)! : me)?.id !== naar.id) throw fail(400, "Kies een andere plek. Hier kan het niet in.");
  }
  if (plek.bestand) { const f = getFile(plek.bestand); if (!f || f.user_id !== me || !f.is_folder || f.deleted_at || plekVan(me, "bestand", pathOf(db, f.id)[0].id, me)?.id !== naar.id) throw fail(400, "Kies een andere map. Hier kan het niet in."); }
}

type Geteld = Partial<Record<Los | Heel, number>>;
export interface Uitkomst { id: string | null; aantal: Geteld; over: { reden: string; aantal: number }[]; /** Is het er één, hoe die heet. */ naam: string }
export async function breng(me: number, o: Opdracht): Promise<Uitkomst> {
  const { naar, kopie = false, filter = {}, mee = false } = o, plek = { ...o.plek }; controleerPlek(me, naar, plek);
  if (o.keuze.some((k) => "alles" in k) && !omgevingen(me).some((x) => x.id === o.van)) throw fail(400, "Kies uit welke omgeving het komt");
  const heel = o.keuze.flatMap((k) => (!("alles" in k) && isHeel(k.soort) && k.ids.length ? [{ soort: k.soort, ids: [...new Set(k.ids)] }] : [])), dicht = heelDicht(); if (heel.length && dicht) throw fail(503, dicht);
  // Alle mail, zonder zoekwoord of tijd: dan gaan de postvakken zelf, en niet tienduizenden gesprekken elk apart. Wat iemand uitvinkte, blijft.
  const mail = !kopie && !dicht && filter.q === undefined && filter.van === undefined && filter.tot === undefined ? o.keuze.find((k): k is Extract<Wat, { alles: true }> => "alles" in k && k.soort === "bericht") : undefined, van = mail ? o.van! : undefined;
  const blijft = mail ? gesprekkenVan(mail.niet ?? []) : new Set<string>(), vakken = van ? vakkenIn(me, van) : []; if (vakken.length) heel.push({ soort: "postvak", ids: vakken });
  const werk = (await Promise.all(o.keuze.map(async (k) => { if (k === mail || isHeel(k.soort)) return []; const soort = k.soort, niet = new Set("alles" in k ? (k.niet ?? []).map(String) : []); return [{ soort, ids: [...new Set("alles" in k ? (await alleLos(me, o.van!, soort, filter)).filter((id) => !niet.has(String(id))) : k.ids)] }]; }))).flat().filter((k) => k.ids.length);
  const los = werk.reduce((n, k) => n + k.ids.length, 0), totaal = los + heel.reduce((n, k) => n + k.ids.length, 0); if (!totaal && !mail) throw fail(400, "Kies eerst wat je wilt verplaatsen");
  if (kopie && (heel.length || werk.some((k) => !kanKopie(k.soort)))) throw fail(400, "Van mail, foto's en albums kun je geen kopie maken. Die kun je wel verplaatsen.");
  if (kopie && totaal > MAX_KOPIE) throw fail(400, `Je kunt hooguit ${MAX_KOPIE} dingen tegelijk kopiëren`);
  const id = crypto.randomUUID(), aantal: Geteld = {}, over = new Map<string, number>(), naam = totaal !== 1 ? "" : heel.length ? heelNaam(me, heel[0].soort, heel[0].ids[0]) ?? "" : toonLos(me, werk[0].soort, werk[0].ids)[0]?.titel ?? "";
  let begonnen = false;
  /** Eén stuk: alles erin staat er meteen helemaal, met erbij hoe het terug kan. Wat bij `gesprek` staat hoort bij zijn postvak en telt niet apart. */
  async function stuk(soort: StapSoort, doe: (w: Werk) => Stap[], alle = new Set<string>()) {
    if (!omgevingen(me).some((x) => x.id === naar.id)) throw fail(404, "Deze omgeving bestaat niet meer");
    db.transaction(() => {
      const w: Werk = { me, naar, plek, kopie, alle, mis: (r) => over.set(r, (over.get(r) ?? 0) + 1), foto: [] }, stappen = doe(w); if (!stappen.length && !w.foto.length) return;
      if (soort !== "gesprek") aantal[soort] = (aantal[soort] ?? 0) + stappen.length;
      if (!begonnen) db.prepare("INSERT INTO omgeving_verhuis (id, user_id, van, naar, kopie, naam, aantal, op) VALUES (?,?,?,?,?,?,?,?)").run(id, me, o.van ?? null, naar.id, Number(kopie), naam.slice(0, 200), JSON.stringify(aantal), Date.now());
      else db.prepare("UPDATE omgeving_verhuis SET aantal = ? WHERE id = ?").run(JSON.stringify(aantal), id);
      begonnen = true; bewaarStappen(id, me, soort, stappen); bewaarStappen(id, me, "foto", w.foto);
    })();
    await even();
  }
  const uit = new Map(heel.flatMap((k) => (k.soort === "postvak" ? k.ids.map((p) => [Number(p), plekVan(me, "postvak", p, Number(p))?.id] as const) : [])));
  // Eerst wat achterblijft, dan het postvak zelf: zo staat er nooit even iets op de verkeerde plek. En het postvak gaat als laatste terug.
  if (blijft.size) await stuk("gesprek", () => houd(me, [...blijft].filter((g) => vakken.some((p) => g.startsWith(`${p}:`))), van!));
  for (const { soort, ids } of heel) await stuk(soort, (w) => ids.flatMap((x) => brengHeel(me, soort, x, naar.id) ?? (w.mis(WEG), [])));
  // Hoorde het postvak hier al, dan komen alleen de gesprekken terug die ergens anders stonden. Die tellen dan wel.
  for (const [p, was] of uit) if (plekVan(me, "postvak", p, p)?.id === naar.id) for (const rijen of apart(me, p)) await stuk(was === naar.id ? "bericht" : "gesprek", () => ruimApart(me, rijen, naar.id, was, mee, blijft));
  if (van) for (const p of mijnPostvakken(me)) if (!uit.has(p)) for (const rijen of apart(me, p)) await stuk("bericht", () => brengApart(me, rijen, van, naar, blijft));
  for (const { soort, ids } of werk) {
    const alle = new Set(soort === "bestand" ? ids.map(String) : []);
    for (let i = 0; i < ids.length; i += STUK) { const deel = ids.slice(i, i + STUK); await stuk(soort, (w) => (kopie ? deel.flatMap((x) => SOORT[soort].kopie!(w, x)) : SOORT[soort].breng(w, deel)), alle); }
  }
  return { id: begonnen ? id : null, aantal, over: [...over].map(([reden, n]) => ({ reden, aantal: n })), naam };
}

interface Rij { id: string; van: number | null; naar: number; kopie: number; naam: string; aantal: string; op: number }
/** Wat je verplaatste en nog terug kan, het laatste eerst. */
export function verplaatst(me: number, nu = Date.now()) {
  const namen = new Map(omgevingen(me).map((o) => [o.id, o.naam]));
  return (db.prepare("SELECT id, van, naar, kopie, naam, aantal, op FROM omgeving_verhuis WHERE user_id = ? AND op > ? ORDER BY op DESC, rowid DESC LIMIT 100").all(me, nu - verhuisDagen(me) * DAG) as Rij[])
    .map((r) => ({ id: r.id, van: (r.van && namen.get(r.van)) || null, naar: namen.get(r.naar) ?? null, kopie: !!r.kopie, naam: r.naam, aantal: JSON.parse(r.aantal) as Record<string, number>, op: r.op }));
}
/** Alles van één keer terug. Wat je daarna zelf ergens anders neerzette of wijzigde, blijft zo. Breekt het af, dan doet nog een keer de rest. */
export async function zetVerplaatstTerug(me: number, id: string): Promise<{ terug: number; blijft: number }> {
  const v = db.prepare("SELECT kopie FROM omgeving_verhuis WHERE id = ? AND user_id = ? AND op > ?").get(id, me, Date.now() - verhuisDagen(me) * DAG) as { kopie: number } | undefined; if (!v) throw fail(409, "Dit kan niet meer terug");
  const pak = db.prepare("SELECT nr, soort, stappen FROM omgeving_verhuis_stap WHERE verhuis_id = ? ORDER BY nr DESC LIMIT 1"), uit = { terug: 0, blijft: 0 };
  for (let r = pak.get(id) as { nr: number; soort: StapSoort; stappen: string } | undefined; r; r = pak.get(id) as typeof r) {
    const { nr, soort, stappen } = r, werk = soort === "gesprek" || isHeel(soort) ? (wie: number, s: Stap) => heelTerug(wie, soort, s) : v.kopie ? SOORT[soort].kopieWeg! : SOORT[soort].terug;
    // Mag iets niet terug, bijvoorbeeld omdat je cloud het moet bewaren, dan gaat de rest gewoon door.
    const doe = (s: Stap) => { try { return db.transaction(() => werk(me, s))(); } catch (e) { if (!(e as { statusCode?: number }).statusCode) throw e; return false; } };
    db.transaction(() => { for (const s of (JSON.parse(stappen) as Stap[]).reverse()) { if (doe(s)) uit.terug++; else uit.blijft++; } db.prepare("DELETE FROM omgeving_verhuis_stap WHERE verhuis_id = ? AND nr = ?").run(id, nr); })();
    await even();
  }
  db.prepare("DELETE FROM omgeving_verhuis WHERE id = ?").run(id);
  return uit;
}

/** Is alle mail van dit gesprek weg? */
const LEEG = "NOT EXISTS (SELECT 1 FROM messages m WHERE m.user_id = CAST(ding AS INTEGER) AND m.thread_key = substr(ding, instr(ding, ':') + 1))";
/**
 * Wat te oud is om nog terug te zetten, en gesprekken waarvan alle mail weg is. Die gesprekken in stukjes: alles in één vraag duurde op een
 * koude schijf ruim vier seconden, en zolang wacht iedereen.
 */
export async function ruimVerplaatst(nu = Date.now()) {
  if (!runtime.isLeader() || losDicht()) return;
  for (const me of db.prepare("SELECT DISTINCT user_id FROM omgeving_verhuis").pluck().all() as number[]) db.prepare("DELETE FROM omgeving_verhuis WHERE user_id = ? AND op <= ?").run(me, nu - verhuisDagen(me) * DAG);
  db.prepare("DELETE FROM omgeving_verhuis_stap WHERE verhuis_id NOT IN (SELECT id FROM omgeving_verhuis)").run();
  const lees = db.prepare(`SELECT rowid AS nr, ${LEEG} AS leeg FROM omgeving_plek WHERE soort = 'gesprek' AND rowid > ? ORDER BY rowid LIMIT 200`), weg = db.prepare(`DELETE FROM omgeving_plek WHERE rowid = ? AND soort = 'gesprek' AND ${LEEG}`);
  for (let na = 0; ;) {
    const stuk = lees.all(na) as { nr: number; leeg: number }[]; if (!stuk.length) return;
    for (const r of stuk) if (r.leeg) weg.run(r.nr);
    na = stuk.at(-1)!.nr; await even();
    if (!runtime.isLeader()) return;
  }
}
