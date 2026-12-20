/* ---------- Thema: Systeem, Licht, Donker, Automatisch op tijd of van zonsondergang tot zonsopkomst ----------
 * Hoe het werkt: de opmaak gebruikt overal @media (prefers-color-scheme: dark). thCss (body-begin.html) zet die regels
 * vast op donker of licht, of laat ze de telefoon volgen. Zo doet alle opmaak mee, ook #dyn-theme (kleuren uit je
 * achtergrond) en wat later nog bijkomt, zonder een tweede set kleuren. uiDark() geeft de stand; bij een wissel komt er
 * een gebeurtenis 'themechange' en gaan de systeembalken mee. De zon wordt op de telefoon berekend (NOAA), zonder internet.
 * Java krijgt de keuze (Android.themeSet) voor de achtergrond bij het opstarten en de Telefoon-skin. */
const TH_MODES = [['system', 'Systeem (volgt je telefoon)'], ['light', 'Licht'], ['dark', 'Donker'], ['time', 'Automatisch op tijd'], ['sun', 'Automatisch zonsondergang–zonsopkomst']];
const TH_OFF = [['-60', 'Een uur eerder donker'], ['-30', 'Half uur eerder donker'], ['-15', 'Kwartier eerder donker'], ['0', 'Bij zonsondergang'], ['15', 'Kwartier later donker'], ['30', 'Half uur later donker'], ['60', 'Een uur later donker']];
/* Plaatsen voor als de app je locatie niet weet (of je die niet wilt gebruiken) */
/* De steden komen uit Regio en taal (RG_CITIES); Thuis en Werk ook (als die daar ingesteld zijn), anders telt het als Mijn locatie */
const TH_PLACES = [['auto', 'Mijn locatie (anders de standaardplaats)'], ['home', 'Thuis (Regio en taal)'], ['work', 'Werk (Regio en taal)']].concat(typeof RG_CITIES !== 'undefined' ? RG_CITIES : [['rotterdam', 'Rotterdam', 51.92, 4.48]]);
const TH_DEF = { mode: 'system', amoled: false, dark: '20:00', light: '07:00', off: 0, place: 'auto' };

/* ---------- puur rekenwerk (getest in tests/ui/thema-reken.test.js) ---------- */
function thMin(tt){ const m = /^(\d{1,2}):(\d{2})$/.exec(String(tt == null ? '' : tt)); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : -1; }
/* Zonsopkomst en -ondergang (NOAA, "General Solar Position Calculations") voor een kalenderdag op lat/lon.
 * Geeft { rise, set } in ms (UTC-tijdstip), of { polar: 'night' } (zon komt niet op) / { polar: 'day' } (gaat niet onder). */
function thSun(y, m, d, lat, lon){
  const rad = Math.PI / 180, leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const doy = Math.round((Date.UTC(y, m, d) - Date.UTC(y, 0, 1)) / 864e5) + 1, la = lat * rad;
  // Minuut (UTC, vanaf middernacht) van opkomst (s = 1) of ondergang (s = -1), met de zonnestand op uur h (UTC); null = pool
  const at = (h, s) => {
    const g = 2 * Math.PI / (leap ? 366 : 365) * (doy - 1 + (h - 12) / 24);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const x = Math.cos(90.833 * rad) / (Math.cos(la) * Math.cos(decl)) - Math.tan(la) * Math.tan(decl);
    if (!(x <= 1)) return 'night';
    if (x < -1) return 'day';
    return 720 - 4 * (lon + s * Math.acos(x) / rad) - eq;
  };
  const noon = 12 - lon / 15, r0 = at(noon, 1);
  if (typeof r0 === 'string') return { polar: r0 }; // poolnacht of middernachtzon
  const s0 = at(noon, -1), r1 = at(r0 / 60, 1), s1 = at(s0 / 60, -1); // tweede ronde: zonnestand op het moment zelf
  const base = Date.UTC(y, m, d);
  return { rise: base + (typeof r1 === 'number' ? r1 : r0) * 6e4, set: base + (typeof s1 === 'number' ? s1 : s0) * 6e4 };
}
/* Dagen en tijden in de app-zone (rgDayKey, rgDayAdd, rgFromLocal uit kern/web/script/regio.js). Zonder kern/web/script/regio.js (de rekentest
 * thema-reken.test.js draait dit deel los): de tijdzone van de telefoon. */
