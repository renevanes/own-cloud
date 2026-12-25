/**
 * Groepen van mensen in een cloud: een gezin, een team, een afdeling. Een groep is net als een postvak een rij in `users`
 * zonder wachtwoord en een rij in `postvakken`. Daardoor kan een groep iets bezitten (een map, agenda, takenlijst en mail) en
 * zien oudere servers er een gewoon postvak in. De leden krijgen toegang via resource_shares en postvak_leden, zodat alles wat
 * met delen werkt vanzelf ook voor een groep werkt. Afspraken: FUNDAMENT.md.
 */
import { db } from "../db.js";
import { OWNER_ID } from "../users.js";

export interface Groep { id: number; naam: string; soort: string; adres: string | null }
const SELECT = "SELECT g.user_id AS id, u.name AS naam, g.soort, u.localpart AS adres FROM groepen g JOIN users u ON u.id = g.user_id AND u.status != 'removed'";

export const groep = (id: number) => db.prepare(`${SELECT} WHERE g.user_id = ?`).get(id) as Groep | undefined;
export const alleGroepen = () => db.prepare(`${SELECT} ORDER BY u.name COLLATE NOCASE, g.user_id`).all() as Groep[];
export const groepenVan = (person: number) => db.prepare(`${SELECT} JOIN groep_leden l ON l.groep_id = g.user_id WHERE l.user_id = ? ORDER BY u.name COLLATE NOCASE, g.user_id`).all(person) as Groep[];
export const ledenVan = (id: number) => (db.prepare("SELECT user_id AS id, beheer FROM groep_leden WHERE groep_id = ? ORDER BY user_id").all(id) as { id: number; beheer: number }[]).map((l) => ({ id: l.id, beheer: !!l.beheer }));
export const isGroepslid = (id: number, person: number) => !!db.prepare("SELECT 1 FROM groep_leden WHERE groep_id = ? AND user_id = ?").get(id, person);

/** Mag deze persoon de groep beheren (leden kiezen, regels zetten)? De eigenaar van de cloud altijd. */
export const beheertGroep = (id: number, person: number) => person === OWNER_ID || !!db.prepare("SELECT 1 FROM groep_leden WHERE groep_id = ? AND user_id = ? AND beheer = 1").get(id, person);

/** Mag deze persoon delen wat van `eigenaar` is? Van jezelf, of van een groep die je beheert en waar je zelf in zit: de leden zien dan wie dat zijn. */
export const deeltNamens = (eigenaar: number, person: number) => eigenaar === person || (isGroepslid(eigenaar, person) && beheertGroep(eigenaar, person));

/** Een gast: iemand van buiten zonder eigen postvak, die alleen ziet wat met hem gedeeld is, tot een einddatum. */
export const gast = (id: number) => db.prepare("SELECT email, tot, door FROM gasten WHERE user_id = ?").get(id) as { email: string; tot: number | null; door: number } | undefined;
