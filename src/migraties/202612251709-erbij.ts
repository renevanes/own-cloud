export default { name: "Nieuw in iets gedeelds", sql: `
  CREATE TABLE IF NOT EXISTS deel_erbij (
    kind TEXT NOT NULL, resource_id INTEGER NOT NULL, ding TEXT NOT NULL, -- het nummer van de foto, de afspraak, het bestand, de taak of het contact
    door INTEGER NOT NULL, op INTEGER NOT NULL, PRIMARY KEY (kind, resource_id, ding)
  );
` };
