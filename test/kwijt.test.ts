/** Bestanden die nergens meer te vinden zijn: wel melden, niet te vroeg, en niet als een opslag alleen even niet antwoordt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { Zoektocht, telling } from "../src/cluster/kwijt.js";

test("pas kwijt na vaak en lang zoeken, met wat het was", () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE messages (id, date, raw_path); CREATE TABLE attachments (message_id, path); CREATE TABLE photos (id, taken_at, path, thumb_path);
    CREATE TABLE files (id, updated, path); CREATE TABLE file_versions (id, updated, path);
    INSERT INTO messages VALUES (7, 1000, 'mail/a.eml'); INSERT INTO attachments VALUES (7, 'bijlage/b'); INSERT INTO photos VALUES (3, 2000, 'foto/c', 'foto/thumbs/c');`);
  const z = new Zoektocht(), nodig = new Set(["mail/a.eml", "bijlage/b", "foto/thumbs/c", "kluis/d"]), lijst = (nu: number) => z.lijst(db, (r) => nodig.has(r), nu), rels = [...nodig, "weg"];
  for (let i = 0; i < 5; i++) for (const r of rels) z.nergens(r, "nergens", 0);
  assert.deepEqual(lijst(60_000), [], "eerst een tijdje zoeken");
  const l = lijst(700_000);
  assert.deepEqual(l.map((k) => [k.soort, k.id, k.datum]), [["mails", 7, 1000], ["bijlagen", 7, 1000], ["voorbeelden van foto's", 3, 2000], ["andere bestanden", null, null]]);
  assert.equal(telling([...l, { soort: "bijlagen" }]), "2 bijlagen, 1 mails, 1 voorbeelden van foto's, 1 andere bestanden");
  z.gevonden("mail/a.eml"); nodig.delete("kluis/d");
  assert.deepEqual(lijst(700_000).map((k) => k.rel), ["bijlage/b", "foto/thumbs/c"], "teruggevonden of weggegooid telt niet meer");
});
