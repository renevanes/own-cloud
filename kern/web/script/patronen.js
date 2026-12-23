/* ---------- Interface-patronen (AGENTS.md, "Interface-patronen"; tests/ui/ui-patronen.test.js) ----------
 * Kleine hulpjes voor de gedeelde onderdelen. De werking van de vormgeving staat in werking.css (kleuren uit rollen.css); de look zet de app zelf.
 *  - Hoe werkt dit?   <details class="help"><summary data-icon="info">Hoe werkt dit?</summary><div class="help-body">…</div></details>
 *                     (in een kaart: class="help in"); vanuit JavaScript: uiHelp(t('…'), html).
 *  - Instellingen     <button class="icon-btn hset" data-to="carset" aria-label="Instellingen van …"></button> in de kop.
 *  - Lege lijst       uiEmpty('mic', t('Nog geen opnames.'), t('Start opname'), 'recorderStart()').
 *  - Eenmalig instellen  uiSetup('#rc-setup', klaar): een <div class="card setup"> gaat weg, een <details class="card setup"> klapt in. */

/** "Hoe werkt dit?" als HTML (voor schermen die hun inhoud zelf opbouwen). body is al veilige HTML.
 *  key (data-k): naam waarmee uiHtml() een uitgeklapt blok na opnieuw tekenen weer openzet. */
function uiHelp(summary, body, inCard, key){
  return '<details class="help' + (inCard ? ' in' : '') + '"' + (key ? ' data-k="' + esc(key) + '"' : '') + '><summary data-icon="info" aria-expanded="false">' + esc(summary || t('Hoe werkt dit?')) + '</summary><div class="help-body">' + body + '</div></details>';
}
/** Lege lijst: pictogram, één regel en hooguit één actie (act = JavaScript voor onclick, met jsq() voor waarden). */
function uiEmpty(icon, text, label, act){
  return '<div class="empty">' + uiIcon(icon) + '<p>' + esc(text) + '</p>' + (label && act ? '<button class="big tonal" onclick="' + esc(act) + '">' + esc(label) + '</button>' : '') + '</div>';
}
/** Kaart voor eenmalig instellen bijwerken. Een <details> klapt alleen vanzelf in of uit als de stand verandert
 *  (wie hem zelf openklapt, houdt hem open tijdens het pollen). */
function uiSetup(el, done){
  if (typeof el === 'string') el = document.querySelector(el);
  if (!el) return;
  done = !!done;
  el.classList.toggle('done', done);
  if (el.tagName === 'DETAILS') { if (el._uiDone !== done) { el._uiDone = done; el.open = !done; uiHelpSync(el); } }
  else el.hidden = done;
}
/** innerHTML alleen als er iets veranderd is, en uitgeklapte blokken met een data-k (uiHelp(…, key)) blijven open,
 *  ook als er intussen een blok bij kwam of weg ging (bijv. tijdens het pollen). */
function uiHtml(el, html){
  if (!el || el._h === html) return;
  const open = new Set([...el.querySelectorAll('details[data-k]')].filter(d => d.open).map(d => d.dataset.k));
  el.innerHTML = html; el._h = html;
  el.querySelectorAll('details').forEach(d => { if (d.dataset.k && open.has(d.dataset.k)) d.open = true; uiHelpSync(d); });
}
/* Uitklappers: de schermlezer hoort "ingeklapt"/"uitgeklapt" (aria-expanded op de summary). */
function uiHelpSync(d){ const s = d && d.querySelector(':scope > summary'); if (s) s.setAttribute('aria-expanded', d.open ? 'true' : 'false'); }
document.addEventListener('toggle', e => { const d = e.target; if (d && d.tagName === 'DETAILS' && d.matches('.help, .setup')) uiHelpSync(d); }, true);
/** Ingeklapte blokken (<details>, bijv. Geavanceerd) rond el openklappen, zodat zoeken en de assistent het kunnen aanwijzen. */
function uiOpenTo(el){
  // (staat el in de summary van een details, dan niet die details zelf: dat doet de tik op de summary)
  let d0 = el && el.closest('details'); const sm = el && el.closest('summary'); if (d0 && sm && sm.parentElement === d0) d0 = d0.parentElement && d0.parentElement.closest('details');
  for (let d = d0; d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) { d.open = true; uiHelpSync(d); }
  // In een verborgen tabblad: eerst dat tabblad kiezen (zijn knop wijst er met aria-controls naar)
  const p = el && el.closest('[role=tabpanel]'), tb = p && p.hidden && p.id && document.querySelector('[role=tab][aria-controls="' + p.id + '"]');
  if (tb) tb.click();
  // In een ingeklapt blok (data-inklap, zoals een groep bij Startscherm aanpassen): de knop die het openklapt
  const k = el && el.closest('[data-inklap][hidden]'), kb = k && k.id && document.querySelector('[aria-controls="' + k.id + '"][aria-expanded="false"]');
  if (kb) kb.click();
}
/** Knoppen in de kop: schuifjes (instellingen van de tool) krijgen hun pictogram en openen hun scherm. */
function uiPatterns(root){
  (root || document).querySelectorAll('button.hset[data-to]').forEach(b => {
    if (!b.firstElementChild) b.innerHTML = '<span class="ui-icon" data-icon="settings" aria-hidden="true"></span>';
    if (!b.onclick) b.onclick = () => kernApp.toon(b.dataset.to);
  });
  (root || document).querySelectorAll('details.help, details.setup').forEach(uiHelpSync);
}

