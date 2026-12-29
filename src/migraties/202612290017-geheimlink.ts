export default { name: "Geheim versturen", sql: `
  -- Een tekst of bestand dat je met een link verstuurt en dat vanzelf verdwijnt (src/geheimlink). De inhoud is op het toestel van de afzender versleuteld; de
  -- sleutel staat alleen in de link, achter het hekje, en komt hier nooit. De delen van een bestand staan in kluis_delen, met item_id = het id hieronder.
  CREATE TABLE IF NOT EXISTS geheimlinks (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    soort TEXT NOT NULL,                     -- tekst | bestand
    naam TEXT NOT NULL,                      -- voor in de eigen lijst; de ander ziet hem niet
    kop TEXT,                                -- op slot: de tekst, of de naam en grootte van het bestand; leeg = al gewist
    bewijs TEXT NOT NULL,                    -- hash van wat alleen iemand met de hele link (en het wachtwoord) kan uitrekenen
    slot INTEGER NOT NULL DEFAULT 0,         -- er zit een wachtwoord op
    toon INTEGER NOT NULL DEFAULT 1,         -- de ander ziet van wie het komt
    delen INTEGER NOT NULL DEFAULT 0, klaar INTEGER NOT NULL DEFAULT 1,
    max INTEGER,                             -- zo vaak mag het open; leeg = zo vaak als nodig
    opened INTEGER NOT NULL DEFAULT 0, last_opened INTEGER,
    created INTEGER NOT NULL, expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS geheimlinks_user ON geheimlinks(user_id, created);
  CREATE INDEX IF NOT EXISTS geheimlinks_tot ON geheimlinks(expires);
  -- Elke keer dat iemand het opende: diezelfde pagina mag het nog even ophalen, zonder dat het weer telt.
  CREATE TABLE IF NOT EXISTS geheimlink_keren (
    id TEXT PRIMARY KEY, link_id TEXT NOT NULL, user_id INTEGER NOT NULL, op INTEGER NOT NULL, tot INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS geheimlink_keren_link ON geheimlink_keren(link_id, tot);
  CREATE INDEX IF NOT EXISTS geheimlink_keren_tot ON geheimlink_keren(tot);
` };
