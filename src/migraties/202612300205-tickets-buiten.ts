export default { name: "Tickets van buiten de cloud", sql: `
  -- Wat een loket openzet voor mensen zonder account: een link met een formulier, een postvak waar meldingen binnenkomen, en een knop op de klantpagina.
  CREATE TABLE IF NOT EXISTS ticket_loket_buiten (loket INTEGER PRIMARY KEY, link INTEGER NOT NULL DEFAULT 0, token TEXT, uitleg TEXT NOT NULL DEFAULT '', keuzes TEXT NOT NULL DEFAULT '[]', bijlagen INTEGER NOT NULL DEFAULT 1,
    klantpagina INTEGER NOT NULL DEFAULT 0, postvak INTEGER, post_sinds INTEGER, post_vanaf INTEGER, -- mail van voor dit moment (en dit nummer) blijft gewoon mail
    antwoord INTEGER NOT NULL DEFAULT 1, bevestig INTEGER NOT NULL DEFAULT 0, gewijzigd INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS ticket_loket_buiten_token ON ticket_loket_buiten(token) WHERE token IS NOT NULL;
  -- Wie het meldde, als dat iemand zonder account is. Van de link naar zijn eigen pagina staat hier alleen de hash; nummer telt op als er een ander adres komt.
  CREATE TABLE IF NOT EXISTS ticket_buiten (ticket_id INTEGER PRIMARY KEY, via TEXT NOT NULL, -- link | klant (zijn klantpagina) | mail | hand (iemand achter het loket vulde het in)
    naam TEXT NOT NULL DEFAULT '', mail TEXT NOT NULL DEFAULT '', telefoon TEXT NOT NULL DEFAULT '', klant_id TEXT, taal TEXT NOT NULL DEFAULT 'nl', token_hash TEXT, nummer INTEGER NOT NULL DEFAULT 0, geopend INTEGER, verdacht INTEGER NOT NULL DEFAULT 0,
    gemaild INTEGER NOT NULL DEFAULT 0); -- tot en met deze regel is bekeken of het antwoord gemaild moest worden
  CREATE UNIQUE INDEX IF NOT EXISTS ticket_buiten_token ON ticket_buiten(token_hash) WHERE token_hash IS NOT NULL;
  CREATE INDEX IF NOT EXISTS ticket_buiten_klant ON ticket_buiten(klant_id) WHERE klant_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS ticket_buiten_mail ON ticket_buiten(mail);
  -- Mail uit het postvak van een loket. Bekeken zonder ticket: er zat geen mens achter, of het ticket is verwijderd. echt: is de afzender bewezen (1), niet bewezen (0) of niet na te kijken.
  CREATE TABLE IF NOT EXISTS ticket_mails (message_id INTEGER PRIMARY KEY, ticket_id INTEGER, echt INTEGER, bekeken INTEGER NOT NULL DEFAULT 1, tijd INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ticket_mails_ticket ON ticket_mails(ticket_id);
` };
