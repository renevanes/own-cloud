export default { name: "Facturen ophalen bij websites van leveranciers", sql: `
  CREATE TABLE IF NOT EXISTS inkoop_websites (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL,
    opzet TEXT NOT NULL,                        -- adres en waar de knoppen zitten (json). Nooit een gebruikersnaam of wachtwoord: die staan alleen op je telefoon.
    schema TEXT NOT NULL DEFAULT 'maand', dag INTEGER NOT NULL DEFAULT 5, vanaf TEXT NOT NULL,
    gehad TEXT NOT NULL DEFAULT '[]',           -- welke downloadknoppen al een factuur gaven
    geprobeerd INTEGER, gelukt INTEGER, reden TEXT NOT NULL DEFAULT '', nieuw INTEGER NOT NULL DEFAULT 0, volledig INTEGER NOT NULL DEFAULT 0,
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS inkoop_websites_user ON inkoop_websites(user_id);
  CREATE TABLE IF NOT EXISTS inkoop_opgehaald (user_id INTEGER NOT NULL, sha256 TEXT NOT NULL, website_id TEXT NOT NULL, file_id INTEGER NOT NULL, gemaakt INTEGER NOT NULL, PRIMARY KEY (user_id, sha256));
  CREATE INDEX IF NOT EXISTS inkoop_opgehaald_file ON inkoop_opgehaald(file_id);
` };
