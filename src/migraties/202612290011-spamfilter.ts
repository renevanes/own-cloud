/** Het eigen spamfilter (src/mail/spam): wat het per postvak leerde, waarvan, waarom iets naar Spam ging, en welke nepmail gemeld is. */
export default { name: "Spamfilter", sql: `
  CREATE TABLE IF NOT EXISTS spam_model (           -- één rij per postvak
    user_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, goed INTEGER NOT NULL, spam INTEGER NOT NULL,
    inhoud BLOB NOT NULL                            -- alleen getallen, geen woorden (src/mail/spam/model.ts)
  );
  CREATE TABLE IF NOT EXISTS spam_geleerd (
    message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    moet INTEGER NOT NULL,                          -- wat het is: 1 spam, 0 goede mail
    nu INTEGER,                                     -- hoe het in het model zit; NULL = nog niet
    zelf INTEGER NOT NULL DEFAULT 0,                -- iemand tikte op Spam of Geen spam
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS spam_geleerd_wacht ON spam_geleerd(user_id) WHERE moet IS NOT nu;
  CREATE INDEX IF NOT EXISTS spam_geleerd_wie ON spam_geleerd(user_id, moet, zelf, at);
  CREATE TABLE IF NOT EXISTS spam_oordeel (         -- alleen wat dit filter zelf naar Spam bracht
    message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    punten REAL NOT NULL, redenen TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS spam_oordeel_wie ON spam_oordeel(user_id, at);
  CREATE TABLE IF NOT EXISTS nepmail (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, door INTEGER NOT NULL, message_id INTEGER, adres TEXT NOT NULL, naam TEXT NOT NULL,
    onderwerp TEXT NOT NULL, hosts TEXT NOT NULL,   -- waar de links heen gaan, als JSON
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS nepmail_at ON nepmail(at);
` };
