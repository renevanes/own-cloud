import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "./auth.js";
import { db } from "./db.js";

/**
 * Is er iets nieuws? De webapp krijgt het over de open lijn (src/lijn) of vraagt anders elke paar seconden /api/stand, en haalt alleen opnieuw
 * op wat veranderde.
 *
 * Elk onderdeel heeft per gebruiker een stand die verandert bij elke wijziging, van welk toestel of programma die ook komt
 * (de app, een mailprogramma, binnenkomende mail, een import). Tijdelijke triggers op deze databaseverbinding houden dat bij:
 * er wordt niets opgeslagen of naar andere servers gekopieerd. Na een herstart of bij een andere leider is elke stand anders,
 * en haalt de webapp alles één keer opnieuw op.
 *
 * Nieuw onderdeel: zet de tabel in TABELLEN en in web/features/verversen.js hoe het scherm ververst.
 */
const EIGENAAR = "{rij}.user_id";
const DELEN = "(SELECT CASE {rij}.kind WHEN 'calendar' THEN 'agenda' WHEN 'album' THEN 'fotos' WHEN 'tasklist' THEN 'taken' WHEN 'note' THEN 'notities' WHEN 'addressbook' THEN 'contacten' WHEN 'wiki' THEN 'wiki' ELSE 'bestanden' END)";
const ALBUMS = "a.user_id FROM album_photos ap JOIN albums a ON a.id = ap.album_id WHERE ap.photo_id = {rij}.id"; // ook wie hem in een album ziet
const TAAK = "user_id FROM tasks WHERE id = {rij}.task_id"; // wie de lijst deelt, telt de eigenaar mee
const PRAAT = "user_id FROM chat_leden WHERE gesprek_id = {rij}.{gesprek}"; // iedereen in het gesprek
const WIKI = "r.user_id FROM wiki_paginas p JOIN wiki_ruimtes r ON r.id = p.ruimte_id WHERE p.id = {rij}.pagina_id"; // wie de ruimte ziet, telt de eigenaar mee
const BEHEER = "b.user_id FROM groep_leden l JOIN groep_leden b ON b.groep_id = l.groep_id AND b.beheer = 1 WHERE l.user_id = {rij}.user_id"; // wie over deze persoon beslist
/** Tabel, onderdeel, en bij wie er iets verandert (soms meer mensen). Het onderdeel staat tussen aanhalingstekens of is een uitdrukking. */
const TABELLEN: [tabel: string, onderdeel: string, ...wie: string[]][] = [
  ["ereader_boeken", "'ereader'", EIGENAAR], ["ereader_merken", "'ereader'", EIGENAAR], ["later_lezen", "'later-lezen'", EIGENAAR], ["papieren", "'papieren'", EIGENAAR], ["teken_stukken", "'tekenen'", EIGENAAR], ["teken_mensen", "'tekenen'", EIGENAAR], ["geheimlinks", "'geheimlink'", EIGENAAR], ["webtaken", "'webtaken'", EIGENAAR], ["spotify_koppeling", "'spotify'", EIGENAAR],
  ["messages", "'mail'", EIGENAAR], ["mail_labels", "'mail'", EIGENAAR], ["mail_snooze", "'mail'", EIGENAAR], ["mail_afzender", "'mail'", EIGENAAR], ["wegwerpadressen", "'mail'", EIGENAAR],
  ["postvak_leden", "'mail'", EIGENAAR], ["groep_post", "'mail'", EIGENAAR], ["machtigingen", "'mail'", EIGENAAR, "{rij}.wie"], ["gesprek_team", "'mail'", "{rij}.postvak_id"], ["gesprek_notities", "'mail'", "{rij}.postvak_id"],
  ["calendars", "'agenda'", EIGENAAR], ["events", "'agenda'", EIGENAAR], ["event_guests", "'agenda'", EIGENAAR], ["event_ruimtes", "'agenda'", "user_id FROM events WHERE id = {rij}.event_id"], ["agenda_volgen", "'agenda'", EIGENAAR],
  ["photos", "'fotos'", EIGENAAR, ALBUMS], ["albums", "'fotos'", EIGENAAR],
  ["album_photos", "'fotos'", "user_id FROM albums WHERE id = {rij}.album_id"],
  ["photo_tags", "'fotos'", "user_id FROM photos WHERE id = {rij}.photo_id"],
  ["foto_bewerkingen", "'fotos'", "user_id FROM photos WHERE id = {rij}.photo_id"],
  ["files", "'bestanden'", EIGENAAR], ["file_labels", "'bestanden'", EIGENAAR], ["opslag_vast", "'bestanden'", EIGENAAR], ["opslag_terug", "'bestanden'", EIGENAAR], ["gdrive_elders", "'bestanden'", EIGENAAR],
  ["tasks", "'taken'", EIGENAAR], ["taak_team", "'taken'", TAAK], ["taak_reacties", "'taken'", TAAK], ["task_lists", "'taken'", EIGENAAR],
  ["klanten", "'werk'", EIGENAAR], ["klant_projecten", "'werk'", EIGENAAR], ["klant_contact", "'werk'", EIGENAAR], ["klant_koppelingen", "'werk'", EIGENAAR], ["uren", "'werk'", EIGENAAR], ["uren_klok", "'werk'", EIGENAAR], ["ritten", "'werk'", EIGENAAR], ["project_team", "'werk'", EIGENAAR], ["uren_samen", "'werk'", EIGENAAR, "user_id FROM klant_projecten WHERE id = {rij}.project_id"], ["facturen", "'werk'", EIGENAAR], ["factuur_betalingen", "'werk'", EIGENAAR], ["inkoop", "'werk'", EIGENAAR], ["inkoop_websites", "'werk'", EIGENAAR], ["inkoop_overzet", "'werk'", EIGENAAR], ["boekhoud_over", "'werk'", EIGENAAR], ["bank_regels", "'werk'", EIGENAAR], ["offertes", "'werk'", EIGENAAR], ["factuur_herhalen", "'werk'", EIGENAAR], ["klant_afspraken", "'werk'", EIGENAAR], ["urenbriefjes", "'werk'", EIGENAAR], ["klant_paginas", "'werk'", EIGENAAR], ["klant_pagina_dingen", "'werk'", EIGENAAR], ["klant_vragen", "'werk'", EIGENAAR],
  ["bestellingen", "'werk'", EIGENAAR], ["bestelformulieren", "'werk'", EIGENAAR],
  ["onkosten", "'onkosten'", "1", "id FROM users"], ["onkosten_rekening", "'onkosten'", "1", "id FROM users"], // wie ze uitbetaalt, kan met een rol of via een groep
  ["rechten", "'rechten'", "1", "id FROM users"], ["rollen", "'rechten'", "1", "id FROM users"], ["eigen_rollen", "'rechten'", "1", "id FROM users"],
  ["diensten", "'rooster'", EIGENAAR, "1", "user_id FROM groep_leden WHERE groep_id = {rij}.rooster", "id FROM users WHERE {rij}.rooster = 0"], ["rooster_plan", "'rooster'", "1", "user_id FROM groep_leden WHERE groep_id = {rij}.rooster AND beheer = 1"],
  ["rooster_verzoek", "'rooster'", "1", "id FROM users"], ["rooster_niet", "'rooster'", EIGENAAR, "1", BEHEER], ["rooster_mens", "'rooster'", "1", BEHEER], ["afwezig", "'rooster'", "1", "id FROM users"],
  ["tickets", "'tickets'", "1", "{rij}.melder", "{rij}.door", "{rij}.wie", "user_id FROM ticket_mensen WHERE ticket_id = {rij}.id", "user_id FROM groep_leden WHERE groep_id = (SELECT groep_id FROM ticket_loketten WHERE id = {rij}.loket)", "id FROM users WHERE (SELECT groep_id FROM ticket_loketten WHERE id = {rij}.loket) IS NULL"],
  ["apparaten", "'apparaten'", "1", "id FROM users"],
  ...["verenigingen", "vereniging_leden", "vereniging_soorten", "vereniging_termijnen", "vereniging_functies", "vereniging_overdrachten", "vereniging_tips", "vereniging_rondes", "vereniging_posten", "vereniging_bankregels", "vereniging_incassos", "vereniging_post", "vereniging_post_aan"].map((t): [string, string, string, string] => [t, "'vereniging'", "1", "user_id FROM groep_leden WHERE groep_id = {rij}.groep_id"]),
  ["ticket_gezien", "'tickets'", EIGENAAR], ["ticket_loketten", "'tickets'", "1", "id FROM users"], ["ticket_keuzes", "'tickets'", "1", "id FROM users"], ["ticket_loket_buiten", "'tickets'", "1"], ["ticket_dienst", "'tickets'", "1", "id FROM users"], ["ticket_dienst_over", "'tickets'", "1", "id FROM users"],
  ["chat_leden", "'chat'", EIGENAAR], ["chat_gesprekken", "'chat'", PRAAT.replace("{gesprek}", "id")], ["chat_berichten", "'chat'", PRAAT.replace("{gesprek}", "gesprek_id")],
  ["wiki_ruimtes", "'wiki'", EIGENAAR], ["wiki_paginas", "'wiki'", "user_id FROM wiki_ruimtes WHERE id = {rij}.ruimte_id"], ["wiki_reacties", "'wiki'", WIKI], ["wiki_bijlagen", "'wiki'", WIKI], ["wiki_ster", "'wiki'", EIGENAAR],
  ["user_notes", "'notities'", EIGENAAR], ["contacts", "'contacten'", EIGENAAR], ["adresboeken", "'contacten'", EIGENAAR], ["contact_boek", "'contacten'", "user_id FROM adresboeken WHERE id = {rij}.boek_id"], ["meldingen", "'meldingen'", EIGENAAR],
  ["persoonlijk", "'persoonlijk'", EIGENAAR], ["omgevingen", "'omgevingen'", EIGENAAR], ["omgeving_plek", "'omgevingen'", EIGENAAR],
  ["vragenlijsten", "'vragenlijsten'", EIGENAAR, "user_id FROM vragenlijst_wie WHERE lijst_id = {rij}.id"], ["vragenlijst_wie", "'vragenlijsten'", EIGENAAR], ["vragenlijst_antwoorden", "'vragenlijsten'", "user_id FROM vragenlijsten WHERE id = {rij}.lijst_id"],
  ...["boodschappen", "boodschap_eerder", "recepten", "weekmenu", "klusjes", "klus_gedaan", "zakgeld", "zakgeld_vast", "prikbord", "gezin_gegevens"].map((t): [string, string, string] => [t, "'thuis'", EIGENAAR]), // van de groep
  ["kind_vragen", "'thuis'", EIGENAAR, "groep_id FROM groep_leden WHERE user_id = {rij}.user_id"], ["kinderen", "'thuis'", EIGENAAR], ["kind_onderdelen", "'thuis'", EIGENAAR],
  ["groep_leden", "'thuis'", "{rij}.groep_id"],
  ["verbonden_delingen", "(SELECT CASE {rij}.soort WHEN 'calendar' THEN 'agenda' WHEN 'file' THEN 'bestanden' WHEN 'album' THEN 'fotos' ELSE 'taken' END)", EIGENAAR], // een uitnodiging uit een andere cloud
  ["resource_shares", DELEN, "{rij}.owner_id", "{rij}.member_id"],
];
const ONDERDELEN = ["ereader", "spotify", "later-lezen", "papieren", "tekenen", "geheimlink", "webtaken", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "contacten", "meldingen", "persoonlijk", "chat", "wiki", "onkosten", "rooster", "tickets", "apparaten", "vereniging", "vragenlijsten", "thuis", "werk", "omgevingen", "rechten"] as const;
type Onderdeel = (typeof ONDERDELEN)[number];
const GEDEELD: Partial<Record<Onderdeel, string>> = { agenda: "calendar", fotos: "album", bestanden: "file", taken: "tasklist", notities: "note", contacten: "addressbook", wiki: "wiki" };

