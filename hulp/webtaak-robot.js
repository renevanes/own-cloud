// taal: niet vertalen (kijkt naar woorden op de website van een ander)
/*
 * De handen van een webtaak: kijkt in de pagina van een website, beschrijft waar iemand op tikt en doet dat later na. Draait in de browser op je
 * server (src/webtaken/spelen.ts) en in de app op je telefoon (WebtaakRun.java), dus het is overal dezelfde code. Hier staat alleen wat er in de
 * pagina gebeurt; wanneer iets mag en wat er daarna komt, beslist wie hem aanroept.
 *
 * Een knop of veld wordt onthouden als een `doel`: wat erop staat, welk label erbij hoort en waar het in de pagina zit. Nooit als alleen een plek op het
 * scherm. Lijkt niets er genoeg op, of lijken er twee evenveel op, dan zegt de robot dat. Hij gokt niet.
 */
(function () {
  if (window.__wt) return;
  const KLIK = 'a, button, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], input[type="submit"], input[type="button"], input[type="image"], input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="switch"], [onclick]';
  const VELD = 'input:not([type="submit"]):not([type="button"]):not([type="image"]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="file"]):not([type="reset"]), textarea, [contenteditable=""], [contenteditable="true"]';
  /* Hier verandert, verstuurt of koopt iemand iets. Dat gebeurt nooit zonder een ja van dat moment. */
  const DOET = /\b(verstuur|versturen|verzend(en)?|indienen|dien in|bestel(len|ling)?|koop|kopen|betaal|betalen|afrekenen|bevestig(en)?|akkoord|accepteer|accepteren|opzeggen|zeg op|annule(er|ren)|verwijder(en)?|wis(sen)?|wijzig(en)?|aanpassen|pas aan|opslaan|bewaar|bewaren|plaats(en)?|aanvragen|vraag aan|inschrijven|schrijf in|uitschrijven|overmaken|overboeken|onderteken(en)?|tekenen|reserveer|reserveren|boek(en)?|activeer|activeren|doorgeven|geef door|submit|send|order|buy|pay|purchase|check ?out|confirm|agree|accept|cancel|delete|remove|save|change|update|apply|sign|transfer|book|reserve|subscribe|unsubscribe|post|publish|publiceer|publiceren)\b/i;
  /* Een gewone link opent alleen een andere pagina, behalve als er dit op staat. */
  const LINK_DOET = /\b(verwijder(en)?|uitschrijven|bevestig(en)?|betaal|betalen|annule(er|ren)|opzeggen|zeg op|delete|remove|unsubscribe|confirm|pay|cancel|buy)\b/i;
  const DOET_NIET = /\b(download(en)?|als pdf|as pdf|opslaan als|bewaren als|save as|exporteer|exporteren|export|afdrukken|print|bekijk(en)?|view|toon|zoek(en)?|search|filter(en)?)\b/i;
  const JA = /^(ja\b.{0,30}|ok|oke|oké|yes|doorgaan|verder|volgende|ga door|continue|next)$/i;
  const COOKIE_NEE = /^(nee,? dank je( wel)?|weigeren|alles weigeren|alleen (functionele|noodzakelijke|essentiële)( cookies)?|cookies weigeren|reject( all)?|decline|only necessary)$/i;
  const COOKIE_JA = /^(alle cookies accepteren|accepteren|alles accepteren|akkoord|ja,? (prima|akkoord)|accept( all)?( cookies)?)$/i;
  const MAAND = /\b(jan(uari|uary)?|feb(ruari|ruary)?|maart|mrt|march|mar|apr(il)?|mei|may|jun[ie]?|jul[iy]?|aug(ustus|ust)?|sep(t|tember)?|okt(ober)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/g;

  const kort = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n || 120);
  const plat = s => kort(s, 200).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  /** "Factuur december 2026" en "Factuur januari 2027" zijn dezelfde knop, een maand later. */
  const vorm = s => plat(s).replace(MAAND, '@').replace(/\d+/g, '#');
  const isWissel = s => vorm(s) !== plat(s);

  function zichtbaar(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect(), s = (el.ownerDocument.defaultView || window).getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  }
  // Een vinkje is vaak zelf onzichtbaar en heeft een mooi vakje als label.
  const teZien = el => zichtbaar(el) || (/^(checkbox|radio)$/.test(el.type || '') && [...(el.labels || [])].some(zichtbaar));
  function alle(sel, root, out) {
    out = out || []; root = root || document;
    try {
      root.querySelectorAll(sel).forEach(e => out.push(e));
      root.querySelectorAll('*').forEach(e => {
        if (e.shadowRoot) alle(sel, e.shadowRoot, out);
        if (e.tagName === 'IFRAME') { try { if (e.contentDocument) alle(sel, e.contentDocument, out); } catch (x) { } }
      });
    } catch (e) { }
    return out;
  }
  const omhoog = n => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
  const ouder = (el, sel) => { for (let n = el; n; n = omhoog(n)) if (n.matches && n.matches(sel)) return n; return null; };

  function tekstVan(el) {
    if (/^(submit|button|reset)$/.test(el.type || '') && el.tagName === 'INPUT') return kort(el.value);
    const slots = [...el.querySelectorAll('slot')].map(s => s.assignedNodes({ flatten: true }).map(n => n.textContent || '').join(' ')).join(' ');
    return kort(el.innerText || slots || el.getAttribute('aria-label') || el.getAttribute('title') || (el.querySelector('img[alt]') || { alt: '' }).alt || '');
  }
  function labelVan(el) {
    const doc = el.ownerDocument, bij = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(i => i && doc.getElementById(i)).filter(Boolean).map(e => e.innerText).join(' ');
    // Een veld ín zijn label: de keuzes zelf horen niet bij de naam.
    const lab = [...(el.labels || [])].map(l => { if (!l.querySelector('select, textarea, datalist')) return l.innerText; const k = l.cloneNode(true); k.querySelectorAll('select, textarea, datalist').forEach(x => x.remove()); return k.textContent; }).join(' ');
    return kort(bij || lab || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || naast(el));
  }
  /** De tekst die ernaast of erboven staat: de kop van de rij, of het stukje ervoor. */
  function naast(el) {
    const rij = ouder(el, 'tr, [role="row"], li, dl > div');
    if (rij && rij !== el) { const kop = rij.querySelector('th, td, dt, [role="rowheader"], [role="cell"]'); if (kop && !kop.contains(el)) return kort(kop.innerText, 80); }
    for (let n = el, i = 0; n && i < 3; n = omhoog(n), i++) for (let v = n.previousElementSibling; v; v = v.previousElementSibling) { const t = kort(v.innerText, 80); if (t) return t; }
    return '';
  }
  /** Een id of naam die een mens bedacht, niet een die elke keer anders is. */
  function naamVan(el) {
    for (const n of [el.getAttribute('name'), el.id, el.getAttribute('data-testid')]) if (n && n.length <= 60 && !/\d{3,}|[a-f0-9]{8,}|^:|[A-Za-z]\d[A-Za-z]\d/.test(n)) return n;
    return '';
  }
  /** Waar het in de pagina zit, zonder nummers: elke regel in een lijst heeft dan dezelfde plek. */
  function plekVan(el) { const uit = []; for (let n = el, i = 0; n && n.tagName && i < 6 && n.tagName !== 'BODY'; n = omhoog(n), i++) uit.push(n.tagName.toLowerCase() + (n.getAttribute('role') ? ':' + n.getAttribute('role') : '')); return uit.join('<'); }

  const isVeld = el => el.matches(VELD), isKeuze = el => el.tagName === 'SELECT', isVink = el => /^(checkbox|radio)$/.test(el.type || '') || /^(checkbox|radio|switch)$/.test(el.getAttribute('role') || '');
  const rolVan = el => isKeuze(el) ? 'keuze' : isVink(el) ? 'vink' : isVeld(el) ? 'veld' : el.tagName === 'A' || el.getAttribute('role') === 'link' ? 'link' : 'knop';
  const geheim = el => el.type === 'password' || /current-password|new-password|one-time-code|cc-/.test(el.autocomplete || '');
  const LIJST = { keuze: 'select', veld: VELD, vink: 'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="switch"]', knop: KLIK, link: KLIK };
  function groep(rol, plek) { return alle(rol === 'tekst' ? plek.split('<')[0].split(':')[0] : LIJST[rol]).filter(e => teZien(e) && plekVan(e) === plek); }

  function beschrijf(el, rol, nr) {
    rol = rol || rolVan(el);
    const plek = plekVan(el), d = { rol, plek, nr: nr === undefined ? groep(rol, plek).indexOf(el) : nr }, zet = (k, v) => { if (v) d[k] = v; };
    zet('naam', naamVan(el));
    if (rol === 'knop' || rol === 'link') zet('tekst', tekstVan(el));
    else if (rol === 'tekst') zet('label', naast(el));
    else { zet('label', labelVan(el)); zet('soort', el.type && el.type !== 'text' ? el.type : ''); }
    return d;
  }

  /** Zoekt het doel. { el } als het zeker is, anders { waarom: 'geen' | 'twijfel' }. */
  function zoek(d) {
    const lijst = (d.rol === 'tekst' ? groep('tekst', d.plek).concat(d.naam ? alle('[id], [name], [data-testid]').filter(e => naamVan(e) === d.naam) : []) : alle(LIJST[d.rol] || KLIK)).filter((e, i, l) => teZien(e) && l.indexOf(e) === i);
    const zelfde = {}, nrVan = e => { const p = plekVan(e); return (zelfde[p] = zelfde[p] || lijst.filter(x => plekVan(x) === p)).indexOf(e); };
    const kaal = !d.tekst && !d.label && !d.naam;
    const punten = lijst.map(el => {
      let wie = 0, waar = 0;
      if (d.tekst) { const t = tekstVan(el), a = plat(t), b = plat(d.tekst); wie += a === b ? 60 : vorm(t) === vorm(d.tekst) ? 50 : a && b.length > 3 && (a.includes(b) || (a.length > 3 && b.includes(a))) ? 25 : 0; }
      if (d.label) { const a = plat(d.rol === 'tekst' ? naast(el) : labelVan(el)), b = plat(d.label); wie += a === b ? 60 : vorm(a) === vorm(b) ? 45 : a && b.length > 3 && (a.includes(b) || (a.length > 3 && b.includes(a))) ? 25 : 0; }
      if (d.naam && naamVan(el) === d.naam) wie += 40;
      const p = plekVan(el) === d.plek; if (p) waar += 15; if (p && nrVan(el) === d.nr) waar += 10;
      if (d.soort && el.type !== d.soort) waar -= 15;
      return { el, wie, waar, som: wie + waar };
    }).filter(x => kaal ? x.waar >= 25 : x.wie >= 25 && x.som >= 40).sort((a, b) => b.som - a.som);
    if (!punten.length) return { waarom: 'geen' };
    const [een, twee] = punten;
    // Een knop in een knop, of twee links naar dezelfde pagina: dan maakt het niet uit.
    if (twee && twee.som === een.som && !(een.el.contains(twee.el) || twee.el.contains(een.el) || (een.el.href && een.el.href === twee.el.href))) return { waarom: 'twijfel' };
    return { el: een.el };
  }
  /** `welke`: deze, de eerste van de lijst waar hij in staat, of alle. */
  function doelen(d, welke) {
    if (welke === 'deze' || !welke) { const z = zoek(d); return z.el ? { els: [z.el] } : z; }
    const past = e => !d.tekst || vorm(tekstVan(e)) === vorm(d.tekst) || (d.naam && naamVan(e) === d.naam);
    const els = groep(d.rol, d.plek).filter(past); return els.length ? { els: welke === 'eerste' ? els.slice(0, 1) : els } : { waarom: 'geen' };
  }

  /**
   * Is wat iemand voordeed er niet meer, dan staat hier wat het nu zou kunnen zijn: alles van dezelfde soort, met zijn naam. Een veld voor een wachtwoord nooit.
   * Wat het moet worden kiest iemand zelf (src/webtaken/herstel.ts). Is het er wel, dan is de lijst leeg: dan ging er iets anders mis.
   */
  function kandidaten(d, welke) {
    if (doelen(d, welke).els) return [];
    const uit = [], per = {}, tik = d.rol === 'knop' || d.rol === 'link';
    if (d.rol === 'tekst') {
      for (const e of alle('td, dd, span, b, strong, p, div, output, li, h1, h2, h3').filter(e => !e.children.length).slice(0, 1500)) {
        const t = kort(e.innerText, 81), l = t && t.length <= 80 && teZien(e) ? naast(e) : ''; if (l && l !== t) uit.push({ wat: beschrijf(e, 'tekst'), tekst: l, bij: t }); if (uit.length >= 120) break;
      }
      return uit;
    }
    for (const e of alle(LIJST[d.rol] || KLIK).filter(teZien).slice(0, 800)) {
      const plek = plekVan(e), nr = per[plek] = (per[plek] === undefined ? -1 : per[plek]) + 1, rol = rolVan(e);
      if (e.disabled || geheim(e) || (tik ? rol !== 'knop' && rol !== 'link' : rol !== d.rol)) continue;
      const tekst = tik ? tekstVan(e) : labelVan(e), wat = beschrijf(e, rol, nr); if (!tekst) continue;
      // Een lijst waar hij het bovenste of alles uit haalt, telt als één.
      const zelfde = welke && welke !== 'deze' && uit.find(x => x.wat.plek === plek && vorm(x.tekst) === vorm(tekst)); if (zelfde) { zelfde.n = (zelfde.n || 1) + 1; continue; }
      uit.push({ wat, tekst, ...(tik && doetIets(e) ? { vraag: true } : {}), el: e }); if (uit.length >= 300) break;
    }
    // Zegt de naam zelf te weinig, dan helpt wat ernaast staat: "Download" bij "Factuur december".
    return uit.map(({ el, ...x }) => { const bij = x.tekst.length < 4 || uit.some(y => y.el !== el && plat(y.tekst) === plat(x.tekst)) ? naast(el) : ''; return bij && bij !== x.tekst ? { ...x, bij } : x; });
  }

  // ───────── Mag dit zomaar? ─────────
  const venster = el => ouder(el, 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]');
  /** De knop waar een formulier mee weggaat als je op Enter drukt. */
  const verstuurt = f => f && [...f.elements].find(e => /^(submit|image)$/.test(e.type || ''));
  function doetIets(el) {
    const t = tekstVan(el), h = el.tagName === 'A' ? el.getAttribute('href') || '' : ''; if (DOET_NIET.test(t)) return false;
    if (h && !/^(#|javascript:)/i.test(h)) return LINK_DOET.test(t);
    if (DOET.test(t)) return true;
    const v = venster(el); return JA.test(t) && !!v && DOET.test(kort(v.innerText, 600));
  }

  function klik(el) {
    // Een nieuw tabblad kan niemand zien: dezelfde pagina gaat gewoon verder.
    const a = ouder(el, 'a[target]'); if (a) a.removeAttribute('target');
    const f = ouder(el, 'form[target]'); if (f) f.removeAttribute('target');
    const raak = zichtbaar(el) ? el : [...(el.labels || [])].find(zichtbaar) || el;
    raak.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); raak.focus && raak.focus({ preventScroll: true });
    const r = raak.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, view: raak.ownerDocument.defaultView, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    for (const s of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) raak.dispatchEvent(new (s[0] === 'p' ? PointerEvent : MouseEvent)(s, o));
    raak.click();
  }
  function zet(el, v) {
    el.focus();
    if (el.isContentEditable) el.textContent = v;
    else { const W = el.ownerDocument.defaultView, P = el.tagName === 'TEXTAREA' ? W.HTMLTextAreaElement : el.tagName === 'SELECT' ? W.HTMLSelectElement : W.HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(el, v); }
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: String(v).slice(-1) || 'a' }));
  }
  function enter(el) {
    const o = { bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }, door = el.dispatchEvent(new KeyboardEvent('keydown', o)); el.dispatchEvent(new KeyboardEvent('keypress', o)); el.dispatchEvent(new KeyboardEvent('keyup', o));
    if (door && el.form && el.tagName !== 'TEXTAREA') { const k = verstuurt(el.form); if (k) k.click(); else el.form.requestSubmit(); }
  }

  // ───────── Wat staat er? ─────────
  /** Een melding over cookies ligt vaak over alles heen. Weigeren als dat kan. */
  function cookies() {
    const melding = n => {
      const s = getComputedStyle(n), naam = (n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '');
      return (n.getAttribute('role') === 'dialog' || n.getAttribute('aria-modal') === 'true' || s.position === 'fixed' || s.position === 'sticky' || /cookie|consent|cmp/i.test(naam)) && /cookie/i.test(n.innerText || '') && (n.innerText || '').length < 2500;
    };
    const inMelding = e => { for (let n = omhoog(e), i = 0; n && n !== document.body && i < 10; n = omhoog(n), i++) if (melding(n)) return true; return false; };
    const l = alle('button, [role="button"]').filter(e => zichtbaar(e) && inMelding(e)), k = l.find(e => COOKIE_NEE.test(tekstVan(e))) || l.find(e => COOKIE_JA.test(tekstVan(e)));
    if (k) { try { k.click(); } catch (e) { } } return !!k;
  }
  /** Een controle of je een mens bent. Daar gaan we nooit langs: dan doet iemand het zelf. */
  function mens() {
    return alle('iframe').some(f => /recaptcha\/(api2|enterprise)\/bframe|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs|geo\.captcha-delivery/i.test(f.src || '') && zichtbaar(f) && f.getBoundingClientRect().height > 60)
      || (document.body && (document.body.innerText || '').length < 2500 && /(verify|checking|controleren?)( if| that| of)? (you are|je) (een )?(human|mens)|bevestig dat je (een mens|geen robot)|ongebruikelijk verkeer|unusual traffic|access denied|toegang geweigerd/i.test(document.body.innerText || ''));
  }
  const aanmelden = () => alle('input[type="password"]').some(e => zichtbaar(e) && !e.disabled);

  function bijPunt(x, y) {
    let doc = document, el = null;
    for (let i = 0; i < 5; i++) {
      el = doc.elementFromPoint(x, y); while (el && el.shadowRoot) { const d = el.shadowRoot.elementFromPoint(x, y); if (!d || d === el) break; el = d; }
      if (!el || el.tagName !== 'IFRAME') break;
      let binnen = null; try { binnen = el.contentDocument; } catch (e) { } if (!binnen) return { el, vreemd: true };
      const r = el.getBoundingClientRect(); x -= r.left; y -= r.top; doc = binnen;
    }
    return { el };
  }
  function vanEl(el, lezen) {
    if (lezen) { let n = el; while (n && !kort(n.innerText || n.value)) n = omhoog(n); return n ? { doe: 'lees', wat: beschrijf(n, 'tekst'), waarde: kort(n.innerText || n.value, 300), naam: naast(n) } : { doe: 'niets' }; }
    let d = ouder(el, KLIK + ', select, label, ' + VELD); if (d && d.tagName === 'LABEL') d = d.control || ouder(omhoog(d) || d, KLIK) || null;
    // Een vlak dat er alleen uitziet als een knop.
    if (!d) for (let n = el, i = 0; n && i < 4; n = omhoog(n), i++) if ((n.ownerDocument.defaultView || window).getComputedStyle(n).cursor === 'pointer') d = n;
    if (!d || d.disabled) return { doe: 'niets' };
    const wat = beschrijf(d);
    if (isKeuze(d)) return { doe: 'kies', wat, waarde: kort((d.selectedOptions[0] || {}).text), opties: [...d.options].slice(0, 200).map(o => kort(o.text)) };
    if (isVeld(d)) return { doe: 'vul', wat, soort: d.type || 'text', waarde: d.type === 'password' ? '' : kort(d.value || (d.isContentEditable ? d.innerText : ''), 500), geheim: geheim(d) };
    return { doe: 'klik', wat, vraag: doetIets(d), wissel: isWissel(wat.tekst || ''), rij: groep(wat.rol, wat.plek).length };
  }

  const uit = o => JSON.stringify(o);
  window.__wt = {
    versie: 1,
    /** Hoe staat de pagina erbij? */
    stand: () => uit({ url: location.href, titel: kort(document.title), klaar: document.readyState === 'complete', aanmelden: aanmelden(), mens: mens(), maat: document.body ? document.body.innerHTML.length : 0 }),
    cookies: () => uit({ weg: cookies() }),
    /** Wat zit er op dit punt van het scherm? Voor het voordoen. */
    wat(x, y, lezen) { const p = bijPunt(x, y); return uit(p.vreemd ? { doe: 'vreemd' } : p.el ? vanEl(p.el, lezen) : { doe: 'niets' }); },
    /** Hetzelfde, vanuit een tik in de pagina zelf (de telefoon). */
    vanEl: (el, lezen) => uit(vanEl(el, lezen)),
    /** Is het er, en hoeveel? `vraag`: dit doet iets waar je eerst ja op moet zeggen. */
    zoek(d, welke) { const z = doelen(d, welke); return uit(z.els ? { n: z.els.length, tekst: tekstVan(z.els[0]) || labelVan(z.els[0]), vraag: z.els.some(doetIets) } : { n: 0, waarom: z.waarom }); },
    /** Het is er niet meer: wat zou het nu kunnen zijn? */
    kandidaten: (d, welke) => uit({ lijst: kandidaten(d, welke) }),
    klik(d, welke, i) { const z = doelen(d, welke), el = z.els && z.els[i || 0]; if (!el) return uit({ ok: false, waarom: z.waarom || 'geen' }); klik(el); return uit({ ok: true, tekst: tekstVan(el) }); },
    vul(d, waarde, metEnter) { const z = zoek(d); if (!z.el) return uit({ ok: false, waarom: z.waarom }); z.el.scrollIntoView({ block: 'center', behavior: 'instant' }); zet(z.el, waarde); if (metEnter) enter(z.el); return uit({ ok: true }); },
    /** Zou Enter in dit veld iets versturen waar je ja op moet zeggen? */
    enterVraagt(d) { const z = zoek(d), k = z.el && verstuurt(z.el.form); return uit({ vraag: !!k && doetIets(k), tekst: k ? tekstVan(k) : '' }); },
    kies(d, tekst) {
      const z = zoek(d); if (!z.el) return uit({ ok: false, waarom: z.waarom });
      const o = [...z.el.options], p = o.find(x => plat(x.text) === plat(tekst)) || o.find(x => plat(x.text).includes(plat(tekst))); if (!p) return uit({ ok: false, waarom: 'geen' });
      z.el.focus(); z.el.selectedIndex = p.index; z.el.dispatchEvent(new Event('input', { bubbles: true })); z.el.dispatchEvent(new Event('change', { bubbles: true })); return uit({ ok: true });
    },
    lees(d) { const z = zoek(d); return uit(z.el ? { ok: true, waarde: kort(z.el.innerText || z.el.value, 300) } : { ok: false, waarom: z.waarom }); },
    staatEr: t => uit({ ja: plat2(document.body ? document.body.innerText : '').includes(plat2(t)) }),
  };
  function plat2(s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
})();
