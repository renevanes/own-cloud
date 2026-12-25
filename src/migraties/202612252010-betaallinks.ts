export default { name: "Facturen online laten betalen", sql: `
  CREATE TABLE IF NOT EXISTS betaallinks (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, factuur_id TEXT NOT NULL,
    koppeling TEXT NOT NULL, extern TEXT,        -- het nummer bij de betaaldienst; leeg = de dienst vertelt niet of er betaald is
    adres TEXT NOT NULL, bedrag INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',         -- open | gestopt | betaald
    door_jou INTEGER NOT NULL DEFAULT 0,         -- zelf gestopt: dan maken we er bij het mailen niet vanzelf weer een
    betaling TEXT, gemaakt INTEGER NOT NULL, gestopt INTEGER, gekeken INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS betaallinks_factuur ON betaallinks(factuur_id);
  CREATE INDEX IF NOT EXISTS betaallinks_open ON betaallinks(status, gekeken);
` };