const start = crypto.randomBytes(6).toString("base64url");
const standen = new Map<string, number>();
let teller = 0, klaar = false;
/** Meteen iets doen als er iets verandert (src/lijn, src/samen). Loopt midden in het schrijven: alleen onthouden dat het gebeurde, niet zelf lezen of schrijven. */
const luisteraars: ((onderdeel: string, wie: number) => void)[] = [];
export const bijStand = (f: (onderdeel: string, wie: number) => void) => void luisteraars.push(f);

function installeer() {
  if (klaar) return;
  klaar = true;
  db.function("_stand", (onderdeel: unknown, wie: unknown) => { if (wie !== null) { standen.set(`${onderdeel}:${wie}`, ++teller); for (const f of luisteraars) f(String(onderdeel), Number(wie)); } return null; });
  for (const [tabel, onderdeel, ...wie] of TABELLEN)
    for (const [wat, rij] of [["INSERT", "NEW"], ["UPDATE", "NEW"], ["DELETE", "OLD"]]) {
      const roep = wie.map((w) => `SELECT _stand(${onderdeel}, ${w.replace(/( FROM |$)/, ")$1")};`.replaceAll("{rij}", rij)).join(" ");
      db.exec(`CREATE TEMP TRIGGER "_stand_${tabel}_${wat}" AFTER ${wat} ON main."${tabel}" BEGIN ${roep} END`);
    }
}

