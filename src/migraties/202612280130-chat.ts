/**
 * Chat (src/chat). Berichten staan leesbaar in je eigen cloud, zodat je ze kunt terugzoeken. `chat_leden` zegt wie een gesprek mag zien; bij een
 * groep, klant, project of bestand volgt dat uit wie daar bij mag, en wordt het bij elk gebruik bijgewerkt (src/chat/wie.ts).
 */
export default { name: "Chat", sql: `
  CREATE TABLE IF NOT EXISTS chat_gesprekken (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    soort TEXT NOT NULL,                 -- mens | mensen | groep | klant | project | bestand
    ding TEXT,                           -- bij de laatste vier: het nummer daarvan
    naam TEXT NOT NULL DEFAULT '',
    sleutel TEXT UNIQUE,                 -- van twee mensen, en over één ding, is er één gesprek
    user_id INTEGER NOT NULL,            -- wie het begon
    gemaakt INTEGER NOT NULL,
    laatst INTEGER NOT NULL,             -- wanneer het laatste bericht kwam
    nr INTEGER NOT NULL DEFAULT 0,       -- het nummer van het laatste bericht
    anders INTEGER NOT NULL DEFAULT 0    -- hoe vaak er een bericht gewijzigd of weggehaald is
  );
  CREATE TABLE IF NOT EXISTS chat_leden (
    gesprek_id INTEGER NOT NULL REFERENCES chat_gesprekken(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL,
    vanaf INTEGER NOT NULL DEFAULT 0,    -- ziet alleen berichten met een hoger nummer
    gelezen INTEGER NOT NULL DEFAULT 0,
    stil INTEGER NOT NULL DEFAULT 0,
    sinds INTEGER NOT NULL,
    PRIMARY KEY (gesprek_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS chat_leden_user ON chat_leden(user_id);
  CREATE TABLE IF NOT EXISTS chat_berichten (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gesprek_id INTEGER NOT NULL REFERENCES chat_gesprekken(id) ON DELETE CASCADE,
    nr INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    tekst TEXT NOT NULL,
    wat TEXT,                            -- geen bericht maar wat er gebeurde: begin | erbij | eruit | verliet | naam
    antwoord_op INTEGER,                 -- het nummer van een bericht in dit gesprek
    sleutel TEXT NOT NULL,               -- kiest de app: hetzelfde bericht twee keer sturen geeft er één
    gemaakt INTEGER NOT NULL,
    gewijzigd INTEGER,
    weg INTEGER NOT NULL DEFAULT 0,
    UNIQUE (gesprek_id, nr), UNIQUE (user_id, sleutel)
  );
  CREATE INDEX IF NOT EXISTS chat_berichten_gemaakt ON chat_berichten(gemaakt);
  CREATE TABLE IF NOT EXISTS chat_bijlagen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bericht_id INTEGER NOT NULL REFERENCES chat_berichten(id) ON DELETE CASCADE,
    soort TEXT NOT NULL,                 -- bestand | foto
    ding INTEGER NOT NULL,               -- het blijft staan waar het staat; hier alleen welk
    naam TEXT NOT NULL,
    grootte INTEGER NOT NULL DEFAULT 0,
    kijk TEXT NOT NULL DEFAULT ''        -- beeld | film | leeg
  );
  CREATE INDEX IF NOT EXISTS chat_bijlagen_bericht ON chat_bijlagen(bericht_id);
  CREATE INDEX IF NOT EXISTS chat_bijlagen_ding ON chat_bijlagen(soort, ding);
` };