const thP2 = n => String(n).padStart(2, '0');
function thKey(t){ if (typeof rgDayKey === 'function') return rgDayKey(t); const d = new Date(t); return d.getFullYear() + '-' + thP2(d.getMonth() + 1) + '-' + thP2(d.getDate()); }
function thAdd(k, n){ if (typeof rgDayAdd === 'function') return rgDayAdd(k, n); const d = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10) + n)); return d.getUTCFullYear() + '-' + thP2(d.getUTCMonth() + 1) + '-' + thP2(d.getUTCDate()); }
function thAt(k, hm){ if (typeof rgFromLocal === 'function') return rgFromLocal(k, hm); return new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10), +hm.slice(0, 2), +hm.slice(3, 5)).getTime(); }
/* Begin (00:00) van dag k na die van t, in de app-zone (Regio en taal) */
function thDay(t, k){ return new Date(thAt(thAdd(thKey(t), k), '00:00')); }
/* Wissels [tijdstip, donker] van dag `from` tot en met `to` (0 = vandaag), op volgorde; de tijden gelden in de app-zone */
function thTrans(c, now, loc, from, to){
  const out = [], k0 = thKey(now);
  for (let k = from; k <= to; k++) {
    const key = thAdd(k0, k), y = +key.slice(0, 4), m = +key.slice(5, 7) - 1, dd = +key.slice(8, 10), d = new Date(thAt(key, '00:00'));
    if (c.mode === 'time') {
      const df = thMin(c.dark), lf = thMin(c.light);
      if (df < 0 || lf < 0 || df === lf) continue;
      out.push([thAt(key, c.light), false], [thAt(key, c.dark), true]);
    } else if (c.mode === 'sun' && loc) {
      const s = thSun(y, m, dd, loc.lat, loc.lon), off = (+c.off || 0) * 6e4;
      if (s.polar) { out.push([d.getTime(), s.polar === 'night']); continue; }
      const li = s.rise - off, da = s.set + off;
      if (li >= da) { out.push([d.getTime(), true]); continue; } // zo'n korte dag dat het met de verschuiving donker blijft
      out.push([li, false], [da, true]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}
/* De stand op tijdstip now: { dark, next } (next = volgende wissel in ms, 0 als die er niet binnen twee dagen is) */
function thDecide(c, now, sysDark, loc){
  if (c.mode === 'light' || c.mode === 'dark') return { dark: c.mode === 'dark', next: 0 };
  if (c.mode !== 'time' && c.mode !== 'sun') return { dark: !!sysDark, next: 0 };
  const tr = thTrans(c, now, loc, -1, 2);
  let dark = false, next = 0;
  for (const x of tr) if (x[0] <= now) dark = x[1];
  for (const x of tr) if (x[0] > now && x[1] !== dark) { next = x[0]; break; }
  return { dark, next };
}
/* De keuze, gecontroleerd (wat er ook in de opslag staat) */
function thClean(o){
  const c = Object.assign({}, TH_DEF, o && typeof o === 'object' ? o : {});
  if (!TH_MODES.some(x => x[0] === c.mode)) c.mode = 'system';
  if (thMin(c.dark) < 0) c.dark = TH_DEF.dark;
  if (thMin(c.light) < 0) c.light = TH_DEF.light;
  c.off = TH_OFF.some(x => +x[0] === +c.off) ? +c.off : 0;
  if (!TH_PLACES.some(x => x[0] === c.place)) c.place = 'auto';
  c.amoled = !!c.amoled;
  return { mode: c.mode, amoled: c.amoled, dark: c.dark.padStart(5, '0'), light: c.light.padStart(5, '0'), off: c.off, place: c.place };
}

/* Tijdelijk andersom (knop maan/zon in Nieuws, Podcasts, Radio, de speler): geldt tot `until`, zolang de themakeuze dezelfde
 * is en (bij Systeem) de telefoon niet zelf wisselde. Daarna weer automatisch. Zuiver. */
function thTmpGeldig(tmp, mode, now, sysDark){
  if (!tmp || typeof tmp !== 'object' || typeof tmp.dark !== 'boolean' || !(+tmp.until > now) || tmp.mode !== mode) return false;
  if (mode === 'light' || mode === 'dark') return false;
  return mode !== 'system' || tmp.sys === !!sysDark;
}
/* Tot wanneer "tijdelijk andersom" geldt: tot de volgende automatische wissel. Is die er niet (Systeem, poolnacht), dan
 * donker tot de volgende ochtend (07:00) en licht tot de volgende avond (20:00); bij Systeem eerder als de telefoon zelf
 * wisselt. Zuiver. */
function thTmpTot(mode, next, now, dark){
  if ((mode === 'time' || mode === 'sun') && next > now) return next;
  const hm = dark ? TH_DEF.light : TH_DEF.dark, k = thKey(now);
  let at = thAt(k, hm);
  if (at <= now) at = thAt(thAdd(k, 1), hm);
  return at;
}

/* ---------- in de app ---------- */
function thCfg(){ return thClean(store.get('theme', null)); }
function thTmp(){ return store.get('themeTmp', null); }
let thState = null, thLocC = null;
/* Plek voor de zon: gekozen plaats, of de laatst bekende plek (grof, als de app locatie mag gebruiken), anders Rotterdam */
function thLoc(c){
  const p = TH_PLACES.find(x => x[0] === c.place && x.length > 2);
  if (p) return { lat: p[2], lon: p[3], name: p[1], own: false };
  const sp = (c.place === 'home' || c.place === 'work') && typeof rgPlace === 'function' ? rgPlace(c.place) : null;
  if (sp) return { lat: sp.lat, lon: sp.lon, name: sp.name, own: false, where: sp.name === 'Thuis' || sp.name === rgSpotName('home') ? t('thuis') : sp.name === 'Werk' || sp.name === rgSpotName('work') ? t('op je werk') : t('bij {naam}', { naam: sp.name }) };
  if (!thLocC || Date.now() - thLocC.t > 30 * 6e4) {
    let v = ''; try { if (typeof Android !== 'undefined' && typeof Android.themeLocation === 'function') v = String(Android.themeLocation() || ''); } catch (e) { }
    const m = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(v);
    thLocC = { t: Date.now(), p: m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? { lat: +m[1], lon: +m[2] } : null };
  }
  if (thLocC.p) return { lat: thLocC.p.lat, lon: thLocC.p.lon, name: 'je locatie', own: true };
  // Locatie niet bekend: de standaardplaats van Regio en taal (als die vast is), anders Rotterdam zoals altijd
  const d = typeof rgPlace === 'function' ? rgPlace() : null;
  return d ? { lat: d.lat, lon: d.lon, name: d.name, own: false, fallback: true } : { lat: 51.92, lon: 4.48, name: 'Rotterdam', own: false, fallback: true };
}
function thSys(){ try { return matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return false; } }
/* Donker of licht, zoals de app nu getoond wordt (gebruik dit in plaats van matchMedia('(prefers-color-scheme: dark)')) */
function uiDark(){ return (thState || thApply(true)).dark; }
/* Opnieuw uitrekenen en toepassen. quiet = zonder overgang (bij het starten). */
function thApply(quiet){
  const c = thCfg(), now = Date.now(), loc = c.mode === 'sun' ? thLoc(c) : null;
  let r = thDecide(c, now, thSys(), loc);
  // Tijdelijk andersom: tot de volgende wissel. Is het automatisch al zo geworden (of verlopen), dan weer weg.
  const tmp = thTmp();
  if (tmp) { if (thTmpGeldig(tmp, c.mode, now, thSys()) && tmp.dark !== r.dark) r = { dark: tmp.dark, next: tmp.until, tmp: true }; else store.set('themeTmp', null); }
  const forced = c.mode === 'system' && !r.tmp ? null : r.dark, amoled = c.amoled && r.dark;
  const prev = thState;
  thState = { dark: r.dark, next: r.next, forced, amoled, mode: c.mode, loc, tmp: !!r.tmp };
  const changed = !prev || prev.dark !== r.dark || prev.forced !== forced || prev.amoled !== amoled;
  if (changed) {
    if (prev && !quiet && prev.dark !== r.dark) thAnim();
    thCss(forced); thAmoled(amoled);
    document.documentElement.dataset.thema = r.dark ? 'donker' : 'licht';
  }
  // Voor body-begin.html bij de volgende start (niet in backups: zie WS_SKIP): de stand en tot wanneer die geldt
  const auto = c.mode === 'time' || c.mode === 'sun' || r.tmp, pre = JSON.stringify(Object.assign({ dark: forced, until: auto ? (r.next || thDay(now, 1).getTime()) : 0 }, r.tmp && c.mode === 'system' ? { sys: thSys() } : {}));
  try { if (thApply.pre === undefined) thApply.pre = localStorage.getItem('rt.themeNow'); if (pre !== thApply.pre) { localStorage.setItem('rt.themeNow', pre); thApply.pre = pre; } } catch (e) { }
  thNative(c, now, loc, r.dark);
  // Precies op de volgende wissel (naast de minuuttik), hooguit 6 uur vooruit
  clearTimeout(thApply.t);
  if (r.next) thApply.t = setTimeout(() => thApply(), Math.max(1000, Math.min(r.next - now + 1000, 6 * 36e5)));
  if (changed && prev) {
    kernApp.balken();
    try { window.dispatchEvent(new CustomEvent('themechange', { detail: { dark: r.dark } })); } catch (e) { }
  }
  if (changed) thQuickIcon();
  if (kernApp.scherm() === 'setlook') thRender(c);
  return thState;
}
/* Na een nieuwe stylesheet (zoals #dyn-theme) de themaregels opnieuw vastzetten */
function thCssNow(){ if (thState) thCss(thState.forced); }
function thAnim(){
  const h = document.documentElement; h.classList.add('th-anim');
  clearTimeout(thAnim.t); thAnim.t = setTimeout(() => h.classList.remove('th-anim'), 600);
}
/* Zwart (AMOLED): bij donker de achtergrondrollen zwart (:root:root wint van stijl.css en #dyn-theme) */
function thAmoled(on){
  let st = document.getElementById('th-amoled');
  // --hi (zoekvelden, vensters, schakelaars) lichter dan --card, en die lichter dan de zwarte --bg
  const css = on ? ':root:root{--bg:#000000;--card:#101315;--hi:#1E2529;--line:#2C3439;--chip:#232B30}' : '';
  if (!st && !on) return;
  if (!st) { st = document.createElement('style'); st.id = 'th-amoled'; document.head.appendChild(st); }
  if (st.textContent !== css) st.textContent = css;
}
/* Java: de keuze plus (bij de zon) een rooster van wissels voor ruim vier weken */
function thNative(c, now, loc, dark){
  if (typeof Android === 'undefined' || typeof Android.themeSet !== 'function') return;
  // Ook bij elke wissel opnieuw: dan zet Java meteen de achtergrond (en de afdeklaag van het app-slot) in de nieuwe kleur
  const tmp = thState && thState.tmp ? thTmp() : null;
  const key = JSON.stringify([c, loc && [loc.lat, loc.lon], rgDayKey(now), rgZone(), !!dark, tmp]);
  if (key === thNative.key) return;
  thNative.key = key;
  const o = { mode: c.mode, amoled: c.amoled };
  if (tmp) o.tmp = [tmp.dark ? 1 : 0, +tmp.until, tmp.sys ? 1 : 0]; // tijdelijk andersom: ook de achtergrond bij het opstarten
  if (c.mode === 'time') o.win = [thMin(c.dark), thMin(c.light)];
  if (c.mode === 'sun' && loc) {
    const tr = thTrans(c, now, loc, -1, 31), mod = ms => rgMinOfDay(ms);
    o.sched = tr.map(x => [Math.round(x[0]), x[1] ? 1 : 0]);
    o.end = thDay(now, 32).getTime();
    // Daarna (app lang niet open geweest): het venster van de laatste dag ([0, 1440] = de hele dag donker)
    const d31 = thDay(now, 31).getTime(), last = tr.filter(x => x[0] >= d31);
    const ld = last.find(x => x[1] && x[0] !== d31), ll = last.find(x => !x[1] && x[0] !== d31);
    o.win = ld && ll ? [mod(ld[0]), mod(ll[0])] : last.length && last[0][1] ? [0, 1440] : [0, 0];
  }
  try { Android.themeSet(JSON.stringify(o)); } catch (e) { }
}

/* ---------- scherm Weergave ---------- */
function thHm(ms){ return fmtTime(ms); }
/* "tot 07:00", "tot morgen 07:00", "tot over 2 dagen 07:00" */
function thTot(ms){
  const k = Math.round((thDay(ms, 0) - thDay(Date.now(), 0)) / 864e5), tijd = thHm(ms);
  return k <= 0 ? t('tot {tijd}', { tijd }) : k === 1 ? t('tot morgen {tijd}', { tijd }) : t('tot over {n} dagen {tijd}', { n: k, tijd });
}
function thWhen(ms){
  const k = Math.round((thDay(ms, 0) - thDay(Date.now(), 0)) / 864e5), tijd = thHm(ms);
  return k === 0 ? t('om {tijd}', { tijd }) : k === 1 ? t('morgen om {tijd}', { tijd }) : t('over {n} dagen om {tijd}', { n: k, tijd });
}
function thModeName(v){ const x = TH_MODES.find(m => m[0] === v); return x ? x[1] : v; }
/* "Nu: licht · wordt donker om 19:42" */
function thStatus(){
  const s = thState || thApply(true), now = s.dark ? t('donker') : t('licht');
  if (s.tmp) return t('Nu: {nu} {tot}, daarna weer automatisch', { nu: now, tot: thTot(s.next) });
  if (s.mode === 'system') return t('Nu: {nu}, zoals je telefoon', { nu: now });
  if (s.mode === 'light' || s.mode === 'dark') return t('Nu: {nu} (altijd)', { nu: now });
  if (s.next) return t(s.dark ? 'Nu: {nu} · wordt licht {wanneer}' : 'Nu: {nu} · wordt donker {wanneer}', { nu: now, wanneer: thWhen(s.next) });
  return s.mode === 'sun' ? t('Nu: {nu} (de zon gaat hier nu niet op of onder)', { nu: now }) : t('Nu: {nu}', { nu: now });
}
function thSunNote(c){
  const loc = thLoc(c), d = rgParts(Date.now()), s = thSun(d.y, d.m - 1, d.d, loc.lat, loc.lon);
  const where = loc.where ? loc.where : loc.own ? t('op je laatst bekende locatie') : (c.place === 'auto' || c.place === 'home' || c.place === 'work' ? t('in {plaats} (je locatie is niet bekend)', { plaats: t(loc.name) }) : t('in {plaats}', { plaats: t(loc.name) }));
  const sun = s.polar ? t(s.polar === 'night' ? 'Vandaag komt de zon niet op {waar}' : 'Vandaag gaat de zon niet onder {waar}', { waar: where }) : t('Vandaag zon op {op}, onder {onder} {waar}', { op: thHm(s.rise), onder: thHm(s.set), waar: where });
  return t('{zon}. Berekend op de telefoon, zonder internet.', { zon: sun });
}
function thRender(cfg){
  const sel = $('#st-theme'); if (!sel) return;
  const c = cfg || thCfg();
  if (!sel.options.length) sel.innerHTML = TH_MODES.map(m => '<option value="' + m[0] + '">' + esc(m[1]) + '</option>').join('');
  const off = $('#st-th-off'); if (!off.options.length) off.innerHTML = TH_OFF.map(m => '<option value="' + m[0] + '">' + esc(m[1]) + '</option>').join('');
  const pl = $('#st-th-loc'); if (!pl.options.length) pl.innerHTML = TH_PLACES.map(m => '<option value="' + m[0] + '">' + esc(m[1]) + '</option>').join('');
  sel.value = c.mode; off.value = String(c.off); pl.value = c.place;
  if (document.activeElement !== $('#st-th-dark')) $('#st-th-dark').value = c.dark;
  if (document.activeElement !== $('#st-th-light')) $('#st-th-light').value = c.light;
  $('#st-th-time').hidden = c.mode !== 'time';
  $('#st-th-sun').hidden = c.mode !== 'sun';
  if (c.mode === 'sun') $('#st-th-sunnote').textContent = thSunNote(c);
  const a = $('#st-amoled'); a.classList.toggle('on', c.amoled); a.setAttribute('aria-checked', c.amoled ? 'true' : 'false');
  const st = $('#st-th-now'), tt = thStatus(); if (st.textContent !== tt) st.textContent = tt;
}
function thSave(patch){
  // Een andere keuze (modus, tijden, plaats): de tijdelijke stand hoort bij de oude, dus weg
  if (Object.keys(patch || {}).some(k => k !== 'amoled')) store.set('themeTmp', null);
  store.set('theme', thClean(Object.assign(thCfg(), patch))); thApply(); if (kernApp.scherm() !== 'setlook') thRender();
}
function thSetMode(v){ thSave({ mode: v }); toast(t('Thema: {thema}', { thema: t(thModeName(thCfg().mode)).replace(/ \(.*\)$/, '').toLowerCase() })); }
function thSetVal(k, v){
  if ((k === 'dark' || k === 'light') && thMin(v) < 0) { thRender(); return; }
  thSave({ [k]: k === 'off' ? +v : k === 'amoled' ? !!v : v });
}
/* Snel wisselen (knop in de kop van Instellingen): donker ⇄ licht, met Ongedaan maken */
function thQuick(){
  const prev = thCfg().mode, to = uiDark() ? 'light' : 'dark';
  thSave({ mode: to });
  undoToast(t('Thema: {thema}', { thema: t(to === 'dark' ? 'donker' : 'licht') }), () => thSave({ mode: prev }));
}
function thQuickIcon(){
  if (!thState) return;
  const b = document.getElementById('st-th-quick');
  if (b) { const i = b.querySelector('.ui-icon'); if (i) i.dataset.icon = thState.dark ? 'sun' : 'moon'; b.setAttribute('aria-label', thState.dark ? 'Licht thema' : 'Donker thema'); }
  thKnoppen();
}

/* ---------- Knop maan/zon in de kop (Nieuws, Podcasts, Radio, de speler): <button class="icon-btn hthema"> ----------
 * Vult zichzelf (pictogram en naam); tikken opent thMenu: nu donker of licht (bij een automatisch thema tijdelijk, tot de
 * volgende wissel), weer automatisch, en de instellingen voor weergave. */
function thKnoppen(root){
  if (!thState) return;
  (root || document).querySelectorAll('button.hthema').forEach(b => {
    b.dataset.icon = thState.dark ? 'sun' : 'moon';
    b.setAttribute('aria-label', t('Licht en donker'));
    b.setAttribute('aria-haspopup', 'dialog');
    if (!b.onclick) b.onclick = () => thMenu();
  });
}
/* Nu donker (of licht) zetten: vast thema = wisselen (met Ongedaan maken); automatisch = tijdelijk tot de volgende wissel. */
function thNu(dark){
  const c = thCfg(), now = Date.now();
  if (c.mode === 'light' || c.mode === 'dark') {
    const prev = c.mode;
    thSave({ mode: dark ? 'dark' : 'light' });
    undoToast(t('Thema: {thema}', { thema: t(dark ? 'donker' : 'licht') }), () => thSave({ mode: prev }));
  } else {
    const auto = thDecide(c, now, thSys(), c.mode === 'sun' ? thLoc(c) : null);
    store.set('themeTmp', auto.dark === dark ? null : { dark, mode: c.mode, until: thTmpTot(c.mode, auto.next, now, dark), sys: thSys() });
    thApply();
  }
  if (kernApp.scherm() === 'setlook') thRender();
}
function thMenu(){
  const s = thState || thApply(true), c = thCfg(), vast = c.mode === 'light' || c.mode === 'dark', acts = [], om = !s.dark;
  if (vast) acts.push([om ? t('Altijd donker') : t('Altijd licht'), () => thNu(om), om ? 'moon' : 'sun']);
  else if (s.tmp) acts.push([t('Weer automatisch'), () => { store.set('themeTmp', null); thApply(); }, 'refresh']);
  else {
    const auto = thDecide(c, Date.now(), thSys(), c.mode === 'sun' ? thLoc(c) : null), tot = thTot(thTmpTot(c.mode, auto.next, Date.now(), om));
    acts.push([om ? t('Nu donker ({tot})', { tot }) : t('Nu licht ({tot})', { tot }), () => thNu(om), om ? 'moon' : 'sun']);
  }
  acts.push([t('Instellingen voor weergave'), () => kernApp.ga('setlook'), 'settings']);
  openSheet(t('Licht en donker'), thStatus(), acts);
}
document.addEventListener('DOMContentLoaded', () => thKnoppen());

thApply(true);
try { const mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', () => thApply()); else if (mq.addListener) mq.addListener(() => thApply()); } catch (e) { }
setInterval(() => thApply(), 60000); // automatisch: elke minuut (alleen als de app zichtbaar is; bij terugkomen via applyTheme)
try { new MutationObserver(() => { if (thState && thState.forced != null) thCss(thState.forced); }).observe(document.head, { childList: true, subtree: true, characterData: true }); } catch (e) { }
