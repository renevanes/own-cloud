/**
 * Een melding als iemand iets toevoegt aan iets gedeelds: een album, agenda, map, takenlijst of adresboek. Wie toevoegt, meldt dat met
 * `erbij` (of `bestandErbij`, die zelf de gedeelde map erboven zoekt). De ronde maakt er daarna één melding van per persoon die iets
 * toevoegde: veertig foto's zijn één bericht. Wat intussen weer weg is, telt niet mee.
 */
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { pathOf, treeIds } from "../bestanden/store.js";
import { groep } from "../groepen/index.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { getFile } from "../bestanden/basis.js";
import { resourceOwner, type SharedKind } from "./toegang.js";

export const ERBIJ_FEATURE = "deel-erbij-v1";
FEATURES.push(ERBIJ_FEATURE);

/** Pas melden als het even rustig is, maar bij een lange upload toch na een half uur. */
const RUST = 2 * 60_000, UITERLIJK = 30 * 60_000;
type Soort = Exclude<SharedKind, "note" | "wiki">;

registreerSoort({ id: "fotos.erbij", onderdeel: "fotos", naam: "Nieuwe foto's in een gedeeld album", uitleg: "Een ander zette er foto's in. Meer tegelijk is één melding.", standaard: { belang: "stil" }, direct: true });
registreerSoort({ id: "agenda.erbij", onderdeel: "agenda", naam: "Nieuwe afspraak in een gedeelde agenda", uitleg: "Een ander zette er een afspraak in.", standaard: { belang: "stil" }, direct: true });
registreerSoort({ id: "taken.erbij", onderdeel: "taken", naam: "Nieuwe taak in een gedeelde lijst", uitleg: "Een ander zette er een taak in.", standaard: { belang: "stil" }, direct: true });
registreerSoort({ id: "delen.erbij", onderdeel: "delen", naam: "Nieuw in een gedeelde map of adresboek", uitleg: "Een ander zette er bestanden of contacten in. Meer tegelijk is één melding.", standaard: { belang: "stil" }, direct: true });

registreerVertrek({ id: "deel-erbij", naam: "Nog te melden toevoegingen", eigen: true, wissen: (wie) => { db.prepare("DELETE FROM deel_erbij WHERE door=?").run(wie); } });

/** Hoe het gemeld wordt, en hoe je ziet dat het er nog in staat (eerst het ding, dan waar het in zit). */
const SOORT: Record<Soort, { melding: string; tabel: string; naam?: string; zin: (wie: string, n: number) => string }> = {
  album: { melding: "fotos.erbij", tabel: "albums", zin: (wie, n) => (n === 1 ? `${wie} zette een foto in een gedeeld album` : `${wie} zette ${n} foto's in een gedeeld album`) },
  calendar: { melding: "agenda.erbij", tabel: "calendars", naam: "SELECT title FROM events WHERE id=? AND calendar_id=?", zin: (wie, n) => (n === 1 ? `${wie} zette een afspraak in een gedeelde agenda` : `${wie} zette ${n} afspraken in een gedeelde agenda`) },
  tasklist: { melding: "taken.erbij", tabel: "task_lists", naam: "SELECT title FROM tasks WHERE id=? AND list_id=? AND deleted_at IS NULL", zin: (wie, n) => (n === 1 ? `${wie} zette een taak in een gedeelde lijst` : `${wie} zette ${n} taken in een gedeelde lijst`) },
  addressbook: { melding: "delen.erbij", tabel: "adresboeken", naam: "SELECT c.name FROM contacts c JOIN contact_boek b ON b.contact_id=c.id WHERE c.id=? AND b.boek_id=?", zin: (wie, n) => (n === 1 ? `${wie} zette een contact in een gedeeld adresboek` : `${wie} zette ${n} contacten in een gedeeld adresboek`) },
  file: { melding: "delen.erbij", tabel: "files", zin: (wie, n) => (n === 1 ? `${wie} zette een bestand in een gedeelde map` : `${wie} zette ${n} bestanden in een gedeelde map`) },
};
const leden = (kind: Soort, id: number) => db.prepare("SELECT member_id FROM resource_shares WHERE kind=? AND resource_id=? AND status='accepted'").pluck().all(kind, id) as number[];
const dicht = () => !runtime.isLeader() || !!runtime.featuresBlocked() || runtime.featureMissing(ERBIJ_FEATURE);

/** `door` zette deze dingen in iets wat gedeeld kan zijn. Is het niet gedeeld, dan gebeurt er niets. */
export function erbij(kind: Soort, id: number, dingen: (number | string)[], door: number, nu = Date.now()) {
  if (!dingen.length || dicht() || !leden(kind, id).length) return;
  const zet = db.prepare("INSERT INTO deel_erbij (kind, resource_id, ding, door, op) VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET door=excluded.door, op=excluded.op");
  db.transaction(() => { for (const d of dingen) zet.run(kind, id, String(d), door, nu); })();
}

