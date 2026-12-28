/** Alle onderdelen uit web/features, met wat ze van de rest van de app nodig hebben. app.js maakt ze één keer, bij het openen. */
import { createFeatures } from "../features/index.js";
import { melding } from "../features/melding.js";
import { cal, loadCalendar, toonAls, verversAgenda } from "./agenda.js";
import { $, api, esc, fmtDate } from "./basis.js";
import { fillAlbums, fotoKeuze, haalFotos, loadPhotos, ph, showAlbum, verversFotos } from "./fotos.js";
import { healthData, phoneFold } from "./gezondheid.js";
import { me } from "./inloggen.js";
import { avatar, beantwoord, doeMetToets, drawMessages, kiesMetToets, loadFolders, loadMessages, mail, mailGewijzigd, naarLijst, sluitBericht, sluitMappen, stapBericht, veegMail, verversMail } from "./mail.js";
import { afspraakGewijzigd, afspraakHier, metTerugknop, nieuweAfspraak, zoekAfspraak, zoekBestand, zoekContact, zoekElders, zoekFoto, zoekMail } from "./openen.js";
import { loaded, switchTab } from "./tabs.js";

export let features;
export function maakOnderdelen() {
  features = createFeatures({ api, esc, datum: fmtDate, me: () => me, openers: { mail: zoekMail, agenda: zoekAfspraak, contacten: zoekContact, bestanden: zoekBestand, elders: zoekElders, fotos: zoekFoto }, postvakGekozen: () => { mail.folder = "inbox"; mail.label = null; mail.q = ""; $("#mailQ").value = ""; sluitMappen(); sluitBericht(); loadFolders(); loadMessages(); }, reloadMail: () => { if (loaded.mail) { loadMessages(); loadFolders(); } }, reloadShared: async () => {
  await Promise.all([features.gezin.refresh(), features.omgevingen.laad()]); // ook wat er net bij kwam, heeft een omgeving
  if (loaded.agenda) { cal.calendars = await api("/api/calendars"); await loadCalendar(); }
  if (loaded.fotos && ph.album) fillAlbums(await haalAlbums(api));
}, openAlbum: (id) => showAlbum(id), photosChanged: () => verversFotos(), fotolijst: { items: () => ph.items, klaar: () => ph.done, album: () => ph.album, filter: () => ph.filter, keuze: fotoKeuze, meer: () => loadPhotos(), nummers: () => haalFotos(null, 1, { ids: "1" }), opnieuw: async () => { if (await verversFotos().catch(() => false) === false) loadPhotos(true); } }, ververs: { mail: verversMail, agenda: verversAgenda, fotos: verversFotos }, tasksChanged: () => { if (loaded.agenda) loadCalendar().catch(() => {}); return features.vandaag.refresh(); },
  agenda: { open: afspraakHier, nieuw: nieuweAfspraak, gewijzigd: () => afspraakGewijzigd(), stand: () => cal, toonAls: (soort) => toonAls(soort) }, lijst: { items: () => mail.items, draw: () => drawMessages(), changed: () => mailGewijzigd(true), shut: () => sluitBericht() }, melding, naarScherm: (hash) => switchTab(hash), post: { open: zoekMail, antwoord: beantwoord, vegen: veegMail, rondje: (m) => avatar(m.from_name || m.from_addr), stap: stapBericht, toets: doeMetToets, kies: kiesMetToets, lijst: naarLijst }, metTerugknop,
  gezond: () => healthData, logUit: () => $("#logout").click(), klapTelefoon: (deel) => { phoneFold.open = deel; } });
}
