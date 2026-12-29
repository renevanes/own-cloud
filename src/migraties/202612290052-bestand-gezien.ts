export default { name: "Wie een gedeeld bestand opende", sql: `
  CREATE TABLE IF NOT EXISTS bestand_gezien (       -- één rij per bestand, per persoon of link, per dag
    file_id INTEGER NOT NULL, user_id INTEGER NOT NULL, -- van wie het bestand is
    hoe TEXT NOT NULL,                             -- mens | link | klant
    wie TEXT NOT NULL,                             -- het nummer van de persoon, of het kenmerk van de link of de klantpagina
    dag TEXT NOT NULL,
    naam TEXT NOT NULL DEFAULT '',                 -- link: voor wie hij was; klant: hoe de klant toen heette. Een link is later misschien weg
    sinds INTEGER,                                 -- link: wanneer hij gemaakt is
    keer INTEGER NOT NULL DEFAULT 0, opgehaald INTEGER NOT NULL DEFAULT 0, -- bekeken, en gedownload
    laatst INTEGER NOT NULL,
    PRIMARY KEY (file_id, hoe, wie, dag)
  );
  CREATE INDEX IF NOT EXISTS bestand_gezien_user ON bestand_gezien(user_id);
  CREATE INDEX IF NOT EXISTS bestand_gezien_dag ON bestand_gezien(dag);
  CREATE TABLE IF NOT EXISTS link_voor (link_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, naam TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS link_voor_user ON link_voor(user_id);
` };
