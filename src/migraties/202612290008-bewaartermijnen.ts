export default { name: "Bewaartermijnen", sql: `
  CREATE TABLE IF NOT EXISTS bewaarregels (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, -- van wie de map of de mail is: een mens, een groep of een postvak
    soort TEXT NOT NULL,                           -- map | label | mailmap
    ding TEXT NOT NULL,                            -- het nummer van de map, de naam van het label, of inbox | archive | sent
    termijn TEXT NOT NULL,                         -- 4w, 84m
    vanaf TEXT NOT NULL,                           -- wijziging | jaar (einde van het jaar van die wijziging) | komst
    vast INTEGER NOT NULL DEFAULT 0,               -- tot die tijd: 0 vrij, 1 kan niet weg, 2 kan niet weg en niet anders worden
    daarna TEXT NOT NULL,                          -- niets | vraag | vanzelf
    open INTEGER NOT NULL DEFAULT 0,               -- zoveel stond er bij de laatste ronde op de lijst
    door INTEGER NOT NULL, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS bewaarregels_ding ON bewaarregels(user_id, soort, ding);
  CREATE TABLE IF NOT EXISTS vastgezet (
    file_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
    tot TEXT NOT NULL,                             -- tot en met deze dag kan het niet weg en niet anders worden, met alles wat erin zit
    reden TEXT NOT NULL DEFAULT '', door INTEGER NOT NULL, gemaakt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS vastgezet_user ON vastgezet(user_id);
  CREATE TABLE IF NOT EXISTS bewaar_houd (
    soort TEXT NOT NULL, ding INTEGER NOT NULL,    -- bestand | mail, met het nummer
    user_id INTEGER NOT NULL, tot INTEGER NOT NULL, -- tot dan staat het niet op de lijst
    PRIMARY KEY (soort, ding)
  );
  CREATE INDEX IF NOT EXISTS bewaar_houd_user ON bewaar_houd(user_id);
  CREATE TABLE IF NOT EXISTS mail_weg (
    message_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
    sinds INTEGER NOT NULL,                        -- vanaf dan ligt het in de prullenbak of bij spam
    regel INTEGER NOT NULL DEFAULT 0               -- 1: een bewaartermijn gooide het weg
  );
  CREATE INDEX IF NOT EXISTS mail_weg_user ON mail_weg(user_id, sinds);
  CREATE TABLE IF NOT EXISTS bewaar_verslag (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    naam TEXT NOT NULL, soort TEXT NOT NULL, termijn TEXT NOT NULL,
    aantal INTEGER NOT NULL, bytes INTEGER NOT NULL, oudste INTEGER, nieuwste INTEGER,
    door INTEGER,                                  -- wie ja zei; leeg = vanzelf
    op INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bewaar_verslag_user ON bewaar_verslag(user_id, op);
` };