/** Een bestand, of een map met wat erin zit, staat nu op een nieuwe plek. `uit` = de map waar het vandaan komt: wie het daar al zag, hoeft het niet te horen. */
export function bestandErbij(id: number, door: number, uit: number | null = null) {
  if (dicht()) return;
  const f = getFile(id); if (!f) return;
  const eerder = new Set(pathOf(db, uit).map((p) => p.id)), mappen = pathOf(db, f.parent_id).filter((p) => !eerder.has(p.id) && leden("file", p.id).length);
  if (!mappen.length) return;
  const dingen = f.is_folder ? treeIds(f.id).filter((x) => getFile(x)?.is_folder === 0) : [f.id];
  for (const m of mappen) erbij("file", m.id, dingen, door);
}

/** Het hoogste nummer van een afspraak: alles wat er daarna bij komt is nieuw. Voor een agendabestand met veel afspraken tegelijk. */
export const laatsteAfspraak = () => (db.prepare("SELECT COALESCE(MAX(id), 0) FROM events").pluck().get() as number);
export const afsprakenErbij = (agenda: number, na: number, door: number) => erbij("calendar", agenda, db.prepare("SELECT id FROM events WHERE calendar_id=? AND id>?").pluck().all(agenda, na) as number[], door);

/** Programma's als Word zetten even een hulpbestand neer. */
const HULP = /^(~\$|\.~lock)|\.(tmp|part|crdownload)$/i;
interface Ding { id: string; naam: string; map?: number }
/** Wat er van deze dingen nog echt in staat. */
function nogErin(kind: Soort, id: number, dingen: string[]): Ding[] {
  if (kind === "file") return dingen.flatMap((d) => { const f = getFile(Number(d)); return f && !f.deleted_at && !HULP.test(f.name) && pathOf(db, f.parent_id).some((p) => p.id === id) ? [{ id: d, naam: f.name, map: f.parent_id! }] : []; });
  const er = db.prepare(SOORT[kind].naam ?? "SELECT '' FROM photos p JOIN album_photos ap ON ap.photo_id=p.id WHERE p.id=? AND ap.album_id=? AND p.deleted_at IS NULL").pluck();
  return dingen.flatMap((d) => { const naam = er.get(d, id) as string | undefined; return naam === undefined ? [] : [{ id: d, naam }]; });
}
function link(kind: Soort, id: number, er: Ding[]): string {
  const een = er.length === 1 ? er[0].id : null;
  if (kind === "album") return `fotos/album/${id}`;
  if (kind === "calendar") return een ? `agenda/${een}` : "agenda";
  if (kind === "tasklist") return een ? `taken/${een}` : `taken/lijst-${id}`;
  if (kind === "addressbook") return "contacten";
  return `bestanden/${er.every((d) => d.map === er[0].map) ? er[0].map : id}`;
}

function meldEen(kind: Soort, id: number, door: number, dingen: string[], nu: number) {
  const s = SOORT[kind], wie = getUser(door)?.name, eigenaar = resourceOwner(kind, id);
  if (!wie || eigenaar === null) return;
  const er = nogErin(kind, id, dingen); if (!er.length) return;
  const waar = db.prepare(`SELECT name FROM ${s.tabel} WHERE id=?`).pluck().get(id) as string, naar = new Set(leden(kind, id));
  // Een map in een gedeelde map: wie de bovenste ziet, hoort het daarvan. De eigenaar hoort het ook maar één keer.
  const boven = kind === "file" ? pathOf(db, getFile(id)!.parent_id).map((p) => leden("file", p.id)).filter((l) => l.length) : [];
  if (!boven.length && !groep(eigenaar)) naar.add(eigenaar);
  for (const l of boven) for (const lid of l) naar.delete(lid);
  naar.delete(door);
  for (const lid of naar) meld(lid, s.melding, {
    titel: vertaalBericht(taalVoor(lid), s.zin(wie, er.length), { los: true }), vertaald: true,
    tekst: er.length === 1 && er[0].naam ? `${waar} · ${er[0].naam}` : waar, link: link(kind, id, er),
  }, nu);
}

export function erbijRonde(nu = Date.now()) {
  if (dicht()) return;
  const klaar = db.prepare("SELECT kind, resource_id, door FROM deel_erbij GROUP BY kind, resource_id, door HAVING MAX(op) <= ? OR MIN(op) <= ?").all(nu - RUST, nu - UITERLIJK) as { kind: Soort; resource_id: number; door: number }[];
  for (const k of klaar) db.transaction(() => {
    const dingen = db.prepare("DELETE FROM deel_erbij WHERE kind=? AND resource_id=? AND door=? RETURNING ding").pluck().all(k.kind, k.resource_id, k.door) as string[];
    if (SOORT[k.kind]) meldEen(k.kind, k.resource_id, k.door, dingen, nu); // een soort van een nieuwere versie slaan we over
  })();
}