/* Tabbladen uit de kaarten van een lang scherm (wens van Rene, 09-12-2026: geen lange lijsten). Op <main data-kaarttabs> (of een ander blok):
   een kind met data-tab="Naam" begint een tabblad, wat erna komt hoort erbij tot het volgende data-tab; wat ervóór staat
   blijft boven de tabbladen, een kind met data-tabvast staat onder alle tabbladen. Een tabblad waarvan alles verborgen is
   (hidden), verdwijnt; de id's van de kaarten blijven, dus de code die ze vult merkt niets. De tabbladen komen er pas bij
   het eerste openen van het scherm (grens van prestaties.test.js). Van buiten het scherm begint het op het eerste
   tabblad (uiKaartTabsBegin in show), terug uit een dieper scherm houdt het tabblad. */
function uiKaartTabs(main){ // main = het blok met data-kaarttabs (één per scherm)
  if (main.dataset.ktKlaar) return; main.dataset.ktKlaar = '1';
  const scr = main.closest('section.screen'), naam = (scr ? scr.id : 'kt') + '-kt';
  const kids = [...main.children]; let at = kids.findIndex(k => k.dataset.tab); if (at < 0) return;
  const tabs = [];
  kids.slice(at).forEach(k => {
    if (k.dataset.tabvast !== undefined) return;
    if (k.dataset.tab) tabs.push({ naam: k.dataset.tab, els: [] });
    tabs[tabs.length - 1].els.push(k);
  });
  const wrap = document.createElement('div'); wrap.className = 'pctabs-wrap';
  const lijst = document.createElement('div');
  lijst.className = 'pctabs pc4'; // flex: een verborgen tabblad laat geen gat
  lijst.id = naam + '-tabs'; lijst.setAttribute('role', 'tablist'); lijst.dataset.uitab = ''; // taal-vast: id, geen tekst
  const h1 = scr && scr.querySelector('h1'); if (h1) { if (!h1.id) h1.id = naam + '-h1'; lijst.setAttribute('aria-labelledby', h1.id); }
  wrap.appendChild(lijst); main.insertBefore(wrap, kids[at]);
  lijst.ktVrij = true; lijst.addEventListener('click', () => { lijst.ktVrij = false; }); lijst.addEventListener('keydown', () => { lijst.ktVrij = false; });
  let voor = wrap;
  tabs.forEach((tb, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'tab');
    b.id = naam + '-tab-' + i; b.dataset.tab = String(i); b.setAttribute('aria-controls', naam + '-p-' + i);
    b.setAttribute('aria-selected', i ? 'false' : 'true'); b.tabIndex = i ? -1 : 0; b.textContent = tb.naam;
    lijst.appendChild(b);
    const p = document.createElement('div'); p.id = naam + '-p-' + i; p.setAttribute('role', 'tabpanel');
    p.setAttribute('aria-labelledby', b.id); p.hidden = i > 0; p.className = 'kt-paneel';
    voor.after(p); voor = p; tb.els.forEach(e => p.appendChild(e));
    // Alles in het tabblad verborgen (een kaart die deze telefoon niet kan) = geen tabblad
    // (een kop die het tabblad begint telt niet mee; de Play-versie verbergt met .play-weg)
    const telt = tb.els.filter((e, j) => !(j === 0 && /^H[1-6]$/.test(e.tagName) && tb.els.length > 1));
    const kijk = () => {
      const weg = telt.every(e => e.hidden || e.classList.contains('play-weg'));
      if (b.hidden !== weg) {
        b.hidden = weg; if (weg && b.getAttribute('aria-selected') === 'true') uiTab(lijst, '');
        else if (!weg && lijst.ktVrij) uiTab(lijst, '0'); // net binnen en nog niets gekozen: het eerste tabblad dat er is
      }
      if (lijst.children.length === tabs.length) wrap.hidden = lijst.querySelectorAll('[role=tab]:not([hidden])').length < 2; // één tabblad: geen balk
    };
    telt.forEach(e => new MutationObserver(kijk).observe(e, { attributes: true, attributeFilter: ['hidden', 'class'] }));
    tb.kijk = kijk;
  });
  tabs.forEach(tb => tb.kijk()); // pas als alle knoppen er zijn
  lijst.ktVrij = true; uiTab(lijst, '0');
}
/** Van buiten het scherm (niet terug uit een scherm eronder): het eerste tabblad. */
function uiKaartTabsBegin(name, van){
  const scr = document.getElementById('s-' + name); if (!scr) return;
  scr.querySelectorAll('[data-kaarttabs]').forEach(uiKaartTabs);
  const lijst = document.getElementById('s-' + name + '-kt-tabs'); if (!lijst || van === name) return; // taal-vast: id, geen tekst
  if (van && kernApp.ouder(van) === name) return;
  lijst.ktVrij = true; uiTab(lijst, '0');
}
uiPatterns();

