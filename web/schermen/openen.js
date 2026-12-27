/** Iets openen dat je bij Zoeken of op een ander scherm aantikt. */
import { cal, loadCalendar, openEvent } from "./agenda.js";
import { $, api } from "./basis.js";
import { ph, showPhoto } from "./fotos.js";
import { mail, openMessage } from "./mail.js";
import { features } from "./onderdelen.js";
import { loaded, switchTab } from "./tabs.js";

const vanZoeken = (hash) => { history.pushState(null, "", "#" + hash); return switchTab(hash); };
let onderweg = null;
function stapTerug() {
  const deze = onderweg = new Promise((klaar) => { addEventListener("popstate", klaar, { once: true }); setTimeout(klaar, 600); }).then(() => { if (onderweg === deze) onderweg = null; });
  history.back();
}
/** Een venster dat vanuit zoeken opent: de terugknop van de telefoon sluit eerst alleen dat venster. */
export function metTerugknop(dlg) {
  // Ging er net een ander venster dicht, dan is de browser nog één stap onderweg terug. Die stap zou dit venster meteen weer sluiten.
  if (onderweg) return void onderweg.then(() => { if (dlg.open) metTerugknop(dlg); });
  history.pushState({ venster: dlg.id }, "");
  let terug = false;
  const pop = () => { terug = true; dlg.close(); };
  window.addEventListener("popstate", pop, { once: true });
  dlg.addEventListener("close", () => { window.removeEventListener("popstate", pop); if (!terug) stapTerug(); }, { once: true });
}
export async function zoekMail(r) { vanZoeken("mail"); mail.vanZoeken = true; return openMessage(r.id); }
export async function zoekContact(r) { loaded.contacten = true; vanZoeken("contacten"); await features.contacts.open(r.id); }
export async function zoekAfspraak(r) {
  const full = await api("/api/events/" + r.id), d = new Date(r.datum);
  cal.calendars = await api("/api/calendars");
  cal.selected = d; cal.month = new Date(d.getFullYear(), d.getMonth(), 1);
  const stond = loaded.agenda; vanZoeken("agenda"); if (stond) loadCalendar();
  openEvent({ ...full, occurrence_start: full.rrule ? r.datum : undefined }); metTerugknop($("#eventDlg"));
}
/** Vanuit Vandaag: een afspraak openen of een nieuwe aanvullen, zonder dat scherm te verlaten. `bewaard` volgt na opslaan. */
export async function afspraakHier(e) {
  const [full, agendas] = await Promise.all([api("/api/events/" + e.id), api("/api/calendars")]);
  cal.calendars = agendas;
  openEvent({ ...full, occurrence_start: e.recurring ? e.occurrence_start : undefined }); metTerugknop($("#eventDlg"));
}
export async function nieuweAfspraak(pre, bewaard) {
  cal.calendars = await api("/api/calendars");
  openEvent(pre, bewaard); metTerugknop($("#eventDlg"));
}
export const afspraakGewijzigd = () => { if (loaded.agenda) loadCalendar().catch(() => {}); features.vandaag.refresh(); };
export async function zoekBestand(r) {
  await vanZoeken("bestanden" + (r.isMap ? "/" + r.id : r.map ? "/" + r.map : r.los ? "/gedeeld" : ""));
  if (!r.isMap) features.bestanden.view(r);
}
/** Wat bij een andere dienst blijft staan: de map openen waar het in staat, en dan het bestand. */
export async function zoekElders(r) { await vanZoeken("bestanden/" + (r.isMap ? r.id : r.in)); if (!r.isMap) features.bestanden.view(r); }
export function zoekFoto(r, items) { ph.lijst = items; showPhoto(items.indexOf(r)); metTerugknop($("#photoDlg")); }

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startOpenen() {
  // Elk resultaat opent in zijn eigen onderdeel, als een nieuwe stap: de terugknop brengt je terug bij je zoekresultaten.
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && !$("#app").hidden && !$("dialog[open]")) { e.preventDefault(); if ($("#tab-zoeken").hidden) location.hash = "zoeken"; $("#zoekQ").select(); }
  });
}
