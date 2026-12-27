export default { name: "Contacten van je telefoon", sql: `
  -- Per telefoon en per account (Google, de telefoon zelf): welk contact daar bij welk contact in de cloud hoort, en wat de telefoon
  -- het laatst stuurde. Dat laatste is nodig om te zien wat er op de telefoon wijzigde. Zie src/contacten/telefoon.ts.
  CREATE TABLE IF NOT EXISTS contact_bron (
    user_id INTEGER NOT NULL, toestel TEXT NOT NULL, rekening TEXT NOT NULL, sleutel TEXT NOT NULL,
    contact_id TEXT NOT NULL, was TEXT, nieuw INTEGER NOT NULL DEFAULT 0, actief INTEGER NOT NULL DEFAULT 1,
    hash TEXT NOT NULL, gegevens TEXT NOT NULL, bijgewerkt INTEGER NOT NULL,
    PRIMARY KEY (user_id, toestel, rekening, sleutel)
  );
  CREATE INDEX IF NOT EXISTS contact_bron_contact ON contact_bron(contact_id);
  CREATE INDEX IF NOT EXISTS contact_bron_sleutel ON contact_bron(user_id, rekening, sleutel);
` };
