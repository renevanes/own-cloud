/** Welke bijlage een plaatje in de tekst van het bericht is (src/mail/beelden.ts), zoals een logo in een ondertekening. */
export default { name: "Plaatjes in een bericht", sql: `
  CREATE TABLE IF NOT EXISTS bijlage_beeld (
    attachment_id INTEGER PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
    cid TEXT NOT NULL                    -- hoe de opmaak ernaar verwijst: <img src="cid:…">
  );
` };
