export default { name: "Nieuwsbrieven en geblokkeerde afzenders", sql: `
  CREATE TABLE IF NOT EXISTS mail_lijst (
    message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
    web TEXT,                             -- het webadres om af te melden
    mail TEXT,                            -- of het mailadres (mailto:)
    klik INTEGER NOT NULL DEFAULT 0       -- 1 = afmelden kan zonder iets in te vullen (RFC 8058)
  );
  CREATE INDEX IF NOT EXISTS mail_lijst_user ON mail_lijst(user_id);
  CREATE TABLE IF NOT EXISTS mail_afzender (
    user_id INTEGER NOT NULL, adres TEXT NOT NULL, naam TEXT NOT NULL DEFAULT '',
    geblokkeerd INTEGER, afgemeld INTEGER, -- sinds wanneer
    PRIMARY KEY (user_id, adres)
  );
` };
