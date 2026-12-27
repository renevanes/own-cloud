import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { withSharing } from "../sharing.js";
import { registreerVertrek } from "../vertrek/index.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { erbij } from "../delen/erbij.js";
import { resourceAccess, resourceOwner } from "../delen/toegang.js";
import { stopDelen } from "../delen/stoppen.js";

/**
 * Adresboeken naast je eigen contacten, om te delen met anderen in je cloud (src/sharing.ts, soort "addressbook"). Een contact in
 * een adresboek is van de eigenaar van dat adresboek, net als een taak in een gedeelde lijst: zo ziet iedereen hetzelfde contact.
 */
export const BOEKEN_FEATURE = "adresboeken-v1";
const MAX_BOEKEN = 50;
const fout = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const kan = () => { if (runtime.featureMissing(BOEKEN_FEATURE)) throw fout(503, "Je servers worden nog bijgewerkt. Gedeelde adresboeken kunnen daarna."); };

const IN_BOEK_VAN = "SELECT cb.contact_id FROM contact_boek cb JOIN adresboeken b ON b.id=cb.boek_id WHERE b.user_id=?";
registreerVertrek({
  id: "adresboeken", naam: "Adresboeken", tabellen: ["adresboeken"],
  wissen: (wie) => { db.prepare(`DELETE FROM contact_boek WHERE contact_id IN (${IN_BOEK_VAN})`).run(wie); },
  // Een contact in een adresboek is altijd van de eigenaar van dat adresboek.
  overdragen: (van, naar) => { db.prepare(`UPDATE contacts SET user_id=? WHERE id IN (${IN_BOEK_VAN})`).run(naar, van); },
});

/** Twee keer dezelfde gebruiker: contacten van jezelf, en die in een adresboek dat met je gedeeld is. */
export const contactAccessSql = (alias: string) => `(${alias}.user_id=? OR ${alias}.id IN (SELECT cb.contact_id FROM contact_boek cb JOIN resource_shares rs ON rs.kind='addressbook' AND rs.resource_id=cb.boek_id WHERE rs.member_id=? AND rs.status='accepted'))`;
export const boekVan = (contact: string) => db.prepare("SELECT boek_id FROM contact_boek WHERE contact_id=?").pluck().get(contact) as number | undefined;

/** Van wie een nieuw contact in dit adresboek is, of een fout als je er niets in mag zetten. */
function eigenaarVan(boek: number, wie: number): number {
  kan();
  if (!resourceAccess("addressbook", boek, wie)) throw fout(404, "Dit adresboek bestaat niet meer");
  if (!resourceAccess("addressbook", boek, wie, true)) throw fout(403, "Je mag dit adresboek alleen bekijken");
  return resourceOwner("addressbook", boek)!;
}
/** De eigenaar van een contact dat je mag wijzigen; null als het er voor jou niet is. */
export function magWijzigen(contact: string, wie: number): number | null {
  const van = db.prepare(`SELECT user_id FROM contacts c WHERE id=? AND ${contactAccessSql("c")}`).pluck().get(contact, wie, wie) as number | undefined;
  if (van === undefined) return null;
  return van === wie ? wie : eigenaarVan(boekVan(contact)!, wie);
}
/** Zet een contact in een adresboek, of met null terug in de eigen contacten van wie het doet. Geeft de eigenaar daarna. `terug` = ongedaan maken: dat is voor niemand nieuw. */
export function zetInBoek(contact: string, boek: number | null, wie: number, terug = false): number {
  const van = boek === null ? wie : eigenaarVan(boek, wie);
  // Eerst los van het oude adresboek, zodat ook dat bij iedereen ververst (src/stand.ts).
  db.prepare("DELETE FROM contact_boek WHERE contact_id=?").run(contact);
  db.prepare("DELETE FROM contact_resources WHERE id=?").run(contact); // de bestandsnaam voor adresboek-apps geldt per adresboek
  if (boek !== null) { db.prepare("INSERT INTO contact_boek VALUES (?,?)").run(contact, boek); if (!terug) erbij("addressbook", boek, [contact], wie); }
  db.prepare("UPDATE contacts SET user_id=? WHERE id=? AND user_id!=?").run(van, contact, van);
  return van;
}
export const contactWeg = (contact: string) => {
  db.prepare("DELETE FROM contact_boek WHERE contact_id=?").run(contact);
  db.prepare("DELETE FROM contacts WHERE id=?").run(contact);
};

