export default { name: "Inkomende facturen en bewaarmap", sql: `
  CREATE TABLE IF NOT EXISTS inkoop (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    soort TEXT NOT NULL, ding INTEGER NOT NULL, -- mail: attachments.id | bestand: files.id
    message_id INTEGER, xml INTEGER,            -- het bericht, en de e-factuur die erbij zat (attachments.id)
    file_id INTEGER,                            -- waar hij in Bestanden staat
    naam TEXT NOT NULL,                         -- van het bestand
    status TEXT NOT NULL DEFAULT 'nieuw',       -- nieuw | goed | geen (jij zei het) | over (wij sloegen hem over)
    leverancier_id TEXT, leverancier TEXT NOT NULL DEFAULT '',
    nummer TEXT NOT NULL DEFAULT '', datum TEXT, vervalt TEXT, incl INTEGER, btw INTEGER, valuta TEXT NOT NULL DEFAULT 'EUR', iban TEXT NOT NULL DEFAULT '',
    categorie TEXT NOT NULL DEFAULT '', notitie TEXT NOT NULL DEFAULT '', betaald TEXT,
    betalen TEXT NOT NULL DEFAULT 'zelf',       -- zelf (nog overmaken) | vanzelf (incasso, pas, of al betaald)
    gelezen TEXT NOT NULL DEFAULT '{}',         -- wat wij lazen, om van je verbeteringen te leren
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, UNIQUE (soort, ding)
  );
  CREATE INDEX IF NOT EXISTS inkoop_user ON inkoop(user_id, status, datum);
  CREATE INDEX IF NOT EXISTS inkoop_leverancier ON inkoop(leverancier_id);
  CREATE INDEX IF NOT EXISTS inkoop_bericht ON inkoop(message_id);
  CREATE TABLE IF NOT EXISTS inkoop_gezien (soort TEXT NOT NULL, ding INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (soort, ding));
  CREATE INDEX IF NOT EXISTS inkoop_gezien_user ON inkoop_gezien(user_id);
  CREATE TABLE IF NOT EXISTS leveranciers (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL,
    kenmerken TEXT NOT NULL DEFAULT '[]',       -- lijst: b:<btw> k:<kvk> d:<domein> a:<adres> i:<iban> n:<naam>
    categorie TEXT NOT NULL DEFAULT '', betalen TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS leveranciers_user ON leveranciers(user_id);
  CREATE TABLE IF NOT EXISTS inkoop_leer (user_id INTEGER NOT NULL, sleutel TEXT NOT NULL, leer TEXT NOT NULL, PRIMARY KEY (user_id, sleutel));
  CREATE TABLE IF NOT EXISTS bewaard (
    file_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
    wat TEXT NOT NULL,                          -- inkoop:<id> | factuur:<id>
    tot TEXT NOT NULL                           -- tot en met deze dag kan het bestand niet weg of anders worden
  );
  CREATE INDEX IF NOT EXISTS bewaard_wat ON bewaard(wat);
` };
