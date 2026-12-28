export default { name: "Onkosten van medewerkers", sql: `
  CREATE TABLE IF NOT EXISTS onkosten (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,  -- van wie
    soort TEXT NOT NULL,                            -- bon | km | zonder (geen bon)
    stand TEXT NOT NULL DEFAULT 'concept',          -- concept | gevraagd | goed | nee | betaald
    file_id INTEGER, naam TEXT NOT NULL DEFAULT '', -- het bonnetje, in de bestanden van wie het indient
    winkel TEXT NOT NULL DEFAULT '', datum TEXT, bedrag INTEGER, btw INTEGER, -- in centen, het bedrag met btw
    meters INTEGER, tarief INTEGER, van TEXT NOT NULL DEFAULT '', naar TEXT NOT NULL DEFAULT '', retour INTEGER NOT NULL DEFAULT 0, -- alleen bij km; meters is de hele rit
    categorie TEXT NOT NULL DEFAULT '', omschrijving TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '',
    met TEXT NOT NULL DEFAULT 'eigen',              -- eigen (geld, krijgt het terug) | zaak (de pas van de zaak)
    gevraagd INTEGER, door INTEGER, besluit INTEGER, reden TEXT NOT NULL DEFAULT '',
    bon_id INTEGER, inkoop_id TEXT,                 -- na goedkeuring: het bestand en de regel in de administratie van de eigenaar
    betaald TEXT, betaald_door INTEGER,
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS onkosten_user ON onkosten(user_id, stand, datum);
  CREATE INDEX IF NOT EXISTS onkosten_stand ON onkosten(stand, user_id);
  CREATE INDEX IF NOT EXISTS onkosten_bestand ON onkosten(file_id);
  CREATE TABLE IF NOT EXISTS onkosten_rekening (user_id INTEGER PRIMARY KEY, iban TEXT NOT NULL, naam TEXT NOT NULL DEFAULT '', gewijzigd INTEGER NOT NULL);
` };
