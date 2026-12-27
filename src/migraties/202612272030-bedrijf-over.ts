/**
 * Een heel bedrijf in één keer overzetten (src/bedrijfover): welk bedrijf, wie en welke gedeelde schijven meekomen, en per postvak waar we zijn.
 * De toegang zelf staat op slot bij Koppelingen. `user_id` is steeds bij wie het hier komt: een persoon, een gedeeld postvak of een groep.
 */
export default { name: "Een bedrijf overzetten", sql: `
  CREATE TABLE IF NOT EXISTS bedrijf_over (
    koppeling_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,            -- wie het doet: de eigenaar
    naam TEXT NOT NULL,                  -- "bedrijf.nl"
    stand TEXT NOT NULL,                 -- lezen, kiezen, loopt, afronden, klaar of gestopt
    delen TEXT NOT NULL,                 -- JSON: wat er meekomt
    mist TEXT NOT NULL DEFAULT '[]',     -- JSON: waar Microsoft geen toestemming voor heeft
    tot INTEGER NOT NULL,                -- dan stopt de toegang vanzelf
    gelezen INTEGER,
    wacht INTEGER NOT NULL DEFAULT 0,
    fout TEXT,
    gemaakt INTEGER NOT NULL,
    gestart INTEGER,
    binnen INTEGER,                      -- wanneer alles er voor het eerst was
    afronden INTEGER,
    klaar INTEGER
  );
  CREATE TABLE IF NOT EXISTS bedrijf_over_mens (
    id INTEGER PRIMARY KEY,
    koppeling_id TEXT NOT NULL,
    extern TEXT NOT NULL,                -- zo heet deze persoon bij Microsoft
    naam TEXT NOT NULL,
    adres TEXT NOT NULL,
    uit INTEGER NOT NULL DEFAULT 0,      -- 1 = kan daar niet inloggen: een gedeeld postvak, een ruimte of een oud-collega
    doel TEXT NOT NULL DEFAULT 'niet',   -- niet, nieuw, bestaand of postvak
    lokaal TEXT NOT NULL DEFAULT '',     -- het deel voor de @ van een nieuw adres
    user_id INTEGER,
    stand TEXT NOT NULL DEFAULT '',      -- leeg, bezig of klaar
    lezer_id TEXT,                       -- de koppeling voor agenda, contacten, taken en bestanden
    klaargezet INTEGER,                  -- wanneer die volgens de keuze klaarstond
    gezet INTEGER NOT NULL DEFAULT 0,    -- zoveel mail is hier neergezet
    aantal INTEGER NOT NULL DEFAULT 0,   -- zoveel bestanden waren het, als het klaar is
    gekeken INTEGER,
    beurt INTEGER NOT NULL DEFAULT 0,
    wacht INTEGER NOT NULL DEFAULT 0,
    fout TEXT,
    verteld INTEGER,
    klaar INTEGER,
    UNIQUE (koppeling_id, extern)
  );
  CREATE INDEX IF NOT EXISTS bedrijf_over_mens_user ON bedrijf_over_mens(user_id);
  CREATE TABLE IF NOT EXISTS bedrijf_over_map (
    mens_id INTEGER NOT NULL,
    extern TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    naam TEXT NOT NULL,                  -- met de mappen erboven: "Klanten/Jansen"
    soort TEXT NOT NULL,                 -- inbox, sent, archive, map of niet
    tel TEXT NOT NULL DEFAULT '',        -- hoeveel erin zit en hoeveel ongelezen; anders = kijken
    token TEXT,                          -- waar we gebleven zijn
    vol INTEGER,                         -- wanneer alles op een rij stond
    PRIMARY KEY (mens_id, extern)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS bedrijf_over_mail (
    mens_id INTEGER NOT NULL,            -- wat nog opgehaald moet worden; is het binnen, dan gaat de regel weg
    extern TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    map TEXT NOT NULL,
    nr TEXT,                             -- Message-ID
    verzonden INTEGER,
    datum INTEGER NOT NULL DEFAULT 0,
    gelezen INTEGER,
    ster INTEGER,
    keer INTEGER NOT NULL DEFAULT 0,
    opnieuw INTEGER NOT NULL DEFAULT 0,
    mis TEXT,
    PRIMARY KEY (mens_id, extern)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS bedrijf_over_mail_rij ON bedrijf_over_mail(mens_id, datum);
  CREATE TABLE IF NOT EXISTS bedrijf_over_schijf (
    id INTEGER PRIMARY KEY,
    koppeling_id TEXT NOT NULL,
    extern TEXT NOT NULL,
    naam TEXT NOT NULL,
    grootte INTEGER NOT NULL DEFAULT 0,
    leden TEXT NOT NULL DEFAULT '[]',    -- JSON: wie er daar bij kan, voor zover we dat weten
    doel TEXT NOT NULL DEFAULT 'niet',   -- niet, nieuw of groep
    user_id INTEGER,                     -- de groep
    stand TEXT NOT NULL DEFAULT '',
    lezer_id TEXT,
    aantal INTEGER NOT NULL DEFAULT 0,
    fout TEXT,
    klaar INTEGER,
    UNIQUE (koppeling_id, extern)
  );
` };