/* Voortgang van een bestand toevoegen (boek, document, factuur, afschriften, foto's): de balk onderin.
   Java (Voortgang.java) stuurt onVoortgang({soort, stap: lezen|verwerken|opslaan|herkennen, gedaan, totaal, bestand, bestanden})
   en aan het eind {soort, klaar}. Pas na 400 ms zichtbaar, zodat een klein bestand niet flitst. Alleen stappen en
   aantallen, nooit namen. */
/* Kop van de balk per soort voortgang: de app vult UI_VG_WAT met { soort: () => t('…') } */
const UI_VG_WAT = {};
function uiVgWat(soort){
  if (soort === 'bezig') return uiVg.bezig;
  const f = Object.prototype.hasOwnProperty.call(UI_VG_WAT, soort) ? UI_VG_WAT[soort] : null; return (typeof f === 'function' && f()) || t('Bestand toevoegen');
}
const uiVg = { soort: '', toon: 0, wacht: 0, kop: '', bezig: '' };
function uiVgStand(r){
  if (r.stap === 'bezig') return r.totaal > 0 ? fmtNum(Math.min(100, Math.floor(100 * r.gedaan / r.totaal))) + '%' : '';
  if (r.stap === 'lezen' && r.totaal > 0) return t('Lezen… {p}%', { p: fmtNum(Math.min(100, Math.floor(100 * r.gedaan / r.totaal))) });
  if (r.stap === 'lezen' && r.gedaan > 0) return t('Lezen… {grootte}', { grootte: fmtSize(r.gedaan) });
  if (r.stap === 'lezen') return t('Lezen…');
  if (r.stap === 'opslaan' && r.totaal > 0) return t('Opslaan… {n} van {m}', { n: fmtNum(Math.min(r.gedaan, r.totaal)), m: fmtNum(r.totaal) });
  if (r.stap === 'omzetten') return t('Foto\'s uit het document halen…');
  if (r.stap === 'herkennen') { const s = Math.ceil((r.totaal - r.gedaan) / 1000); return r.totaal > 0 && s > 0 ? t('Gegevens herkennen… nog hooguit {n} s', { n: fmtNum(s) }) : t('Gegevens herkennen…'); }
  return r.stap === 'opslaan' ? t('Opslaan…') : t('Verwerken…');
}
function uiVgVerberg(){ clearTimeout(uiVg.toon); clearTimeout(uiVg.wacht); uiVg.toon = uiVg.wacht = 0; uiVg.soort = ''; $('#vg').hidden = true; }
// Een scherm of venster dat de voortgang van een soort zelf toont: uiVgEigen[soort](r) geeft true, dan geen balk onderin.
const uiVgEigen = {};
function uiVoortgang(r){
  if (!r || !r.soort) return;
  if (uiVgEigen[r.soort] && uiVgEigen[r.soort](r) === true) { if (r.soort === uiVg.soort) uiVgVerberg(); return; }
  if (r.klaar) { if (r.soort === uiVg.soort) uiVgVerberg(); return; }
  // Een andere soort (twee toevoegingen tegelijk) neemt de balk over; de wachttijd begint niet opnieuw.
  if (r.soort !== uiVg.soort) {
    uiVg.soort = r.soort;
    if ($('#vg').hidden && !uiVg.toon) uiVg.toon = setTimeout(() => {
      uiVg.toon = 0; if (!uiVg.soort) return;
      $('#vg').hidden = false;
      // De kop opnieuw zetten nu hij zichtbaar is, zodat een schermlezer hem één keer voorleest.
      const w = $('#vg-wat'); w.textContent = ''; requestAnimationFrame(() => { w.textContent = uiVg.kop || ''; });
    }, 400);
  }
  // Komt het eind nooit (de app herstart de interface), dan na 5 minuten stilte weg (uiBezig: 15 minuten, dat meldt niets tussendoor).
  clearTimeout(uiVg.wacht); uiVg.wacht = setTimeout(uiVgVerberg, r.soort === 'bezig' ? 900000 : 300000);
  const wat = uiVgWat(r.soort);
  const kop = r.bestanden > 1 && r.bestand > 0 ? t('{wat}: bestand {n} van {m}', { wat, n: fmtNum(r.bestand), m: fmtNum(r.bestanden) }) : wat;
  uiVg.kop = kop; if ($('#vg-wat').textContent !== kop) $('#vg-wat').textContent = kop;
  $('#vg-stand').textContent = uiVgStand(r);
  const p = $('#vg-prog'), num = r.totaal > 0 && r.stap !== 'verwerken';
  p.classList.toggle('busy', !num);
  if (num) { const pct = Math.min(100, Math.floor(100 * r.gedaan / r.totaal)); p.querySelector('i').style.width = pct + '%'; p.setAttribute('aria-valuenow', pct); }
  else { p.querySelector('i').style.width = ''; p.removeAttribute('aria-valuenow'); }
}
window.onVoortgang = uiVoortgang;

