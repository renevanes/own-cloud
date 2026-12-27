/**
 * Een map of bestand van een kennis in een andere cloud, zoals het hier staat: als een bron bij "Bestanden elders" (src/gdrive/elders.ts). Bladeren,
 * zoeken, openen en een eigen kopie maken werken daardoor zoals bij elke andere plek waar iemand bestanden heeft staan.
 *
 * De bron heeft hetzelfde nummer als de deling. De sleutel krijgen we van de andere cloud als er ja gezegd is, en staat hier versleuteld.
 */
import { db } from "../db.js";
import { vergeetElders } from "../gdrive/elders.js";
import { kijkNu } from "../gdrive/index.js";
import { dicht, dienst, registreerKoppeling, veldenVan, type Rij, type Velden } from "../koppelingen/basis.js";
import { bijHost } from "../veiligophalen.js";
import type { Mens } from "./schaduw.js";
import { Daar } from "./vraag.js";

export const DIENST = "andere-cloud";
registreerKoppeling({
  id: DIENST, soort: "bestanden", naam: "Andere cloud", zin: "De andere cloud", uitleg: "", velden: [], verborgen: true, alleenJij: true, deels: true,
  hosts: (v) => [new URL(v.adres).hostname], // Nextcloud leest de sleutel als naam met een leeg wachtwoord.
  kop: (v) => ({ Authorization: v._naam ? `Basic ${Buffer.from(`${v.sleutel}:`).toString("base64")}` : `Bearer ${v.sleutel}` }),
});

const rij = (id: string) => db.prepare("SELECT * FROM koppelingen WHERE id = ? AND dienst = ?").get(id, DIENST) as Rij | undefined;
export interface Bron { id: string; user_id: number; naam: string }
export interface Toegang { pad?: unknown; sleutel?: unknown }
/** Bewaart waar het staat en de sleutel, versleuteld. `extra` = wat we er verder van onthouden (albums.ts). Geeft terug of er iets anders was. */
export function zorgToegang(d: Bron, m: Mens, toegang: Toegang | undefined, extra: Velden = {}): boolean {
  const { pad, sleutel } = toegang ?? {};
  if (typeof pad !== "string" || !/^\/[\w./-]{1,200}\/$/.test(pad) || pad.includes("..") || typeof sleutel !== "string" || !/^[\x21-\x7e]{8,500}$/.test(sleutel)) throw new Daar("De andere cloud geeft nu geen goed antwoord");
  const adres = `${bijHost(m.host)}${pad}`, nu = Date.now(), er = rij(d.id), was: Velden = er ? veldenVan(er) : {}, naam = `${dienst(DIENST)!.naam}, ${m.naam}`;
  const velden: Velden = { adres, sleutel, _basis: adres, ...extra };
  if (er && !er.fout && er.naam === naam && Object.keys(velden).every((k) => was[k] === velden[k])) return false;
  db.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gedeeld, gemaakt, gelukt, fout) VALUES (?,?,?,?,?,0,?,?,NULL) ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, velden = excluded.velden, gelukt = excluded.gelukt, fout = NULL")
    .run(d.id, d.user_id, DIENST, naam, dicht(d.id, velden), nu, nu);
  return true;
}
/** Wat we van een deling weten, of undefined als de sleutel er nog niet is. */
export const veldenBij = (id: string): Velden | undefined => { const r = rij(id); return r && { ...veldenVan(r), fout: r.fout ?? "" }; };
/** Zorgt dat de bron er is en de goede sleutel heeft. `anders` = er veranderde daar iets, dus kijk meteen. */
export function zorgBron(d: Bron, m: Mens, toegang: Toegang | undefined, anders: boolean, extra: Velden = {}) {
  const nu = Date.now(), nieuw = db.transaction(() => {
    if (!zorgToegang(d, m, toegang, extra) && db.prepare("SELECT 1 FROM gdrive_elders WHERE koppeling_id = ?").get(d.id)) return false;
    db.prepare("INSERT OR IGNORE INTO gdrive_bron (koppeling_id, user_id, mapnaam, gemaakt) VALUES (?,?,?,?)").run(d.id, d.user_id, d.naam, nu);
    db.prepare("INSERT OR IGNORE INTO gdrive_elders (koppeling_id, user_id, sinds) VALUES (?,?,?)").run(d.id, d.user_id, nu);
    return true;
  })();
  if (nieuw || anders) void kijkNu(d.id);
}
export const noemBron = (id: string, naam: string) => { if (rij(id)) db.prepare("UPDATE gdrive_bron SET mapnaam = ? WHERE koppeling_id = ? AND mapnaam <> ?").run(naam, id, naam); };
/** Alles wat we hier van die map wisten, ook wat nog even bewaard werd omdat iemand het net opende. `behalveSleutel` = die is nog nodig om af te zeggen. */
export function wisBron(id: string, behalveSleutel = false) {
  if (!rij(id)) return; vergeetElders(id);
  db.transaction(() => { for (const t of ["gdrive_ding", "gdrive_bekeken", "gdrive_bron", "gdrive_elders"]) db.prepare(`DELETE FROM ${t} WHERE koppeling_id = ?`).run(id); if (!behalveSleutel) db.prepare("DELETE FROM koppelingen WHERE id = ?").run(id); })();
}
/** Waarom de map nu niet te openen is, of null. */
export const misBron = (id: string) => (db.prepare("SELECT COALESCE(k.fout, b.fout) FROM gdrive_bron b JOIN koppelingen k ON k.id = b.koppeling_id WHERE b.koppeling_id = ?").pluck().get(id) as string | null | undefined) ?? null;
