/** Wat met een hele groep gedeeld is: van de groep zelf (owner_id = groep_id) of van iemand uit de groep. Uitleg: src/groepen/delen.ts. */
export default { name: "Delen met een groep", sql: `
  CREATE TABLE IF NOT EXISTS groep_delingen (
    groep_id INTEGER NOT NULL, kind TEXT NOT NULL, resource_id INTEGER NOT NULL, owner_id INTEGER NOT NULL, role TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY (groep_id, kind, resource_id)
  );
  CREATE INDEX IF NOT EXISTS idx_groep_delingen_ding ON groep_delingen(kind, resource_id);
  CREATE INDEX IF NOT EXISTS idx_groep_delingen_owner ON groep_delingen(owner_id);
` };
