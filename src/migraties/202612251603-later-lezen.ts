export default { name: "Later lezen", sql: `
  CREATE TABLE IF NOT EXISTS later_lezen (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, url TEXT NOT NULL, titel TEXT NOT NULL, map TEXT NOT NULL DEFAULT '', maker TEXT NOT NULL DEFAULT '',
    begin TEXT NOT NULL DEFAULT '',           -- waar de pagina over gaat, volgens de pagina zelf
    tekst TEXT NOT NULL DEFAULT '[]',         -- alinea's als JSON, zonder opmaak
    woorden TEXT NOT NULL DEFAULT '',         -- alles waarop je zoekt, zonder hoofdletters en accenten
    beeld BLOB,                               -- een klein plaatje, van de pagina overgenomen
    grootte INTEGER NOT NULL DEFAULT 0,       -- wat het samen aan ruimte kost
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL,
    gelezen INTEGER, bladwijzer INTEGER, weg INTEGER,
    plek INTEGER NOT NULL DEFAULT 0,          -- bij welke alinea je was
    stand TEXT NOT NULL DEFAULT 'wacht',      -- wacht (nog ophalen), klaar, link (alleen de link bewaard) of fout
    fout TEXT, pogingen INTEGER NOT NULL DEFAULT 0, volgende INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, url)
  );
  CREATE INDEX IF NOT EXISTS later_lezen_lijst ON later_lezen(user_id, gelezen, gemaakt);
  CREATE INDEX IF NOT EXISTS later_lezen_wacht ON later_lezen(volgende) WHERE stand = 'wacht';
` };
