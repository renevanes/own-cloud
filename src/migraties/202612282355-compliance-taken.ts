export default { name: "Compliance: wat er vanzelf gebeurde, en bewijs per maand", sql: `
  -- Wat je cloud, de AI of iemand met een voorstel deed. wie: cloud | ai | jij; naam: wie er ja op zei (leeg = niemand, het stond op vanzelf).
  CREATE TABLE IF NOT EXISTS compliance_gedaan (id TEXT PRIMARY KEY, at INTEGER NOT NULL, wie TEXT NOT NULL, naam TEXT NOT NULL DEFAULT '', wat TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS compliance_gedaan_at ON compliance_gedaan(at);
  -- Eens per maand wat je cloud op dat moment zag. som telt de vorige mee, dus een regel die later verandert valt op.
  CREATE TABLE IF NOT EXISTS compliance_bewijs (maand TEXT PRIMARY KEY, at INTEGER NOT NULL, inhoud TEXT NOT NULL, som TEXT NOT NULL);
  -- Het voorstel van je cloud op het moment dat iemand een regel opsloeg. Verandert het voorstel daarna, dan klopt die regel misschien niet meer.
  CREATE TABLE IF NOT EXISTS compliance_basis (soort TEXT NOT NULL, id TEXT NOT NULL, voorstel TEXT NOT NULL, PRIMARY KEY (soort, id));
` };
