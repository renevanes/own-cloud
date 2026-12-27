/** De datum die een foto had voordat iemand hem zelf wijzigde (src/photos/datum.ts). Geen rij = nooit gewijzigd. */
export default { name: "Datum van foto's wijzigen", sql: `
  CREATE TABLE IF NOT EXISTS foto_datums (
    photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
    eigen INTEGER NOT NULL
  );
` };
