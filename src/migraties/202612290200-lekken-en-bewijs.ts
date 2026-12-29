export default { name: "Compliance: nieuws over lekken, vastgezet bewijs en opvallende dingen", sql: `
  -- Een bericht van het NCSC over iets wat hier gebruikt wordt. raakt = waarom het hier staat (JSON). besluit: '' zolang niemand ernaar keek | gedaan | niet.
  CREATE TABLE IF NOT EXISTS compliance_lekken (id TEXT PRIMARY KEY, at INTEGER NOT NULL, titel TEXT NOT NULL, link TEXT NOT NULL, tekst TEXT NOT NULL DEFAULT '', raakt TEXT NOT NULL, besluit TEXT NOT NULL DEFAULT '', naam TEXT NOT NULL DEFAULT '', besloten INTEGER);
  CREATE INDEX IF NOT EXISTS compliance_lekken_at ON compliance_lekken(at);
  -- Het logboek rond een voorval, zoals het was toen het werd vastgezet (gzip). som is het controlegetal van wat erin zit.
  CREATE TABLE IF NOT EXISTS compliance_vastgezet (id TEXT PRIMARY KEY, voorval TEXT NOT NULL, at INTEGER NOT NULL, van INTEGER NOT NULL, naam TEXT NOT NULL DEFAULT '', aantal INTEGER NOT NULL, inhoud BLOB NOT NULL, som TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS compliance_vastgezet_voorval ON compliance_vastgezet(voorval, at);
  -- Wat iemand vond van iets opvallends in het logboek (signalen.ts). Wat er opviel rekent je cloud elke keer opnieuw uit.
  CREATE TABLE IF NOT EXISTS compliance_signaal (id TEXT PRIMARY KEY, at INTEGER NOT NULL, besluit TEXT NOT NULL, naam TEXT NOT NULL DEFAULT '', voorval TEXT NOT NULL DEFAULT '');
` };