/** Van wie deze persoon in dit onderdeel iets ziet: zichzelf, wie iets met hem deelt, en de postvakken waar hij in mag of die hij voor een ander leest. */
function wieTellen(onderdeel: Onderdeel, ik: number): number[] {
  if (onderdeel === "mail") return [ik, ...db.prepare("SELECT postvak_id FROM postvak_leden WHERE user_id = ? UNION SELECT user_id FROM machtigingen WHERE wie = ? AND mail = 'lezen'").pluck().all(ik, ik) as number[]];
  if (onderdeel === "thuis") return [ik, ...db.prepare("SELECT groep_id FROM groep_leden WHERE user_id = ?").pluck().all(ik) as number[]];
  const soort = GEDEELD[onderdeel];
  return soort ? [ik, ...db.prepare("SELECT DISTINCT owner_id FROM resource_shares WHERE kind = ? AND member_id = ? AND status = 'accepted'").pluck().all(soort, ik) as number[]] : [ik];
}

export function standVan(ik: number): Record<Onderdeel, string> {
  // data_version verandert als een ander programma in deze database schrijft (importeren via de opdrachtregel): dan alles.
  const basis = `${start}.${db.pragma("data_version", { simple: true })}`;
  return Object.fromEntries(ONDERDELEN.map((o) => [o, `${basis}.${Math.max(...wieTellen(o, ik).map((w) => standen.get(`${o}:${w}`) ?? 0))}`])) as Record<Onderdeel, string>;
}

export function standRoutes(app: FastifyInstance) {
  installeer();
  app.addHook("preHandler", requireAuth);
  app.get("/api/stand", async (req) => standVan(uid(req)));
}
