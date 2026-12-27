/** Wie er namens iemand mag mailen of zijn agenda mag bijhouden (src/machtigen). */
export default { name: "Namens een ander", sql: `
  CREATE TABLE IF NOT EXISTS machtigingen (
    user_id INTEGER NOT NULL,            -- wie het toestaat, en voor wie het dus gebeurt
    wie INTEGER NOT NULL,                -- wie het mag
    mail TEXT NOT NULL DEFAULT 'nee',    -- 'nee', 'sturen' of 'lezen' (dan ook sturen)
    zichtbaar INTEGER NOT NULL DEFAULT 1,-- 1: de ontvanger ziet "Sanne namens Tim"
    agendas TEXT NOT NULL DEFAULT '[]',  -- nummers van agenda's; de toegang zelf staat in resource_shares
    eerder TEXT NOT NULL DEFAULT '{}',   -- agenda die al om te bekijken gedeeld was: dat komt terug als het stopt
    tot INTEGER,                         -- NULL is tot je stopt
    sinds INTEGER NOT NULL,
    gezien INTEGER NOT NULL DEFAULT 0,   -- wanneer het lezen van de mail voor het laatst in het logboek kwam
    PRIMARY KEY (user_id, wie)
  );
  CREATE INDEX IF NOT EXISTS machtigingen_wie ON machtigingen(wie);
` };