/* Wachten zonder eigen plek op het scherm (wat vroeger alleen een melding gaf, zoals terugzetten of exporteren): de balk
   onderin zegt waarom, tot het klaar is. tot: de naam (of een lijst namen) van de terugroepfunctie die het einde meldt (bijv. 'onRestoreDone'),
   dan gaat de balk vanzelf weg; anders (of ook) de teruggegeven functie aanroepen. Een volgende uiBezig neemt het over. */
const uiBezigTot = {};
function uiBezig(tekst, tot){
  const nr = ++uiVg.bezigNr;
  const klaar = () => { if (nr === uiVg.bezigNr && uiVg.soort === 'bezig') uiVgVerberg(); };
  uiVg.bezig = tekst; uiVoortgang({ soort: 'bezig', stap: 'bezig', gedaan: 0, totaal: 0, bestand: 1, bestanden: 1 });
  for (const naam of [].concat(tot || [])) {
    const f = window[naam];
    if (typeof f === 'function' && !f.uiBezig) {
      const w = function(...a){ const k = uiBezigTot[naam] || []; uiBezigTot[naam] = []; k.forEach(x => x()); return f.apply(this, a); };
      w.uiBezig = true; window[naam] = w;
    }
    (uiBezigTot[naam] = uiBezigTot[naam] || []).push(klaar);
  }
  return klaar;
}
uiVg.bezigNr = 0;
/* Voor een brugfunctie die de interface laat wachten tot hij klaar is (exporteren): de balk meteen tonen, eerst laten
   tekenen en dan pas beginnen. Geeft wat fn teruggaf (als belofte). */
function uiBezigNu(tekst, fn){
  const klaar = uiBezig(tekst), w = $('#vg-wat');
  clearTimeout(uiVg.toon); uiVg.toon = 0; $('#vg').hidden = false; w.textContent = '';
  // Zoals in uiVoortgang: de kop pas na het tonen zetten, zodat een schermlezer hem voorleest voordat de app even vastzit.
  return new Promise((ok, nee) => requestAnimationFrame(() => { w.textContent = uiVg.kop || ''; setTimeout(() => { try { ok(fn()); } catch (e) { nee(e); } finally { klaar(); } }, 30); }));
}
/* Een statusregel die al zegt waarop je wacht ("Zoeken…", "PDF maken…"): met een balk eronder die heen en weer loopt. Wordt
   de tekst daarna iets anders (het antwoord, een fout), dan gaat de balk vanzelf weg; uiWachtTekst(el, '') ook. Bijwerken
   met een nieuwe stand: opnieuw uiWachtTekst. Een plaatshouder die bij het antwoord helemaal vervangen wordt
   ('<p class="note wacht">Zoeken…</p>' in een lijst) kan ook gewoon de klasse wacht krijgen. */
