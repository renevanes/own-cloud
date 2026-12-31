/** Wat elke server en elke opslagplek per dag kost, zonder btw. De geschiedenis begint zodra deze tabel er is. */
export default { name: "Kosten per dag", sql: `
  CREATE TABLE IF NOT EXISTS cost_dagen (
    dag TEXT NOT NULL, soort TEXT NOT NULL, id TEXT NOT NULL, aanbieder TEXT NOT NULL, naam TEXT NOT NULL,
    maand REAL, bedrag REAL, bij INTEGER NOT NULL, PRIMARY KEY (dag, soort, id));
` };
