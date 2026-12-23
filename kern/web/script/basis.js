/* ---------- De kern: het gedeelde basisframework (kern/LEESMIJ.md) ----------
 * Basis van de interface die elke app gebruikt: $, esc, jsq, store (met backup via de brug), dialogen, het menu (openSheet),
 * en de aansluiting op de app zelf. De kern weet niets van een tool; wat de app moet doen gaat via kernApp (de app vult het
 * in) en via haakjes: kernHaak(naam, fn) om iets te horen, kernMeld(naam, …) om het te melden. */
const KERN_VERSIE = "__KERN_VERSIE__";
/* Wat de app voor de kern doet (navigatie en de systeembalken). De app vervangt deze functies bij het laden. */
const kernApp = {
  scherm: () => '',          // het scherm dat nu open is
  toon: naam => { },         // een scherm openen
  ga: naam => { },           // een scherm openen en terug komt weer hier (jumpTo)
  terug: () => { },          // een stap terug
  ouder: naam => '',         // het scherm één stap terug vanaf naam (BACK)
  balken: () => { },         // de systeembalken opnieuw kleuren
  // Bijwerken (bijwerken.js): de app tekent de updatebalk en beslist wanneer een nieuwe interface geladen wordt
  versie: () => '',          // de versie die nu draait (voor "je hebt de nieuwste versie")
  updBalk: (tekst, procent, knop) => { }, // tekst null = balk weg; procent -1 = bezig, null = geen balk; knop [label, uit] of null
  updControle: tekst => { }, // tekst van de knop Controleren op updates (null = de gewone tekst)
  updInterface: handmatig => { }, // een nieuwe interface staat klaar: herladen als het veilig kan
};
const _kernHaken = {};
/* Haakjes: de kern (of een app) meldt iets, wie zich aanmeldde hoort het. Een fout in één haakje stopt de rest niet. */
function kernHaak(naam, fn){ (_kernHaken[naam] = _kernHaken[naam] || []).push(fn); }
function kernMeld(naam, ...a){ (_kernHaken[naam] || []).forEach(fn => { try { fn(...a); } catch (e) { console.error(e); } }); }
const $ = s => document.querySelector(s);
/* HTML-escapen (ook ' voor attributen tussen enkele aanhalingstekens). */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* Waarde als JS-tekst binnen een onclick="…": eerst JS-veilig (JSON), dan HTML-veilig. Nooit esc() alleen gebruiken in een handler. */
const jsq = s => esc(JSON.stringify(String(s == null ? '' : s)));
const store = {
  get(k, d){ try { const v = localStorage.getItem('rt.'+k); return v == null ? d : JSON.parse(v); } catch(e){ return d; } },
  set(k, v){ try { localStorage.setItem('rt.'+k, JSON.stringify(v)); } catch(e){} webStoreSync(); }
};
/* Instellingen van de interface (startschermindeling, keuzes) ook in de app bewaren, zodat ze mee kunnen in Alles back-uppen. */
/* Sleutels die bij dit moment of deze installatie horen en niet mee gaan in backups (themeNow: laatst berekende themastand;
   seenVersion: welke versie Wat is er nieuw al liet zien; …Asked: al gevraagd). Een app voegt eigen sleutels toe met kernWsSkip. */
const WS_SKIP_NAMEN = new Set(['seenVersion', 'themeNow', 'themeTmp']);
const WS_SKIP = { test: k => WS_SKIP_NAMEN.has(k) || /Asked$/.test(k) };
function kernWsSkip(...namen){ namen.forEach(n => WS_SKIP_NAMEN.add(n)); }
let webStoreTmr = null;
function webStoreSync(){
  clearTimeout(webStoreTmr);
  webStoreTmr = setTimeout(() => {
    if (typeof Android === 'undefined' || typeof Android.webStoreSave !== 'function') return;
    const o = {};
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('rt.') && !WS_SKIP.test(k.slice(3))) o[k] = localStorage.getItem(k); } } catch(e){ return; }
    Android.webStoreSave(JSON.stringify(o));
  }, 1500);
}
/* Na terugzetten van een backup: ontbrekende interface-instellingen overnemen. */
function webStoreRestore(){
  if (typeof Android === 'undefined' || typeof Android.webStorePending !== 'function') return;
  let o; try { o = JSON.parse(Android.webStorePending() || 'null'); } catch(e){ return; }
  if (!o) return;
  // Na "Alles terugzetten" (herinstallatie): vervangen in plaats van aanvullen (behalve wat bij deze installatie hoort)
  const replace = o.__replace === '1';
  try {
    if (replace) for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('rt.') && !WS_SKIP.test(k.slice(3)) && !(k in o)) localStorage.removeItem(k); }
    Object.keys(o).forEach(k => { if (k.startsWith('rt.') && typeof o[k] === 'string' && (replace ? !WS_SKIP.test(k.slice(3)) : localStorage.getItem(k) == null)) localStorage.setItem(k, o[k]); });
  } catch(e){}
}
// webStoreRestore() roept de app aan zodra ze haar eigen kernWsSkip-sleutels gaf (anders wist terugzetten die)
setTimeout(webStoreSync, 3000); // eerste keer na een update meteen bewaren