let uiWachtObs = null;
function uiWachtTekst(el, tekst){
  if (!el) return;
  el.textContent = tekst || '';
  if (!tekst) { uiWachtUit(el, true); return; }
  el.dataset.wacht = el.textContent; el.classList.add('wacht'); el.removeAttribute('data-wachtauto'); el.removeAttribute('data-wachtuit');
  if (!uiWachtObs) {
    uiWachtObs = new MutationObserver(() => {
      for (const e of document.querySelectorAll('.wacht[data-wacht]')) if (e.textContent !== e.dataset.wacht && e.textContent !== t(e.dataset.wacht)) { uiWachtUit(e); if (uiWachtAutoObs) uiWachtAutoKijk(e); }
      if (!document.querySelector('.wacht[data-wacht]')) { uiWachtObs.disconnect(); uiWachtObs = null; }
    });
    uiWachtObs.observe(document.body, { subtree: true, childList: true, characterData: true });
  }
}
function uiWachtUit(el, hand){
  el.classList.remove('wacht'); delete el.dataset.wacht; el.removeAttribute('data-wachtauto');
  // Met de hand weggehaald (uiWachtTekst(el, ''), een menu dat dichtgaat): de automatische animatie komt niet terug zolang de tekst zo blijft.
  if (hand && UI_WACHT_WOORD.test((el.textContent || '').trim())) el.setAttribute('data-wachtuit', el.textContent);
}
/* Vanzelf (wens van Rene, 17-12-2026: "overal waar je moet wachten een laadanimatie"): een regel die alleen zegt dat de app
   bezig is ("Laden…", "Bezig met nakijken…", "Zoeken…", ook in het Engels) krijgt vanzelf de lopende balk, en een
   uitgeschakelde knop met zo'n tekst een draaiend rondje. Wordt de tekst iets anders, dan gaat het weer weg. Alleen
   korte teksten die met "…" eindigen en met een van deze woorden beginnen; een knop alleen als hij uit staat en met een
   woord dat echt bezig betekent (UI_WACHT_KNOP: "Opslaan…" of "Exporteren…" op een knop opent nog iets). Gegevens
   (translate="no") nooit. uiWachtTekst blijft de manier voor een regel die dit niet zegt. */
