export default { name: "Mail veilig onderweg", sql: `
  -- Wat andere domeinen eisen voor mail naar hen toe (src/mail/mtasts.ts). Onthouden, want wie de verbinding afluistert kan de vraag ernaar ook tegenhouden.
  CREATE TABLE IF NOT EXISTS mail_eisen (domein TEXT PRIMARY KEY, beleid TEXT NOT NULL, tot INTEGER NOT NULL);
  -- Verslagen van andere mailservers over de verbinding naar deze cloud (src/mailklaar/verslagen.ts). fouten: [{ soort, server, keer }] als JSON.
  CREATE TABLE IF NOT EXISTS mail_verslagen (id TEXT PRIMARY KEY, domein TEXT NOT NULL, van TEXT NOT NULL, begin INTEGER NOT NULL, eind INTEGER NOT NULL,
    goed INTEGER NOT NULL, mis INTEGER NOT NULL, fouten TEXT NOT NULL DEFAULT '[]', op INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS mail_verslagen_op ON mail_verslagen(op);
` };
