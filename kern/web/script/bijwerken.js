/* ---------- Bijwerken en Wat is er nieuw (kern 2.7.0; Java: nl.rene.kern.Bijwerken) ----------
 * De werking van de updatebalk: welke stap, welke tekst, wanneer de knop kan, en de waakhond. Tekenen doet de app via
 * kernApp (zie basis.js): updBalk(tekst, procent, knop) (tekst null = weg; procent -1 = bezig zonder getal, null = geen
 * balk; knop [label, uit] of null), updControle(tekst) (de knop Controleren op updates; null = gewone tekst),
 * updInterface(handmatig) (een nieuwe interface staat klaar: herladen als het veilig kan) en versie() (voor "je hebt de
 * nieuwste versie"). Java stuurt alles naar window.onUpdateStatus. Een element #upd-live (aria-live) van de app krijgt de
 * stappen voor een schermlezer (zonder: niets). */
let updAvail = '', updKind = '', updPhase = '', updDog = null, updDogMs = 90000;
let updReady = '', updReloadingVersion = '';
/** Versie van de nieuwe app die al gedownload is: Installeren hoeft dan alleen nog te installeren (Updater.klaar). */
let updKlaar = '';
const UPD_BUSY = ['start', 'download', 'wacht', 'check', 'install', 'committed']; // dan geen tweede keer starten
function updMB(b){ return fmtMB(b, 1); }
/** Tekst en percentage (-1 = onbekend) bij een stap. Zuiver. */
function updStep(r){
  const pct = r.total > 0 ? Math.min(100, Math.floor(r.done / r.total * 100)) : -1;
  const size = pct >= 0 ? ' ' + pct + '% (' + t('{a} van {b}', { a: updMB(r.done), b: updMB(r.total) }) + ')' : r.done > 0 ? ' ' + updMB(r.done) : '';
  switch (r.phase) {
    case 'start': return [updKlaar ? t('Installeren…') : t('Nieuwe versie ophalen…'), -1]; // al gedownload: niet opnieuw ophalen
    case 'download': return [t(r.kind === 'apk' ? 'Downloaden…' : 'Interface bijwerken…') + size, pct];
    case 'wacht': return [t('Even geen verbinding; gaat zo verder…') + size, pct]; // het deel dat er al is blijft staan
    case 'download2': return [t('Startscherm bijwerken…') + size, pct];
    case 'check': return [t('Controleren of de download klopt…'), -1];
    case 'install': return [t('Klaarzetten voor installatie…'), -1];
    case 'committed': return [t('Installeren… de app start zo opnieuw'), -1];
    case 'save': return [t('Bijna klaar…'), -1];
    default: return [t('Bezig…'), -1];
  }
}
/** Voor een schermlezer: alleen de fase (zonder procenten), ook als dezelfde tekst nog eens komt. */
function updSay(tt){ const l = $('#upd-live'); if (!l) return; l.textContent = ''; setTimeout(() => { l.textContent = tt; }, 60); }
function updShow(text, pct, btn){ try { kernApp.updBalk(text, pct, btn); } catch (e) { console.error(e); } }
function updControleTekst(tekst){ try { kernApp.updControle(tekst); } catch (e) { console.error(e); } }
function updAvailShow(){
  if (updKlaar && (!updAvail || updAvail === updKlaar)) { updAvail = updKlaar; updShow(t('Versie {n} is gedownload; tik op Installeren', { n: updKlaar }), null, [t('Installeren'), false]); }
  else if (updAvail) updShow(t('Nieuwe versie {n} is beschikbaar', { n: updAvail }), null, [t('Installeren'), false]);
  else if (updReady) updShow(t('Interface {n} staat klaar; bewaar eerst je werk', { n: updReady }), null, [t('Toepassen'), false]);
  else updShow(null, null, null);
}
/** Klaar of mislukt: terug naar "beschikbaar" (of niets). */
function updReset(){ clearTimeout(updDog); updKind = ''; updPhase = ''; updAvailShow(); updControleTekst(null); }
/** Komt er anderhalve minuut niets meer (bijv. geen antwoord van de installer), dan niet blijven hangen. */
function updWatch(){ clearTimeout(updDog); updDog = setTimeout(() => { if (updKind && updPhase !== 'confirm') updReset(); }, updDogMs); }
function updInterfaceKlaar(handmatig){ try { kernApp.updInterface(handmatig); } catch (e) { console.error(e); } }
function updVersie(){ try { return kernApp.versie() || '?'; } catch (e) { return '?'; } }
function checkUpdates(){ updControleTekst(t('Bezig met controleren…')); Android.checkUpdates(); }
function installUpdate(){
  if (updReady && !updAvail && updKind !== 'apk') { updInterfaceKlaar(true); return; }
  if (updKind === 'apk' && UPD_BUSY.includes(updPhase)) { toast(t('De update wordt al gedownload')); return; }
  updKind = 'apk'; updPhase = 'start'; updWatch();
  updShow(updKlaar ? t('Installeren…') : t('Nieuwe versie ophalen…'), -1, [t('Bezig…'), true]);
  updSay(updKlaar ? t('De update wordt geïnstalleerd') : t('De update wordt gedownload'));
  Android.installUpdate();
}
window.onUpdateStatus = function(r){
  if (r.state === 'play') { updReset(); return; } // Play-versie: updates via Google Play
  if (r.state === 'web') {
    if (updKind !== 'apk') { updAvail = ''; updKlaar = ''; } // een interface-update: er is geen nieuwe app (meer)
    if (updReady !== r.versionName) updReloadingVersion = '';
    updReady = r.versionName;
    if (updKind === 'apk') return; // voortgang en installatie van de APK gaan voor
    updReset();
    updSay(t('De nieuwe interface staat klaar. Je onopgeslagen werk blijft staan.'));
    updInterfaceKlaar(false); return;
  }
  if (r.state === 'busy' && r.kind === 'web') {
    if (r.manual) toast(t('Er wordt al op updates gecontroleerd'));
    return;
  }
  if (r.state === 'progress') {
    // Een interface-update tijdens het downloaden van de app: de app gaat voor
    if (updKind === 'apk' && r.kind === 'web' && UPD_BUSY.includes(updPhase)) return;
    const [text, pct] = updStep(r), first = updKind !== r.kind || updPhase !== r.phase;
    updKind = r.kind; updPhase = r.phase; updWatch();
    updShow(text, pct, r.kind === 'apk' ? [t('Bezig…'), true] : null);
    if (first) updSay(text.replace(/\s(\d+%|\d+,\d MB).*$/, ''));
    if (r.kind === 'web') updControleTekst(text);
    return;
  }
  // Uitkomst van een controle op de achtergrond terwijl de app gedownload wordt: de voortgang laten staan
  if (r.kind === 'web' && updKind === 'apk') {
    if (r.state === 'apk') { updAvail = r.versionName; if (r.klaar) updKlaar = r.versionName; }
    updControleTekst(null);
    if (r.state === 'uptodate' && r.manual) toast(t('Je hebt de nieuwste versie ({n}) ✓', { n: updVersie() }));
    else if (r.state === 'error' && r.manual) toast(r.error);
    return;
  }
  if (r.state === 'confirm') {
    // Android toont nu zijn eigen venster; afgebroken = opnieuw kunnen
    clearTimeout(updDog); updKind = 'apk'; updPhase = 'confirm';
    updShow(t('Bevestig de installatie in het venster van Android'), null, [t('Installeren'), false]);
    updSay(t('Bevestig de installatie in het venster van Android'));
    return;
  }
  if (r.state === 'busy') {
    updKind = 'apk'; updPhase = 'download'; updWatch();
    updShow(t('De update wordt al gedownload…'), -1, [t('Bezig…'), true]);
    toast(t('De update wordt al gedownload'));
    return;
  }
  // Installatie afgebroken of geannuleerd, maar de download is bewaard: alleen nog installeren
  if (r.state === 'error' && r.kind === 'apk' && r.klaar) {
    updAvail = r.klaar; updKlaar = r.klaar; updReset();
    // Een andere fout (bijv. geen goede updatelijst) met de download nog bewaard: die fout laten zien
    toast(r.bewaard && r.error ? r.error : t('Niet geïnstalleerd. De download blijft bewaard: tik op Installeren om het opnieuw te proberen.'));
    return;
  }
  const wasKind = updKind;
  if (r.state === 'apk') { updAvail = r.versionName; if (r.klaar) updKlaar = r.versionName; else if (updKlaar !== r.versionName) updKlaar = ''; }
  if (r.state === 'uptodate') { updAvail = ''; updKlaar = ''; } // geen nieuwe app (meer); een bewaarde download is weg
  if (r.state === 'error' && r.kind === 'apk') updKlaar = ''; // mislukt zonder bewaarde download: Installeren downloadt weer
  updReset();
  if (r.state === 'uptodate' && r.manual && r.overgeslagen) toast(t('De nieuwste versie startte niet op deze telefoon. De app wacht op een nieuwere.'));
  else if (r.state === 'uptodate' && r.manual) toast(t('Je hebt de nieuwste versie ({n}) ✓', { n: updVersie() }));
  else if (r.state === 'needs-permission') toast(t('Sta "Installeren van onbekende apps" toe en tik daarna nog eens op Installeren'));
  else if (r.state === 'error' && (r.manual || wasKind || r.kind === 'apk' || String(r.error).indexOf('nstall') >= 0 || String(r.error).indexOf('pdate') >= 0)) toast(r.error);
};

