/** Wat een aanbieder per server of opslagplek opgaf, en zijn eigen verwachting voor het einde van de maand. */
export default { name: "Verbruik per onderdeel", sql: `
  CREATE TABLE IF NOT EXISTS verbruik_delen (
    aanbieder TEXT NOT NULL, maand TEXT NOT NULL, id TEXT NOT NULL, naam TEXT NOT NULL, bedrag REAL NOT NULL,
    PRIMARY KEY (aanbieder, maand, id));
  CREATE TABLE IF NOT EXISTS aanbieder_verwacht (
    aanbieder TEXT PRIMARY KEY, bedrag REAL NOT NULL, bij INTEGER NOT NULL);
` };