/* Kort onthouden van dure brugvragen (tellen van alle sms'en, mappen controleren) tijdens het pollen. */
const _cache = {};
function cached(key, ms, fn){ const c = _cache[key]; if (c && Date.now() - c.t < ms) return c.v; const v = fn(); _cache[key] = { t: Date.now(), v }; return v; }
function uncache(key){ delete _cache[key]; }
/* Melding met "Ongedaan maken" (5 s) in plaats van een vraag vooraf. */
function undoToast(text, undo, knop){
  const u = $('#undo'); $('#undo-t').textContent = text; u.classList.add('on');
  $('#undo-b').textContent = knop || t('Ongedaan maken');
  clearTimeout(u._h); u._h = setTimeout(() => u.classList.remove('on'), 5000);
  $('#undo-b').onclick = () => { clearTimeout(u._h); u.classList.remove('on'); undo(); };
}
function toast(m){ const tt=$('#toast'); tt.textContent=m; tt.classList.add('on'); clearTimeout(tt._h); tt._h=setTimeout(()=>tt.classList.remove('on'),2600); }

/* Eigen dialogen in plaats van de systeem-popups van de WebView. */
let _modalCb = null;
function askConfirm(title, text, okLabel, onOk, onCancel){
  openModal(title, text, null, okLabel || 'OK', v => { if (v !== null) onOk(); else if (onCancel) onCancel(); });
}
function askInput(title, text, value, okLabel, onOk){
  openModal(title, text, value == null ? '' : value, okLabel || 'OK', v => { if (v !== null) onOk(v); });
}
/* Twee keuzes, bijv. Opslaan / Weggooien. Terug of buiten tikken = niets doen (blijven). */
function askChoice(title, text, okLabel, otherLabel, onOk, onOther){
  openModal(title, text, null, okLabel, v => { if (v === 'other') onOther(); else if (v !== null) onOk(); });
  const c = $('#modal-cancel'); c.textContent = otherLabel; c.onclick = () => closeModal('other');
}
function openModal(title, text, inputVal, okLabel, cb){
  _modalCb = cb;
  // Wat een eigen venster op dit gedeelde venster zette (zoals wachten), staat weer gewoon
  $('#modal-ok').style.display = ''; kernMeld('venster');
  const mc = $('#modal-cancel'); mc.textContent = 'Annuleren'; mc.onclick = () => closeModal(null);
  $('#modal-title').textContent = title || '';
  $('#modal-text').textContent = text || '';
  $('#modal-text').style.display = text ? 'block' : 'none';
  $('#modal-cancel').style.display = '';
  const inp = $('#modal-input'); inp.type = 'text'; inp.autocomplete = 'on'; inp.inputMode = ''; inp.removeAttribute('pattern');
  if (inputVal === null) { inp.style.display = 'none'; }
  else { inp.style.display = 'block'; inp.value = inputVal; }
  $('#modal-ok').textContent = okLabel;
  $('#modal').classList.add('on');
  dialogFocus.sync(inputVal === null ? $('#modal-cancel') : inp);
  if (inputVal !== null) setTimeout(() => { inp.focus(); inp.select(); }, 50);
}
function closeModal(result){
  $('#modal').classList.remove('on');
  const cb = _modalCb; _modalCb = null;
  $('#modal-input').value = ''; // geen wachtwoord in de pagina laten staan
  dialogFocus.sync();
  if (cb) cb(result);
}
$('#modal-cancel').onclick = () => closeModal(null);
$('#modal-ok').onclick = () => { const inp = $('#modal-input'); closeModal(inp.style.display === 'none' ? true : inp.value); };
$('#modal').onclick = e => { if (e.target === $('#modal')) closeModal(null); };

