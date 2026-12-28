export default { name: "Voorbereiding op een controle (compliance)", sql: `
  -- Wat de eigenaar zelf vastlegt over een onderwerp of over één ISO-maatregel. De nieuwste regel telt; oudere blijven staan als bewijs.
  CREATE TABLE IF NOT EXISTS compliance_verklaringen (
    id TEXT PRIMARY KEY, onderwerp TEXT NOT NULL,   -- het id van een onderwerp, of het nummer van een maatregel (8.30)
    stand TEXT NOT NULL,                            -- gedaan | nvt | aanvaard | leeg (weer weggehaald)
    tekst TEXT NOT NULL DEFAULT '', maanden INTEGER NOT NULL DEFAULT 12, -- na zoveel maanden opnieuw nakijken
    door INTEGER NOT NULL, naam TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS compliance_verklaringen_onderwerp ON compliance_verklaringen(onderwerp, at);
  -- Elke keer dat een onderwerp van stand veranderde, zodat je kunt laten zien hoe het de afgelopen tijd was.
  CREATE TABLE IF NOT EXISTS compliance_verloop (id TEXT PRIMARY KEY, onderwerp TEXT NOT NULL, stand TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS compliance_verloop_onderwerp ON compliance_verloop(onderwerp, at);
  -- De lijsten: verwerkingen, risico's, voorvallen en leveranciers. Een voorgestelde regel komt hier pas in als iemand hem nakijkt.
  CREATE TABLE IF NOT EXISTS compliance_register (
    id TEXT NOT NULL, soort TEXT NOT NULL, waarden TEXT NOT NULL DEFAULT '{}', weg INTEGER NOT NULL DEFAULT 0,
    door INTEGER NOT NULL, naam TEXT NOT NULL, gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, PRIMARY KEY (soort, id)
  );
` };
