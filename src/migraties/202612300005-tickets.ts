export default { name: "Tickets", sql: `
  -- Een loket is waar een vraag binnenkomt: IT, personeelszaken, het gebouw. Erachter zit een groep, of (leeg) de eigenaar en wie het recht Tickets kreeg.
  CREATE TABLE IF NOT EXISTS ticket_loketten (id INTEGER PRIMARY KEY AUTOINCREMENT, naam TEXT NOT NULL, uitleg TEXT NOT NULL DEFAULT '', groep_id INTEGER, volgorde INTEGER NOT NULL DEFAULT 0, weg INTEGER NOT NULL DEFAULT 0, gemaakt INTEGER NOT NULL);
  -- Waar iemand uit kiest bij het melden, met de extra vragen en de stappen die erbij horen (lijstjes als JSON).
  CREATE TABLE IF NOT EXISTS ticket_keuzes (id INTEGER PRIMARY KEY AUTOINCREMENT, loket INTEGER NOT NULL, naam TEXT NOT NULL, uitleg TEXT NOT NULL DEFAULT '', soort TEXT NOT NULL, gevolg INTEGER NOT NULL DEFAULT 3, haast INTEGER NOT NULL DEFAULT 3,
    akkoord TEXT NOT NULL DEFAULT '',   -- leeg | leiding | eigenaar: wie het eerst goed moet vinden
    vragen TEXT NOT NULL DEFAULT '[]', stappen TEXT NOT NULL DEFAULT '[]', volgorde INTEGER NOT NULL DEFAULT 0, weg INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, -- ook het nummer dat mensen zien
    loket INTEGER NOT NULL, soort TEXT NOT NULL,  -- storing | vraag | probleem | wijziging
    stand TEXT NOT NULL,                -- nieuw | bezig | wacht (op de melder) | extern (op iets van buiten) | opgelost | dicht
    titel TEXT NOT NULL, tekst TEXT NOT NULL DEFAULT '', keuze INTEGER,
    melder INTEGER, door INTEGER, wie INTEGER, -- wie het meldde (0: de cloud zelf, leeg: iemand die weg is), wie het voor hem invulde, en wie het oplost
    gevolg INTEGER NOT NULL, haast INTEGER NOT NULL, voorrang INTEGER NOT NULL, hoort_bij INTEGER,
    gemaakt INTEGER NOT NULL, gewijzigd INTEGER NOT NULL, gereageerd INTEGER, opgelost INTEGER, gesloten INTEGER, heropend INTEGER NOT NULL DEFAULT 0,
    reageer_voor INTEGER, klaar_voor INTEGER, wacht_sinds INTEGER, gewacht INTEGER NOT NULL DEFAULT 0, gewaarschuwd INTEGER NOT NULL DEFAULT 0, -- gewacht: werkminuten waarin de tijd stilstond
    reactie_op_tijd INTEGER, op_tijd INTEGER, duur INTEGER, -- vastgelegd op het moment zelf, zodat andere regels het verleden niet veranderen
    oplossing TEXT NOT NULL DEFAULT '', cijfer INTEGER,
    akkoord TEXT NOT NULL DEFAULT '', akkoord_door INTEGER, akkoord_op INTEGER, akkoord_reden TEXT NOT NULL DEFAULT '', -- leeg | gevraagd | goed | nee
    plan_van INTEGER, plan_tot INTEGER, risico INTEGER, terugweg TEXT NOT NULL DEFAULT '', -- alleen bij een wijziging
    bron TEXT NOT NULL DEFAULT '', sleutel TEXT);  -- waar het vandaan kwam (mail, cloud, regel), en waaraan de cloud zijn eigen ticket herkent
  CREATE INDEX IF NOT EXISTS tickets_loket ON tickets(loket, stand, voorrang);
  CREATE INDEX IF NOT EXISTS tickets_melder ON tickets(melder, stand);
  CREATE INDEX IF NOT EXISTS tickets_wie ON tickets(wie, stand);
  CREATE INDEX IF NOT EXISTS tickets_bij ON tickets(hoort_bij) WHERE hoort_bij IS NOT NULL;
  CREATE INDEX IF NOT EXISTS tickets_sleutel ON tickets(sleutel) WHERE sleutel IS NOT NULL;
  CREATE INDEX IF NOT EXISTS tickets_klok ON tickets(stand, klaar_voor);
  CREATE TABLE IF NOT EXISTS ticket_regels (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, soort TEXT NOT NULL, -- antwoord | notitie (alleen voor wie het oplost) | stap (wat er veranderde)
    wie INTEGER, tekst TEXT NOT NULL DEFAULT '', gegevens TEXT NOT NULL DEFAULT '{}', tijd INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ticket_regels_ticket ON ticket_regels(ticket_id, tijd);
  CREATE TABLE IF NOT EXISTS ticket_mensen (ticket_id INTEGER NOT NULL, user_id INTEGER NOT NULL, rol TEXT NOT NULL, PRIMARY KEY (ticket_id, user_id)); -- volgt | akkoord
  CREATE INDEX IF NOT EXISTS ticket_mensen_wie ON ticket_mensen(user_id);
  CREATE TABLE IF NOT EXISTS ticket_gezien (ticket_id INTEGER NOT NULL, user_id INTEGER NOT NULL, tijd INTEGER NOT NULL, PRIMARY KEY (ticket_id, user_id));
  CREATE TABLE IF NOT EXISTS ticket_stappen (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, tekst TEXT NOT NULL, klaar INTEGER, door INTEGER, volgorde INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS ticket_stappen_ticket ON ticket_stappen(ticket_id);
  CREATE TABLE IF NOT EXISTS ticket_dingen (ticket_id INTEGER NOT NULL, soort TEXT NOT NULL, ding TEXT NOT NULL, PRIMARY KEY (ticket_id, soort, ding)); -- waar het over gaat: een server, een wikipagina, een klant
  CREATE INDEX IF NOT EXISTS ticket_dingen_ding ON ticket_dingen(soort, ding);
  CREATE TABLE IF NOT EXISTS ticket_bijlagen (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, regel_id INTEGER, van INTEGER NOT NULL, soort TEXT NOT NULL, ding INTEGER NOT NULL, naam TEXT NOT NULL, grootte INTEGER NOT NULL DEFAULT 0, kijk TEXT NOT NULL DEFAULT '', intern INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS ticket_bijlagen_ticket ON ticket_bijlagen(ticket_id);
` };
