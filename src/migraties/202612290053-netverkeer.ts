/**
 * Hoeveel er per maand over het netwerk gaat (src/cluster/verkeerstand.ts), in bytes.
 *   server  id = de server; `uit` en `binnen` = alles, `naar_opslag` en `naar_servers` = het deel daarvan binnen je eigen cloud
 *   opslag  id = het adres van de opslag; `uit` = wat eruit gelezen is, `gratis` = gelezen vanaf een server op dezelfde plek, `binnen` = wat erin ging
 */
export default { name: "Netwerkverkeer per maand", sql: `
  CREATE TABLE IF NOT EXISTS netverkeer (
    maand TEXT NOT NULL, soort TEXT NOT NULL, id TEXT NOT NULL, aanbieder TEXT NOT NULL, regio TEXT NOT NULL DEFAULT '',
    uit INTEGER NOT NULL DEFAULT 0, binnen INTEGER NOT NULL DEFAULT 0, gratis INTEGER NOT NULL DEFAULT 0,
    naar_opslag INTEGER NOT NULL DEFAULT 0, naar_servers INTEGER NOT NULL DEFAULT 0,
    sinds INTEGER NOT NULL, bij INTEGER NOT NULL, PRIMARY KEY (maand, soort, id));
` };