export function mijnBoeken(wie: number) {
  const rijen = db.prepare(`SELECT b.id, b.name, b.user_id AS ownerId, (SELECT COUNT(*) FROM contact_boek cb JOIN contacts c ON c.id=cb.contact_id WHERE cb.boek_id=b.id) AS aantal FROM adresboeken b
    WHERE b.user_id=? OR EXISTS (SELECT 1 FROM resource_shares s WHERE s.kind='addressbook' AND s.resource_id=b.id AND s.member_id=? AND s.status='accepted')
    ORDER BY b.user_id!=?, b.name COLLATE NOCASE, b.id`).all(wie, wie, wie) as { id: number; name: string; ownerId: number; aantal: number }[];
  return withSharing("addressbook", rijen, wie).map((b) => ({ id: b.id, naam: b.name, aantal: b.aantal, gedeeld: b.shared, eigenaar: b.ownerName, schrijven: resourceAccess("addressbook", b.id, wie, true), deling: b.shareId }));
}

export function adresboekRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const naamVan = (s: string) => { const n = s.normalize("NFC").replace(/\s+/g, " ").trim(); if (!n) throw fout(400, "Geef het adresboek een naam"); return n; };
  const mijn = (id: string, wie: number) => {
    const van = /^[1-9]\d{0,14}$/.test(id) ? resourceOwner("addressbook", Number(id)) : null;
    if (van === null || !resourceAccess("addressbook", Number(id), wie)) throw fout(404, "Dit adresboek bestaat niet meer");
    if (van !== wie) throw fout(403, "Alleen de eigenaar kan dit adresboek wijzigen");
    return Number(id);
  };
  const body = object({ naam: string(100) }, ["naam"]);
  app.get("/api/adresboeken", async (req) => mijnBoeken(uid(req)));
  app.post<{ Body: { naam: string } }>("/api/adresboeken", { schema: { body } }, async (req) => {
    kan();
    const naam = naamVan(req.body.naam);
    if ((db.prepare("SELECT COUNT(*) FROM adresboeken WHERE user_id=?").pluck().get(uid(req)) as number) >= MAX_BOEKEN) throw fout(400, `Je kunt hooguit ${MAX_BOEKEN} adresboeken maken`);
    const id = Number(db.prepare("INSERT INTO adresboeken (user_id,name,gemaakt) VALUES (?,?,?)").run(uid(req), naam, Date.now()).lastInsertRowid);
    plaatsNieuw(req, uid(req), "adresboek", id);
    return { id, naam };
  });
  app.patch<{ Params: { id: string }; Body: { naam: string } }>("/api/adresboeken/:id", { schema: { body } }, async (req) => {
    const id = mijn(req.params.id, uid(req)), naam = naamVan(req.body.naam);
    db.prepare("UPDATE adresboeken SET name=? WHERE id=?").run(naam, id);
    return { id, naam };
  });
  /** De contacten blijven bestaan: ze staan daarna gewoon in de contacten van de eigenaar. */
  app.delete<{ Params: { id: string } }>("/api/adresboeken/:id", async (req) => {
    const id = mijn(req.params.id, uid(req));
    db.transaction(() => { stopDelen("addressbook", id); db.prepare("DELETE FROM contact_resources WHERE id IN (SELECT contact_id FROM contact_boek WHERE boek_id=?)").run(id); db.prepare("DELETE FROM contact_boek WHERE boek_id=?").run(id); db.prepare("DELETE FROM adresboeken WHERE id=?").run(id); })();
    return { ok: true };
  });
}
