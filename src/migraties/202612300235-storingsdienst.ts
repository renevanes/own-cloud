export default { name: "Storingsdienst bij een loket", sql: `
  -- Per loket: wie er om de beurt oproepbaar is, wanneer het wisselt, en wat er gebeurt als iemand niet reageert.
  CREATE TABLE IF NOT EXISTS ticket_dienst (loket INTEGER PRIMARY KEY, aan INTEGER NOT NULL DEFAULT 0, mensen TEXT NOT NULL DEFAULT '[]', elke TEXT NOT NULL DEFAULT 'week', -- week | dag
    dag INTEGER NOT NULL DEFAULT 1, tijd INTEGER NOT NULL DEFAULT 540, -- wisselt op deze weekdag (1 = maandag) en deze minuut
    begin INTEGER NOT NULL, -- het begin van de eerste beurt, in de tijd op de klok hier
    wanneer TEXT NOT NULL DEFAULT 'buiten', vanaf INTEGER NOT NULL DEFAULT 2, verder INTEGER NOT NULL DEFAULT 15,
    buiten INTEGER NOT NULL DEFAULT 1, -- ook voor storingen van mensen zonder account
    sinds INTEGER NOT NULL, gewijzigd INTEGER NOT NULL);
  -- Een ander neemt een beurt of een stuk ervan over. De laatste die er iets over zei telt.
  CREATE TABLE IF NOT EXISTS ticket_dienst_over (id INTEGER PRIMARY KEY, loket INTEGER NOT NULL, van INTEGER NOT NULL, tot INTEGER NOT NULL, wie INTEGER NOT NULL, door INTEGER, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ticket_dienst_over_loket ON ticket_dienst_over(loket, tot);
  -- Wie voor welk ticket een oproep kreeg. keer telt op als het ticket opnieuw opengaat, plek is de hoeveelste die gevraagd werd.
  CREATE TABLE IF NOT EXISTS ticket_oproepen (id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL, loket INTEGER NOT NULL, wie INTEGER, keer INTEGER NOT NULL, plek INTEGER NOT NULL, tijd INTEGER NOT NULL, UNIQUE (ticket_id, keer, plek));
  CREATE INDEX IF NOT EXISTS ticket_oproepen_tijd ON ticket_oproepen(loket, tijd);
` };
