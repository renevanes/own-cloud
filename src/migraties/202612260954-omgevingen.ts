export default { name: "Omgevingen", sql: `
  CREATE TABLE IF NOT EXISTS omgevingen (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, naam TEXT NOT NULL,
    soort TEXT NOT NULL,                     -- prive | bedrijf | samenwerking
    kleur TEXT NOT NULL,
    vast INTEGER NOT NULL DEFAULT 0,         -- 1 = hier hoort alles bij wat je nergens anders neerzette
    uren TEXT NOT NULL DEFAULT '{}',         -- wanneer meldingen mogen komen
    gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS omgevingen_user ON omgevingen(user_id);
  CREATE TABLE IF NOT EXISTS omgeving_plek (
    user_id INTEGER NOT NULL, soort TEXT NOT NULL,
    ding TEXT NOT NULL,                      -- het nummer van het postvak, de agenda, de lijst, enzovoort
    omgeving_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, soort, ding)
  );
` };