/* ---------- Menu onderin (openSheet) ---------- */
let sheetAt = 0;
/* onDismiss: als het menu dicht gaat zonder dat er iets gekozen is (terug, buiten tikken)
 * acts: [label, fn, icon]; een groep begint met { kop: 'Naam' } (een kop zonder keuzes eronder valt weg) */
let sheetDismiss = null;
function openSheet(title, sub, acts, onDismiss){
  const prev = sheetDismiss; sheetDismiss = null; if (prev) prev(); // een ander menu dat nog open stond
  sheetDismiss = onDismiss || null;
  sheetAt = Date.now(); // het loslaten na lang indrukken mag het menu niet meteen sluiten
  // Vanuit een venster (zoals de handtekening): het menu erboven
  $('#sheet').classList.toggle('boven', !!document.querySelector('.modal.on'));
  const titleEl = $('#sheet-title'); titleEl.removeAttribute('translate'); titleEl.textContent = title;
  const subEl = $('#sheet-sub'); subEl.removeAttribute('translate'); subEl.textContent = sub || '';
  const box = $('#sheet-acts'); box.innerHTML = '';
  let groep = box;
  // Een knop: [label, fn, icoon, {stand, aan}]; stand = korte stand rechts (data-stand, niet in de tekst van de knop),
  // aan = een schakelaar (aria-pressed). { tegels: [...] } = een rij tegels bovenaan (zoals de snelle instellingen van Android).
  const knop = (a, tegel, opnieuw) => {
    const [label, fn, icon, o] = a, opt = o || {};
    const b = document.createElement('button'); b.textContent = label; if (UI_ICONS.has(icon)) b.dataset.icon = icon;
    if (tegel) b.className = 'sheet-tegel';
    if (opt.stand) b.dataset.stand = opt.stand;
    if (typeof opt.aan === 'boolean') b.setAttribute('aria-pressed', String(opt.aan));
    // opnieuw: na een tegel het menu weer open, met de nieuwe stand (zolang er niets anders openging, hetzelfde scherm bleef
    // en de tegel niet false teruggaf: dan wacht hij op Android, zoals een vraag om toestemming of de schermvergrendeling)
    b.onclick = () => { sheetDismiss = null; closeSheet(); const was = kernApp.scherm(), r = fn();
      if (opnieuw && r !== false) setTimeout(() => { if (!document.querySelector('#sheet.on, .modal.on') && kernApp.scherm() === was) opnieuw(); }, 0); };
    return b;
  };
  acts.forEach((a, i) => {
    if (a && Array.isArray(a.tegels)) {
      const rij = a.tegels.filter(Array.isArray); if (!rij.length) return;
      const d = document.createElement('div'); d.className = 'sheet-tegels'; d.dataset.n = rij.length;
      rij.forEach(x => d.appendChild(knop(x, true, typeof a.opnieuw === 'function' ? a.opnieuw : null))); box.appendChild(d);
      return;
    }
    if (!Array.isArray(a)) {
      if (!Array.isArray(acts[i + 1])) return;
      groep = document.createElement('div'); groep.setAttribute('role', 'group');
      const h = document.createElement('h4'); h.className = 'sheet-kop'; h.id = 'sheet-kop-' + i; h.textContent = a.kop;
      groep.setAttribute('aria-labelledby', h.id); groep.appendChild(h); box.appendChild(groep);
      return;
    }
    groep.appendChild(knop(a, false));
  });
  $('#sheet').classList.add('on');
  dialogFocus.sync();
}
/** Een schakelaar voor het menu (als tegel of als keuze): [label, fn, icoon, {aan, stand}]. stand: false = geen stand eronder
    (bij een kenmerk als Favoriet zegt de gevulde tegel het al), anders Aan/Uit of een eigen tekst. */
function sheetSchakel(label, aan, fn, icon, stand){
  const o = { aan: !!aan }; if (stand !== false) o.stand = stand || (aan ? t('Aan') : t('Uit'));
  return [label, fn, icon, o];
}
function closeSheet(){ const s = document.getElementById('sheet'); if (s) s.classList.remove('on'); const sub = document.getElementById('sheet-sub'); if (sub && sub.dataset.wacht !== undefined) uiWachtUit(sub, true); if (typeof dialogFocus !== 'undefined') dialogFocus.sync(); const d = sheetDismiss; sheetDismiss = null; if (d) d(); }