/* ---------- Wat is er nieuw: de versies sinds de vorige keer ----------
 * kernNieuw(lijst, gezien, max) → [{versie, datum, regels}], nieuwste eerst. Zuiver. De lijst mag nieuwste of oudste
 * eerst staan en kent twee vormen: {version, changes: […]} (Tools) en {v, notes, date} (Spelletjes). gezien = de versie
 * die de gebruiker al zag (leeg = niets tonen: een nieuwe installatie). Het venster tekent de app zelf. */
function kernVersieVergelijk(a, b){
  const x = String(a).split('.').map(n => parseInt(n, 10) || 0), y = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}
function kernNieuw(lijst, gezien, max){
  if (!gezien || !Array.isArray(lijst)) return [];
  const items = lijst.map(e => e && typeof e === 'object' ? {
    versie: String(e.version != null ? e.version : e.v != null ? e.v : ''),
    datum: String(e.date || ''),
    regels: Array.isArray(e.changes) ? e.changes.map(String) : e.notes != null ? [String(e.notes)] : [],
  } : null).filter(e => e && e.versie && e.regels.length && kernVersieVergelijk(e.versie, gezien) > 0);
  items.sort((a, b) => kernVersieVergelijk(b.versie, a.versie));
  return items.slice(0, max == null ? 5 : max);
}
