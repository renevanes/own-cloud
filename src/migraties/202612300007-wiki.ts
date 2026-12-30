/**
 * Wiki (src/wiki): ruimtes met pagina's onder elkaar. `gewijzigd` van een pagina loopt altijd op en is meteen de versie. `kaal` is de tekst zonder opmaak, om in te zoeken.
 * `trash_root` = het ding dat iemand weggooide; wat eronder zat ging mee en komt ook samen terug.
 * De lange tekst staat achteraan: dan hoeft SQLite die niet te lezen voor een lijst met namen. `wiki_verwijst` komt uit de tekst zelf.
 */
export default { name: "Wiki", sql: `
  CREATE TABLE IF NOT EXISTS wiki_ruimtes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, uitleg TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, deleted_at INTEGER, map_id INTEGER);
  CREATE INDEX IF NOT EXISTS wiki_ruimtes_user ON wiki_ruimtes(user_id);
  CREATE TABLE IF NOT EXISTS wiki_paginas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ruimte_id INTEGER NOT NULL, boven INTEGER, plek INTEGER NOT NULL DEFAULT 0, titel TEXT NOT NULL DEFAULT '', labels TEXT NOT NULL DEFAULT '[]', sjabloon INTEGER NOT NULL DEFAULT 0,
    gemaakt INTEGER NOT NULL, maker INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, door INTEGER NOT NULL, deleted_at INTEGER, trash_root INTEGER, tekst TEXT NOT NULL DEFAULT '', kaal TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS wiki_paginas_boom ON wiki_paginas(ruimte_id, boven, plek);
  CREATE INDEX IF NOT EXISTS wiki_paginas_boven ON wiki_paginas(boven);
  CREATE INDEX IF NOT EXISTS wiki_paginas_gewijzigd ON wiki_paginas(ruimte_id, gewijzigd);
  CREATE INDEX IF NOT EXISTS wiki_paginas_weg ON wiki_paginas(deleted_at) WHERE deleted_at IS NOT NULL;
  CREATE TABLE IF NOT EXISTS wiki_versies (id INTEGER PRIMARY KEY AUTOINCREMENT, pagina_id INTEGER NOT NULL, titel TEXT NOT NULL, tekst TEXT NOT NULL, versie INTEGER NOT NULL, gemaakt INTEGER NOT NULL, door TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS wiki_versies_pagina ON wiki_versies(pagina_id, id);
  CREATE TABLE IF NOT EXISTS wiki_samen (pagina_id INTEGER PRIMARY KEY, reeks TEXT NOT NULL, staat TEXT NOT NULL, versie INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS wiki_bijlagen (id INTEGER PRIMARY KEY AUTOINCREMENT, pagina_id INTEGER NOT NULL, file_id INTEGER NOT NULL, naam TEXT NOT NULL, maker INTEGER NOT NULL, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS wiki_bijlagen_pagina ON wiki_bijlagen(pagina_id);
  CREATE TABLE IF NOT EXISTS wiki_reacties (id INTEGER PRIMARY KEY AUTOINCREMENT, pagina_id INTEGER NOT NULL, maker INTEGER NOT NULL, tekst TEXT NOT NULL, citaat TEXT NOT NULL DEFAULT '', gemaakt INTEGER NOT NULL, gewijzigd INTEGER);
  CREATE INDEX IF NOT EXISTS wiki_reacties_pagina ON wiki_reacties(pagina_id, id);
  CREATE TABLE IF NOT EXISTS wiki_verwijst (pagina_id INTEGER NOT NULL, soort TEXT NOT NULL, ding TEXT NOT NULL, PRIMARY KEY (pagina_id, soort, ding));
  CREATE INDEX IF NOT EXISTS wiki_verwijst_ding ON wiki_verwijst(soort, ding);
  CREATE TABLE IF NOT EXISTS wiki_ster (user_id INTEGER NOT NULL, pagina_id INTEGER NOT NULL, op INTEGER NOT NULL, PRIMARY KEY (user_id, pagina_id));
` };