const UI_WACHT_WOORD = /^(bezig|laden|zoeken|ophalen|bijwerken|openen|verbinden|lezen|inlezen|controleren|nakijken|herkennen|opzoeken|scannen|exporteren|importeren|bewaren|opslaan|maken|downloaden|versturen|verwerken|starten|ontsleutelen|versleutelen|uitpakken|uitschrijven|terugzetten|wachten|even geduld|een moment|locatie bepalen|busy|loading|searching|fetching|updating|opening|connecting|reading|checking|recogni[sz]ing|looking up|scanning|exporting|importing|saving|making|creating|downloading|sending|processing|starting|decrypting|encrypting|unpacking|transcribing|restoring|waiting|please wait|one moment|just a moment|determining location|finding location)\b[^…]{0,70}…$/i;
const UI_WACHT_KNOP = /^(bezig|laden|zoeken|ophalen|bijwerken|verbinden|inlezen|nakijken|herkennen|opzoeken|scannen|downloaden|versturen|verwerken|ontsleutelen|versleutelen|uitpakken|terugzetten|wachten|even geduld|een moment|locatie bepalen|busy|loading|searching|fetching|updating|connecting|checking|recogni[sz]ing|looking up|scanning|downloading|sending|processing|decrypting|encrypting|unpacking|restoring|waiting|please wait|one moment|just a moment|determining location|finding location)\b[^…]{0,70}…$/i;
const UI_WACHT_KLIK = 'button,a,summary,label,[role="button"],[role="menuitem"],[role="tab"],[role="option"],[role="switch"],[role="link"],[onclick],[data-to]';
function uiWachtAutoKijk(el){
  if (!el || el.nodeType !== 1 || (el.classList.contains('wacht') && !el.hasAttribute('data-wachtauto'))) return;
  if (el.closest('#vg,.ui-wacht,input,select,textarea,option,[contenteditable="true"],[translate="no"]')) return uiWachtAutoZet(el, false);
  const knop = el.closest(UI_WACHT_KLIK);
  if (knop && knop !== el) { if (knop.matches('button')) uiWachtAutoKijk(knop); return; } // een stukje tekst in een knop: de knop zelf
  const tekst = (el.textContent || '').trim();
  if (el.hasAttribute('data-wachtuit')) { if (el.getAttribute('data-wachtuit') === el.textContent) return; el.removeAttribute('data-wachtuit'); }
  let ja;
  if (knop) ja = el.matches('button') && !!(el.disabled || el.getAttribute('aria-disabled') === 'true') && UI_WACHT_KNOP.test(tekst);
  // Alleen een element dat zelf de hele tekst is (geen lijst of kaart met daarin toevallig een wachtregel).
  else ja = !el.childElementCount && UI_WACHT_WOORD.test(tekst);
  uiWachtAutoZet(el, ja);
}
function uiWachtAutoZet(el, ja){
  if (ja && !el.classList.contains('wacht')) { el.classList.add('wacht'); el.setAttribute('data-wachtauto', ''); }
  else if (!ja && el.hasAttribute('data-wachtauto')) { el.classList.remove('wacht'); el.removeAttribute('data-wachtauto'); }
}
function uiWachtAutoIn(root){
  if (!root) return;
  if (root.nodeType === 3) { uiWachtAutoKijk(root.parentElement); return; }
  if (root.nodeType !== 1) return;
  uiWachtAutoKijk(root);
  // Snel: alleen tekst die op "…" eindigt bekijken.
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => /…\s*$/.test(n.nodeValue) ? 1 : 3 });
  for (let n = w.nextNode(); n; n = w.nextNode()) uiWachtAutoKijk(n.parentElement);
}
let uiWachtAutoObs = null;
function uiWachtAuto(){
  if (uiWachtAutoObs || !document.body) return;
  uiWachtAutoObs = new MutationObserver(lijst => {
    let toegevoegd = false;
    for (const m of lijst) {
      if (m.type === 'characterData') { uiWachtAutoKijk(m.target.parentElement); continue; }
      if (m.type === 'attributes') { uiWachtAutoKijk(m.target); continue; }
      uiWachtAutoKijk(m.target);
      for (const n of m.addedNodes) { uiWachtAutoIn(n); toegevoegd = true; }
    }
    // Wat al gemarkeerd was (een knop waarin een stukje tekst veranderde): één keer per ronde nalopen.
    if (toegevoegd) for (const e of document.querySelectorAll('[data-wachtauto]')) uiWachtAutoKijk(e);
  });
  uiWachtAutoObs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled'] });
  // Wat er bij het laden al stond (een plaatshouder "Laden…" in de HTML): na het starten, zodat het starten niet wacht.
  setTimeout(() => uiWachtAutoIn(document.body), 300);
}
/* Wachten op iets wat je zelf startte (inlezen, herkennen, zoeken, ophalen) op de plek waar je het startte: één regel waarom,
   met een balk die heen en weer loopt, of met deel (0–1) hoe ver het is. el: een lege <div class="ui-wacht" hidden>;
   uiWacht(el, false) haalt hem weg. Duurt het ergens anders (Java, een bestand), gebruik dan ook Voortgang. */
function uiWacht(el, tekst, deel){
  if (!el) return;
  if (!tekst) { el.hidden = true; el.replaceChildren(); return; }
  let regel = el.querySelector('.ui-wacht-t'), balk = el.querySelector('.upd-prog');
  if (!regel) {
    regel = document.createElement('span'); regel.className = 'ui-wacht-t';
    balk = document.createElement('div'); balk.className = 'upd-prog'; balk.setAttribute('role', 'progressbar');
    balk.setAttribute('aria-valuemin', '0'); balk.setAttribute('aria-valuemax', '100'); balk.append(document.createElement('i'));
    el.setAttribute('role', 'status'); el.replaceChildren(regel, balk);
  }
  if (regel.textContent !== tekst) { regel.textContent = tekst; balk.setAttribute('aria-label', tekst); }
  const num = typeof deel === 'number' && isFinite(deel);
  balk.classList.toggle('busy', !num);
  if (num) { const pct = Math.max(0, Math.min(100, Math.floor(100 * deel))); balk.firstChild.style.width = pct + '%'; balk.setAttribute('aria-valuenow', pct); }
  else { balk.firstChild.style.width = ''; balk.removeAttribute('aria-valuenow'); }
  el.hidden = false;
}

