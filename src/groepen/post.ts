/**
 * Mail aan een groep. De eigenaar geeft een groep een adres; daarna is de vraag waar die mail komt en wie erheen mag mailen.
 *
 * Een groepsadres is geen mailinglijst voor vreemden: een nieuw adres neemt alleen mail aan van binnen de cloud. Alleen de eigenaar zet
 * het open voor buiten. Het adres blijft altijd het adres van een postvak: gaat de mail naar ieder lid, dan is dat postvak leeg en
 * staat het niet in de lijst. Zo valt een server met een oudere versie terug op één gedeeld postvak en raakt er niets weg.
 */
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { OWNER_ID, getUser, mailDomain, recipientUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { alleGroepen, beheertGroep, groep, isGroepslid, ledenVan } from "./index.js";

export const POST_FEATURE = "groepspost-v1";
FEATURES.push(POST_FEATURE);
export const HOE = ["samen", "ieder"] as const, VAN = ["binnen", "leden", "iedereen"] as const;
export interface Post { hoe: (typeof HOE)[number]; van: (typeof VAN)[number] }
registreerVertrek({ id: "groepspost", naam: "Mail aan een groep", eigen: true, tabellen: ["groep_post"] });

export const postDicht = () => (runtime.featureMissing(POST_FEATURE) ? "Je servers worden nog bijgewerkt. Mail aan een groep regelen kan zodra alle dataservers de nieuwste versie draaien." : null);
/** Een adres van vóór deze keuze blijft werken zoals het was. */
export const postVan = (id: number) => (db.prepare("SELECT hoe, van FROM groep_post WHERE user_id=?").get(id) as Post | undefined) ?? { hoe: "samen", van: "iedereen" };
export function zetPost(id: number, wil: Partial<Post>, basis: Post = postVan(id)) {
  const p = { ...basis, ...wil };
  db.prepare("INSERT INTO groep_post (user_id, hoe, van) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET hoe=excluded.hoe, van=excluded.van").run(id, p.hoe, p.van);
}
/** Een nieuw adres: alleen voor mensen in deze cloud. */
export const NIEUW: Post = { hoe: "samen", van: "binnen" };

const kent = (id: number) => id !== OWNER_ID && groep(id);
/** Neemt dit adres geen mail van buiten aan? */
export const alleenBinnen = (id: number) => !!kent(id) && postVan(id).van !== "iedereen";
/** Bij wie komt mail voor dit nummer? `door`: wie hem verstuurt; die heeft hem al bij Verzonden, tenzij er verder niemand is. */
export function bijWie(id: number, door?: number): number[] {
  if (!kent(id) || postVan(id).hoe !== "ieder") return [id];
  const leden = ledenVan(id).map((l) => l.id).filter((l) => getUser(l)?.status === "active"), anderen = leden.filter((l) => l !== door);
  return anderen.length ? anderen : leden.length ? leden : [OWNER_ID];
}
/** Mag deze persoon (of dit postvak) naar de groep mailen? */
export const magNaarGroep = (id: number, wie: number) => postVan(id).van !== "leden" || wie === id || isGroepslid(id, wie) || beheertGroep(id, wie);
/** Vóór het versturen: aan een groep die alleen zichzelf mailt, schrijft een ander niet. */
export function magGroepenMailen(wie: number, ontvangers: string[]) {
  for (const a of ontvangers) {
    const id = recipientUser(a);
    if (id !== null && kent(id) && !magNaarGroep(id, wie)) throw Object.assign(new Error(`Alleen wie in de groep zit, mag mailen naar ${a}`), { statusCode: 403 });
  }
}
/** De groepen met een adres waar deze persoon naartoe mag mailen, voor het aanvullen bij Aan. */
export const mailgroepen = (person: number) => alleGroepen().filter((g) => g.adres && magNaarGroep(g.id, person)).map((g) => ({ naam: g.naam, adressen: [`${g.adres}@${mailDomain()}`], mensen: ledenVan(g.id).length }));
