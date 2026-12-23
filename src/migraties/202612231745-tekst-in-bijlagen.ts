export default { name: "Tekst in mailbijlagen", sql: `
  CREATE TABLE IF NOT EXISTS bijlage_tekst (
    id INTEGER PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,  -- de bijlage
    message_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    naam TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bijlage_tekst_bericht ON bijlage_tekst(message_id);
  CREATE INDEX IF NOT EXISTS bijlage_tekst_user ON bijlage_tekst(user_id);
  CREATE VIRTUAL TABLE IF NOT EXISTS bijlage_tekst_fts USING fts5(naam, text, content='bijlage_tekst', content_rowid='id');
  CREATE TRIGGER IF NOT EXISTS bijlage_tekst_ai AFTER INSERT ON bijlage_tekst BEGIN
    INSERT INTO bijlage_tekst_fts(rowid, naam, text) VALUES (new.id, new.naam, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS bijlage_tekst_au AFTER UPDATE ON bijlage_tekst BEGIN
    INSERT INTO bijlage_tekst_fts(bijlage_tekst_fts, rowid, naam, text) VALUES ('delete', old.id, old.naam, old.text);
    INSERT INTO bijlage_tekst_fts(rowid, naam, text) VALUES (new.id, new.naam, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS bijlage_tekst_ad AFTER DELETE ON bijlage_tekst BEGIN
    INSERT INTO bijlage_tekst_fts(bijlage_tekst_fts, rowid, naam, text) VALUES ('delete', old.id, old.naam, old.text);
  END;
` };