/* Pas bij het eerste openen: een scherm dat je zelden opent zet zijn inhoud in <template class="ui-later"> (houdt het
   aantal elementen bij het starten laag, zie prestaties.test.js). show() en het zoekregister zetten hem dan in het scherm.
   Alleen voor schermen waarvan geen code de elementen leest vóór het scherm open is. */
function uiLater(root){
  if (!root) return;
  root.querySelectorAll('template.ui-later').forEach(tp => { tp.replaceWith(tp.content.cloneNode(true)); if (typeof uiPatterns === 'function') uiPatterns(root); });
}
/* Vult code een scherm met ui-later vóór show() (een formulier: eerst de velden, dan openen)? Dan eerst dit aanroepen. */
function uiLaterScherm(naam){ uiLater(document.getElementById('s-' + naam)); }


/* Tabbladen: <div class="pctabs" role="tablist" data-uitab> met <button role="tab" data-tab="x" aria-controls="paneel">.
   uiTab(lijst, tab, doorRene) zet het tabblad en toont alleen zijn paneel; tikken en de pijltjestoetsen gaan vanzelf.
   Een verborgen tabblad telt niet mee. Na het wisselen: het event 'uitab' op de lijst (detail = het tabblad; het borrelt op). */
function uiTab(lijst, tab, doorRene){
  if (typeof lijst === 'string') lijst = $(lijst);
  if (!lijst) return '';
  const tabs = [...lijst.querySelectorAll('[role=tab]')];
  const b = tabs.find(x => x.dataset.tab === tab && !x.hidden) || tabs.find(x => !x.hidden);
  if (!b) return '';
  const anders = b.getAttribute('aria-selected') !== 'true';
  tabs.forEach(x => {
    const aan = x === b; x.setAttribute('aria-selected', aan ? 'true' : 'false'); x.tabIndex = aan ? 0 : -1;
    const p = document.getElementById(x.getAttribute('aria-controls')); if (p) p.hidden = !aan;
  });
  const a = document.activeElement;
  if (a && a.closest && a.closest('[role=tabpanel][hidden]')) b.focus({ preventScroll: true });
  if (anders && doorRene && scrollY > 0) scrollTo(0, 0);
  lijst.dispatchEvent(new CustomEvent('uitab', { detail: b.dataset.tab, bubbles: true }));
  return b.dataset.tab;
}
function uiTabNu(lijst){
  if (typeof lijst === 'string') lijst = $(lijst);
  const b = lijst && lijst.querySelector('[role=tab][aria-selected=true]');
  return b ? b.dataset.tab : '';
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('.pctabs[data-uitab] [role=tab]');
  if (b) uiTab(b.closest('.pctabs'), b.dataset.tab, true);
});
document.addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const lijst = e.target.closest && e.target.closest('.pctabs[data-uitab]'); if (!lijst) return;
  const tabs = [...lijst.querySelectorAll('[role=tab]')].filter(b => !b.hidden), at = tabs.indexOf(document.activeElement); if (at < 0) return;
  e.preventDefault();
  const i = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  uiTab(lijst, tabs[i].dataset.tab, true); tabs[i].focus({ preventScroll: true });
});

/* Pagina's in plaats van lange lijsten (wens van Rene, 18-12-2026: "geen lange pagina's", ook 100 rijen met Meer tonen
   is nog scrollen). Een lijst met gegevens die kan groeien toont één pagina van uiPagGrootte() rijen (Instellingen →
   Weergave → Rijen per pagina, store lijstPagina, standaard 15) met eronder de balk ‹ 1 2 … 9 › en "16–30 van 340".
     const d = uiPagDeel('sleutel', lijst, tekenOpnieuw);   // d.rijen = deze pagina, d.html = de balk ('' bij één pagina)
     uiPagNul('sleutel');                                    // terug naar pagina 1 (ander filter, andere zoekvraag, andere map)
   De pagina staat alleen in het geheugen. Een tik op de balk zet de pagina, tekent opnieuw (tekenOpnieuw) en zet de
   focus op de nieuwe pagina en het begin van de lijst in beeld. Test: tests/ui/lange-lijsten.test.js, tests/ui/geen-lange-schermen.test.js. */
