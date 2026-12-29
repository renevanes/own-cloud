/** De virusscanner (src/virus): wat er gevonden is, en wat ClamAV nog moet nakijken. Alles op de inhoud (sha256), dus een kopie van een bestand hoeft niet nog eens. */
export default { name: "Virusscanner", sql: `
  CREATE TABLE IF NOT EXISTS virus_vondst (         -- alleen waar iets mee is; een schoon bestand staat nergens
    sha TEXT PRIMARY KEY, soort TEXT NOT NULL,      -- virus, nep, programma, macro, wachtwoord, zip of webpagina (src/virus/licht.ts)
    naam TEXT,                                      -- hoe ClamAV het virus noemt
    at INTEGER NOT NULL,
    vrij INTEGER, vrij_door INTEGER,                -- van het slot gehaald, en door wie
    gemeld INTEGER NOT NULL DEFAULT 0               -- mail naar Spam en een melding: gedaan
  );
  CREATE INDEX IF NOT EXISTS virus_vondst_at ON virus_vondst(at) WHERE soort IN ('virus','nep');
  CREATE INDEX IF NOT EXISTS virus_vondst_nieuw ON virus_vondst(at) WHERE gemeld = 0 AND soort IN ('virus','nep');
  CREATE TABLE IF NOT EXISTS virus_wacht (
    path TEXT PRIMARY KEY, at INTEGER NOT NULL,
    na INTEGER NOT NULL DEFAULT 0, keer INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS virus_wacht_beurt ON virus_wacht(at);
` };
