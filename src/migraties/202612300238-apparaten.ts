export default { name: "Lijst van apparaten", sql: `
  -- Alles waar iemand voor moet zorgen: laptops, telefoons, schermen, printers, sleutels. Wie het heeft staat in user_id, of als tekst in bij (een plek, of iemand zonder account).
  CREATE TABLE IF NOT EXISTS apparaten (id INTEGER PRIMARY KEY AUTOINCREMENT, naam TEXT NOT NULL, soort TEXT NOT NULL DEFAULT 'anders', nummer TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', serie TEXT NOT NULL DEFAULT '',
    user_id INTEGER, bij TEXT NOT NULL DEFAULT '', terug INTEGER NOT NULL DEFAULT 0, -- terug: wie het had is weg, het moet nog terugkomen
    plek TEXT NOT NULL DEFAULT '', stand TEXT NOT NULL DEFAULT 'gebruik', -- gebruik | voorraad | reparatie | weg
    gekocht TEXT, prijs INTEGER, winkel TEXT NOT NULL DEFAULT '', garantie TEXT, notitie TEXT NOT NULL DEFAULT '',
    beveiligd TEXT NOT NULL DEFAULT 'zoek', updates TEXT NOT NULL DEFAULT 'zoek', -- zoek | ja | nee | nvt
    bezit TEXT, -- dezelfde regel op de lijst van Compliance, zodat het daar niet dubbel staat
    toestel TEXT, -- het toestel waarmee iemand is ingelogd (src/toestellen)
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, weg_op INTEGER);
  CREATE INDEX IF NOT EXISTS apparaten_van ON apparaten(user_id);
  -- Wat ermee gebeurde: bij wie het was, wanneer het in reparatie ging.
  CREATE TABLE IF NOT EXISTS apparaat_regels (id INTEGER PRIMARY KEY AUTOINCREMENT, apparaat_id INTEGER NOT NULL, door INTEGER, tijd INTEGER NOT NULL, gegevens TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS apparaat_regels_van ON apparaat_regels(apparaat_id);
` };