const UI_PAG_KEUZE = [10, 15, 20, 25];
const uiPag = {}, uiPagTeken = {};
// Van buiten een scherm openen zet de lijsten van dat scherm weer op pagina 1 (UI_PAG_SCHERM: scherm → sleutels); terug uit
// een scherm in UI_PAG_HOUD (scherm → schermen) houdt de pagina. De app vult beide (Tools: 02-patronen-tools.js).
const UI_PAG_SCHERM = {}, UI_PAG_HOUD = {};
function uiPagGrootte(){ const n = +store.get('lijstPagina', 15); return UI_PAG_KEUZE.includes(n) ? n : 15; }
function uiPagNul(k){ uiPag[k] = 0; }
function uiPagDeel(k, lijst, teken){
  const g = uiPagGrootte(), n = Math.max(1, Math.ceil(lijst.length / g)), p = Math.min(Math.max(0, uiPag[k] || 0), n - 1);
  uiPag[k] = p; if (teken) uiPagTeken[k] = teken;
  return { rijen: lijst.slice(p * g, p * g + g), van: p * g, pag: p, n, html: uiPagBalk(k, p, n, lijst.length, g) };
}
function uiPagBalk(k, p, n, tot, g){
  if (n <= 1) return '';
  const nrs = [];
  for (let i = 0; i < n; i++) if (i === 0 || i === n - 1 || Math.abs(i - p) <= 1) nrs.push(i); else if (nrs[nrs.length - 1] !== -1) nrs.push(-1);
  const b = (i, inhoud, label, extra) => '<button type="button" class="gs-pg ui-pg' + (extra || '') + '" data-k="' + esc(k) + '" data-p="' + i + '"' +
    (label ? ' aria-label="' + esc(label) + '"' : '') + (i === p && !extra ? ' aria-current="page"' : '') + '>' + inhoud + '</button>';
  return '<nav class="gs-pager ui-pager" data-k="' + esc(k) + '" aria-label="' + esc(t('Pagina\'s')) + '">' +
    (p > 0 ? b(p - 1, '‹', t('Vorige pagina'), ' gs-pv') : '<span class="gs-pg gs-pv" aria-hidden="true"></span>') +
    nrs.map(i => i < 0 ? '<span class="gs-pg gs-puit" aria-hidden="true">…</span>' : b(i, String(i + 1), t('Pagina {n} van {m}', { n: i + 1, m: n }))).join('') +
    (p < n - 1 ? b(p + 1, '›', t('Volgende pagina'), ' gs-pv') : '<span class="gs-pg gs-pv" aria-hidden="true"></span>') +
    '<small class="ui-pag-tel">' + esc(t('{van}–{tot} van {n}', { van: fmtNum(p * g + 1), tot: fmtNum(Math.min(tot, p * g + g)), n: fmtNum(tot) })) + '</small></nav>';
}
/* Hetzelfde voor een lijst die per pagina uit Java komt: alleen het totaal is bekend (tot). Geeft de pagina (pag), de
   eerste rij (van), de grootte (g) en de balk. */
function uiPagTot(k, tot, teken){
  const g = uiPagGrootte(), n = Math.max(1, Math.ceil((tot || 0) / g)), p = Math.min(Math.max(0, uiPag[k] || 0), n - 1);
  uiPag[k] = p; if (teken) uiPagTeken[k] = teken;
  return { pag: p, van: p * g, g, n, html: uiPagBalk(k, p, n, tot || 0, g) };
}
/* Een balk in een vaste plek zetten (een lijst die met de DOM gebouwd wordt) */
function uiPagZet(el, html){ if (typeof el === 'string') el = $(el); if (!el) return; el.setAttribute('data-pag', ''); el.innerHTML = html; el.hidden = !html; }
function uiPagNaar(k, p){
  uiPag[k] = p; const f = uiPagTeken[k]; if (!f) return;
  f();
  const nav = document.querySelector('.ui-pager[data-k="' + CSS.escape(k) + '"]');
  if (!nav) return;
  const nu = nav.querySelector('[aria-current=page]'); if (nu) nu.focus({ preventScroll: true });
  // Het begin van de lijst in beeld, als dat boven het scherm uit staat: de lijst waar de balk in staat, of bij een eigen
  // plek voor de balk (uiPagZet) het element ervoor
  const h = nav.parentElement;
  let lijst = h && h.hasAttribute('data-pag') ? h.previousElementSibling : h;
  while (lijst && lijst !== h && lijst.hidden) lijst = lijst.previousElementSibling; // een verborgen element ervoor telt niet
  if (lijst && lijst.getBoundingClientRect().top < 0) lijst.scrollIntoView({ block: 'start' });
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('button.ui-pg[data-k]');
  if (b) uiPagNaar(b.dataset.k, +b.dataset.p);
});
