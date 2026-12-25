export default { name: "Bankafschriften, btw-aangiften en herinneringen", sql: `
  CREATE TABLE IF NOT EXISTS bank_regels (
    id TEXT NOT NULL, user_id INTEGER NOT NULL, -- id volgt uit de inhoud: twee keer inlezen geeft niets dubbel
    rekening TEXT NOT NULL, dag TEXT NOT NULL, bedrag INTEGER NOT NULL, naam TEXT NOT NULL, iban TEXT NOT NULL, tekst TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',        -- open | klaar | over
    doel TEXT NOT NULL DEFAULT '[]',            -- waar hij bij hoort: [{ wat, id, betaling? }]
    gemaakt INTEGER NOT NULL, PRIMARY KEY (user_id, id)
  );
  CREATE INDEX IF NOT EXISTS bank_regels_status ON bank_regels(user_id, status, dag);
  CREATE TABLE IF NOT EXISTS btw_aangiften (user_id INTEGER NOT NULL, jaar INTEGER NOT NULL, kwartaal INTEGER NOT NULL, dag TEXT NOT NULL, saldo INTEGER NOT NULL, PRIMARY KEY (user_id, jaar, kwartaal));
  CREATE TABLE IF NOT EXISTS factuur_herinneringen (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, factuur_id TEXT NOT NULL, dag TEXT NOT NULL, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS factuur_herinneringen_factuur ON factuur_herinneringen(factuur_id);
` };
