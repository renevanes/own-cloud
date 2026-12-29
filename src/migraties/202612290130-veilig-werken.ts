export default { name: "Compliance: akkoord op afspraken, lessen, en nalopen wie erbij kan", sql: `
  -- Wat iemand zelf deed bij Veilig werken. soort: afspraken (som = van de tekst waar diegene ja op zei) | les (ref = de les, som = welke versie) | melding (ref = de regel bij Voorvallen).
  CREATE TABLE IF NOT EXISTS compliance_akkoord (user_id INTEGER NOT NULL, soort TEXT NOT NULL, ref TEXT NOT NULL, som TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, PRIMARY KEY (user_id, soort, ref, som));
  -- Elke keer dat iemand naliep wie erbij kan: wat er toen was, en wat er weg moest. som is het controlegetal van inhoud.
  CREATE TABLE IF NOT EXISTS compliance_nagelopen (id TEXT PRIMARY KEY, at INTEGER NOT NULL, door INTEGER NOT NULL, naam TEXT NOT NULL, inhoud TEXT NOT NULL, som TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS compliance_nagelopen_at ON compliance_nagelopen(at);
` };
