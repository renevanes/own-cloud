export default { name: "Meerdere bedrijven", sql: `
  CREATE TABLE IF NOT EXISTS factuur_zaken (
    maker INTEGER PRIMARY KEY,               -- min het nummer van de omgeving; je eerste bedrijf staat in factuur_bedrijf
    user_id INTEGER NOT NULL, gegevens TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS btw_zaken (
    maker INTEGER NOT NULL, user_id INTEGER NOT NULL, jaar INTEGER NOT NULL, kwartaal INTEGER NOT NULL, dag TEXT NOT NULL, saldo INTEGER NOT NULL,
    PRIMARY KEY (maker, jaar, kwartaal)
  );
` };
