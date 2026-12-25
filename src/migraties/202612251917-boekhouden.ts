export default { name: "Facturen naar je boekhoudpakket", sql: `
  CREATE TABLE IF NOT EXISTS boekhoud_over (
    user_id INTEGER NOT NULL, doel TEXT NOT NULL,   -- het pakket en de administratie daarin, zodat een nieuwe sleutel niets dubbel stuurt
    soort TEXT NOT NULL, ding TEXT NOT NULL,        -- verkoop | inkoop, en de factuur
    extern TEXT, adres TEXT NOT NULL DEFAULT '',    -- het nummer en het adres in het pakket; leeg = nog niet gelukt
    pdf INTEGER NOT NULL DEFAULT 0, vinger TEXT NOT NULL DEFAULT '', fout TEXT NOT NULL DEFAULT '',
    poging INTEGER NOT NULL DEFAULT 0, tijd INTEGER NOT NULL,
    PRIMARY KEY (user_id, doel, soort, ding)
  );
  CREATE TABLE IF NOT EXISTS boekhoud_relatie (user_id INTEGER NOT NULL, doel TEXT NOT NULL, sleutel TEXT NOT NULL, extern TEXT NOT NULL, PRIMARY KEY (user_id, doel, sleutel));
` };
