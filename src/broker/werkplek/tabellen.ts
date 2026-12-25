/** Tabellen van de werkplek: alles wat een aanbieder met veel klanten nodig heeft. Eigen tabellen, zodat db.ts niet groeit. */
import type { Db } from "../db.js";

export function werkplekTabellen(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS klantgroepen (id TEXT PRIMARY KEY, naam TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS klantgroep_clouds (
      order_id TEXT PRIMARY KEY REFERENCES orders(id), groep_id TEXT NOT NULL REFERENCES klantgroepen(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS klant_notities (
      id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id TEXT NOT NULL REFERENCES customers(id), staff_id TEXT, body TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS klant_notities_klant ON klant_notities(customer_id);
    CREATE TABLE IF NOT EXISTS gezondheid_dagen (
      order_id TEXT NOT NULL REFERENCES orders(id), dag TEXT NOT NULL, meldingen INTEGER NOT NULL, gezond INTEGER NOT NULL,
      versie TEXT, opslag INTEGER, PRIMARY KEY (order_id, dag));
    CREATE TABLE IF NOT EXISTS ticket_werk (
      ticket_id TEXT PRIMARY KEY REFERENCES tickets(id), staff_id TEXT, voorrang TEXT NOT NULL DEFAULT 'gewoon',
      oordeel TEXT, oordeel_at INTEGER);
    CREATE TABLE IF NOT EXISTS ticket_notities (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id TEXT NOT NULL REFERENCES tickets(id), staff_id TEXT, body TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ticket_notities_ticket ON ticket_notities(ticket_id);
    CREATE TABLE IF NOT EXISTS vaste_antwoorden (
      id TEXT PRIMARY KEY, titel TEXT NOT NULL, tekst TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS functiegebruik (maand TEXT NOT NULL, functie TEXT NOT NULL, mensen INTEGER NOT NULL, clouds INTEGER NOT NULL, PRIMARY KEY (maand, functie));
    CREATE TABLE IF NOT EXISTS openbare_berichten (announcement_id TEXT PRIMARY KEY REFERENCES announcements(id));
  `);
}
