// taal: niet vertalen (werkt in de website van een ander)
/*
 * Webtaken op de telefoon, naast webtaak-robot.js. Bij het voordoen kijkt dit mee met wat iemand in de pagina doet: een tik, een ingevuld veld, een keuze.
 * De app (WebtaakActivity.java) maakt daar stappen van. Bij het nadoen (WebtaakRun.java) geeft het de bestanden door die een pagina zelf maakt.
 * Getest in een gewone browser met test/browser/webtaak-voordoen.spec.ts.
 *
 * Een tik die iets verstuurt, bestelt of wijzigt gaat pas door na een ja in de app. Van een wachtwoord of code gaat er niets naar de app.
 */
(function () {
  if (window.__wv) return;
  const SLEUTEL = '__SLEUTEL__', brug = window.WtBrug, wt = window.__wt; // alleen dit script kent de sleutel: de website kan zich er niet voor uitgeven
  const zeg = (soort, o) => { try { brug.zeg(SLEUTEL, soort, JSON.stringify(o || {})); } catch (e) { } };
  let aan = false, lezen = false, wacht = null, stil = 0;
  const diep = e => { const el = (e.composedPath && e.composedPath()[0]) || e.target; return el && el.nodeType === 1 ? el : null; };
  const wat = (el, l) => JSON.parse(wt.vanEl(el, l));
  const houTegen = e => { e.preventDefault(); e.stopImmediatePropagation(); };

  function opKlik(e) {
    if (!e.isTrusted || !aan || Date.now() < stil) return;
    const el = diep(e); if (!el) return;
    if (lezen) { houTegen(e); const w = wat(el, true); if (w.doe === 'lees') { lezen = false; zeg('stap', w); } return; }
    // Een tik op een label geeft meteen daarna een tik op het vakje zelf. Die telt.
    const lab = el.closest('label'), bij = lab && lab.control; if (bij && bij !== el && !bij.disabled && !el.closest('a, button')) return;
    const w = wat(el); if (w.doe !== 'klik') return;
    if (w.vraag) { houTegen(e); wacht = () => wt.klik(w.wat); zeg('vraag', w); return; }
    // Hetzelfde als bij het nadoen: geen tweede tabblad, de pagina gaat gewoon verder.
    for (const n of [el.closest('a[target]'), el.closest('form[target]')]) if (n) n.removeAttribute('target');
    zeg('stap', w);
  }
  function opWijzig(e) {
    if (!e.isTrusted || !aan || lezen) return;
    const el = diep(e), w = el && wat(el); if (!w) return;
    if (w.doe === 'vul' && w.geheim) zeg('geheim'); else if (w.doe === 'vul' || w.doe === 'kies') zeg('stap', { doe: w.doe, wat: w.wat, tekst: w.waarde });
  }
  function opToets(e) {
    if (!e.isTrusted || !aan || lezen || e.isComposing || (e.key !== 'Enter' && e.keyCode !== 13)) return;
    const el = diep(e), w = el && wat(el); if (!w || w.doe !== 'vul' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
    stil = Date.now() + 500; // de browser drukt nu zelf op de knop van het formulier: dat is geen eigen stap
    if (w.geheim) { zeg('geheim'); return; }
    const v = JSON.parse(wt.enterVraagt(w.wat)), s = { doe: 'vul', wat: w.wat, tekst: w.waarde, enter: true, knop: v.tekst, vraag: v.vraag };
    if (v.vraag) { houTegen(e); wacht = () => wt.vul(w.wat, w.waarde, true); zeg('vraag', s); } else zeg('stap', s);
  }
  // Een bewerkbaar vlak kent geen 'change'. En die gebeurtenis komt niet uit een onderdeel met een eigen binnenkant: daar luisteren we los.
  let vlak = null, was = '';
  function opIn(e) {
    const el = diep(e); if (!el) return; const r = el.getRootNode(); if (r instanceof ShadowRoot && !gehad.has(r)) { gehad.add(r); r.addEventListener('change', opWijzig, true); }
    vlak = el.isContentEditable ? el : null; was = vlak ? vlak.innerText : '';
  }
  function opUit() { const el = vlak; vlak = null; if (el && aan && !lezen && el.innerText !== was) { const w = wat(el); if (w.doe === 'vul') zeg('stap', { doe: 'vul', wat: w.wat, tekst: w.waarde }); } }

  const gehad = new WeakSet();
  /** Ook meekijken in een stuk pagina van dezelfde website. */
  function hang(doc) {
    if (!gehad.has(doc)) {
      gehad.add(doc); const w = doc.defaultView; if (!w) return;
      w.addEventListener('click', opKlik, true); w.addEventListener('change', opWijzig, true); w.addEventListener('keydown', opToets, true); w.addEventListener('focusin', opIn, true); w.addEventListener('focusout', opUit, true);
    }
    doc.querySelectorAll('iframe').forEach(f => { try { if (f.contentDocument) hang(f.contentDocument); } catch (e) { } });
  }
  // Tikken in een stuk van een andere website ziet de pagina niet, alleen dat de aandacht daarheen gaat.
  window.addEventListener('blur', () => setTimeout(() => {
    const f = document.activeElement; if (!aan || !f || f.tagName !== 'IFRAME') return;
    try { if (f.contentDocument) return; } catch (e) { } zeg('vreemd');
  }, 0));

  // Bestanden die de pagina zelf maakt. Veel websites ruimen het adres meteen weer op, dus we houden het bestand vast.
  const blobs = new Map(), maak = URL.createObjectURL, MAX = 15 * 1024 * 1024;
  URL.createObjectURL = function (o) { const u = maak.apply(this, arguments); if (o instanceof Blob) { blobs.set(u, o); if (blobs.size > 20) blobs.delete(blobs.keys().next().value); } return u; };
  const namen = new Map(), noem = a => { if (a && a.href && a.getAttribute('download')) namen.set(a.href.slice(0, 300), a.getAttribute('download')); };
  document.addEventListener('click', e => noem(e.target && e.target.closest && e.target.closest('a[download]')), true);
  const klik = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { noem(this); return klik.apply(this, arguments); };

  window.__wv = {
    /** De app zegt steeds of er voorgedaan wordt, ook op een nieuwe pagina. */
    bij(op, l) { aan = !!op; lezen = !!l; hang(document); return 'ok'; },
    /** Ja gezegd: nu gebeurt het echt. */
    door() { const f = wacht; wacht = null; if (f) f(); return 'ok'; },
    nee() { wacht = null; return 'ok'; },
    bestand(u, naam) {
      const klaar = d => { try { brug.bestand(SLEUTEL, d, naam || namen.get(u.slice(0, 300)) || ''); } catch (e) { } };
      const lees = b => { if (b.size > MAX) { klaar('groot'); return; } const r = new FileReader(); r.onload = () => klaar(String(r.result)); r.onerror = r.onabort = () => klaar(''); r.readAsDataURL(b); };
      if (blobs.has(u)) lees(blobs.get(u)); else fetch(u).then(r => r.blob()).then(lees).catch(() => klaar(''));
      return 'ok';
    },
  };
  hang(document);
})();
