export default { name: "Facturen verhuizen uit René Tools", sql: `
  CREATE TABLE IF NOT EXISTS inkoop_overzet (
    user_id INTEGER NOT NULL, sha256 TEXT NOT NULL,   -- de vingerafdruk van de pdf, zoals hij in het dossier van Tools staat
    rij TEXT NOT NULL,                                -- wat Tools van de factuur wist (json)
    file_id INTEGER,                                  -- de pdf die je hierheen bracht
    inkoop_id TEXT,                                   -- de factuur hier; leeg = nog niet gekoppeld
    gemaakt INTEGER NOT NULL, PRIMARY KEY (user_id, sha256)
  );
` };
