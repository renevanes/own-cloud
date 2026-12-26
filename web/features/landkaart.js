import { knipVlak, MAX_ZOOM, raakt, TEGEL, uitpakken } from "./kaartrekenen.js";

/** De opgehaalde kaarten, één keer voor alle kaarten in de app. */
const lagen = {};

/**
 * De landkaart zelf: land, water, grenzen en rivieren op een canvas, met slepen, knijpen, dubbeltikken, wieltje en pijltjes. De kaart
 * (web/kaart) komt van je eigen cloud, dus er gaat niets naar een kaartdienst van buiten. Gebruikt door fotokaart.js en cloudkaart.js.
 *
 * `vlak` is het blok eromheen en `doek` het canvas. Verder:
 * - kleuren(): { zee, land, grens }; `fijn`: vanaf welke zoom de kaart met alle details geladen wordt
 * - minZoom(st) en maxZoom; actief(): is de kaart in beeld?
 * - erop(g): wat er bij elke tekening bovenop komt; inRust(): de kaart staat even stil; bewogen(): iemand schoof of zoomde zelf
 * - wiel(e): mag het wieltje zoomen? naar(): het punt op het scherm waar de plusknop op inzoomt, anders het midden
 */
export function landkaart(vlak, doek, { kleuren, fijn, minZoom, maxZoom = MAX_ZOOM, actief, erop, inRust, bewogen = () => {}, wiel = () => true, naar = () => null }) {
  const g = doek.getContext("2d"), st = { x: 0.5, y: 0.4, zoom: 1, breed: 0, hoog: 0 }; let geknipt = null, beeld = 0, rust = 0;
  const maat = () => TEGEL * 2 ** st.zoom, grens = (z) => Math.max(minZoom(st), Math.min(maxZoom, z));
  const scherm = (x, y) => [(x - st.x) * maat() + st.breed / 2, (y - st.y) * maat() + st.hoog / 2];
  const blok = (ruim = 0) => { const w = (st.breed / maat()) * (0.5 + ruim), h = (st.hoog / maat()) * (0.5 + ruim); return { x0: st.x - w, x1: st.x + w, y0: st.y - h, y1: st.y + h }; };

  function zet(x, y, zoom) {
    st.zoom = grens(zoom);
    const w = st.breed / maat() / 2, h = st.hoog / maat() / 2;
    st.x = w >= 0.5 ? 0.5 : Math.max(w, Math.min(1 - w, x)); st.y = h >= 0.5 ? 0.5 : Math.max(h, Math.min(1 - h, y));
    if (!beeld) beeld = requestAnimationFrame(() => { beeld = 0; teken(); });
    clearTimeout(rust); rust = setTimeout(stil, 180);
  }
  /** Zoomen terwijl het punt onder je vinger of muis op zijn plek blijft. */
  function zoomOp(px, py, zoom) {
    const x = st.x + (px - st.breed / 2) / maat(), y = st.y + (py - st.hoog / 2) / maat(), z = grens(zoom), m = TEGEL * 2 ** z;
    zet(x - (px - st.breed / 2) / m, y - (py - st.hoog / 2) / m, z);
  }
  const stap = (n) => { bewogen(); zoomOp(...((n > 0 && naar()) || [st.breed / 2, st.hoog / 2]), st.zoom + n); };
  function stil() {
    if (!actief()) return;
    inRust();
    if (st.zoom >= fijn && !lagen.detail?.klaar) haal("detail").then(teken).catch(() => {}); // dan blijft de grove kaart staan
  }

  async function haal(naam) {
    lagen[naam] ??= fetch(`/kaart/${naam}.json`).then((r) => { if (!r.ok) throw new Error("De kaart kan nu niet geladen worden."); return r.json(); })
      .then((k) => (lagen[naam].klaar = Object.fromEntries(["land", "water", "grens", "rivier"].map((s) => [s, uitpakken(k[s], k.schaal)]))));
    try { return await lagen[naam]; } catch (err) { delete lagen[naam]; throw err; }
  }
  /** Knippen op ruim het beeld: binnen dat stuk kost schuiven en een beetje zoomen dan bijna niets. */
  function knip() {
    const k = st.zoom >= fijn && lagen.detail?.klaar || lagen.wereld?.klaar; if (!k) return null;
    const nu = blok();
    if (geknipt?.k === k && nu.x0 >= geknipt.b.x0 && nu.x1 <= geknipt.b.x1 && nu.y0 >= geknipt.b.y0 && nu.y1 <= geknipt.b.y1 && Math.abs(st.zoom - geknipt.zoom) < 1.5) return geknipt;
    const b = blok(0.75), m = maat(), uit = { k, b, zoom: st.zoom, x: st.x, y: st.y, m, paden: {} };
    for (const soort of ["land", "water", "grens", "rivier"]) {
      const pad = new Path2D(), dicht = soort === "land" || soort === "water";
      for (const v of k[soort]) {
        if (!raakt(v, b) || (v.x1 - v.x0) * m < 0.7 && (v.y1 - v.y0) * m < 0.7) continue; // kleiner dan een punt
        const p = dicht ? knipVlak(v, b) : v.p; if (p.length < 4) continue;
        let lx = Infinity, ly = Infinity;
        for (let i = 0; i < p.length; i += 2) {
          const x = (p[i] - st.x) * m, y = (p[i + 1] - st.y) * m;
          if (i && i < p.length - 2 && Math.abs(x - lx) < 0.6 && Math.abs(y - ly) < 0.6) continue;
          if (i) pad.lineTo(x, y); else pad.moveTo(x, y); lx = x; ly = y;
        }
        if (dicht) pad.closePath();
      }
      uit.paden[soort] = pad;
    }
    return (geknipt = uit);
  }
  function teken() {
    if (!actief() || !st.breed) return;
    const dpr = doek.width / st.breed, k = knip(), kleur = kleuren();
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = kleur.zee; g.fillRect(0, 0, st.breed, st.hoog);
    if (k) {
      const s = maat() / k.m; g.save(); g.translate(...scherm(k.x, k.y)); g.scale(s, s);
      g.fillStyle = kleur.land; g.fill(k.paden.land, "evenodd");
      g.strokeStyle = kleur.zee; g.lineWidth = Math.min(1.6, 0.4 + st.zoom / 10) / s; g.stroke(k.paden.rivier);
      g.fillStyle = kleur.zee; g.fill(k.paden.water, "evenodd");
      g.strokeStyle = kleur.grens; g.lineWidth = 1 / s; g.stroke(k.paden.grens); g.restore();
    }
    erop(g);
  }

  // ───────── Schuiven en zoomen ─────────
  const vingers = new Map(); let sleep = null, schoof = 0;
  const punt = (e) => { const r = vlak.getBoundingClientRect(), f = r.width / vlak.clientWidth || 1; return [(e.clientX - r.left) / f, (e.clientY - r.top) / f]; }; // ook bij grotere tekst
  const greep = () => { const p = [...vingers.values()], [a, b = a] = p; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, ver: Math.hypot(a[0] - b[0], a[1] - b[1]) }; };
  vlak.addEventListener("pointerdown", (e) => { if (e.button || e.target.closest(".kaart-zoom, .kaart-bron")) return; vingers.set(e.pointerId, punt(e)); sleep = greep(); });
  vlak.addEventListener("pointermove", (e) => {
    if (!vingers.has(e.pointerId)) return; vingers.set(e.pointerId, punt(e)); const nu = greep(), dx = nu.x - sleep.x, dy = nu.y - sleep.y;
    if (!sleep.los && vingers.size === 1 && Math.hypot(dx, dy) < 6) return; // een tik mag een beetje bewegen
    if (!sleep.los) { sleep.los = true; try { vlak.setPointerCapture(e.pointerId); } catch { /* vinger al weg */ } }
    bewogen(); zet(st.x - dx / maat(), st.y - dy / maat(), st.zoom);
    if (vingers.size > 1 && sleep.ver > 10 && nu.ver > 10) zoomOp(nu.x, nu.y, st.zoom + Math.log2(nu.ver / sleep.ver));
    sleep = { ...nu, los: true };
  });
  const los = (e) => { if (!vingers.delete(e.pointerId)) return; if (sleep?.los) schoof = Date.now(); if (vingers.size) sleep = { ...greep(), los: true }; else sleep = null; };
  for (const s of ["pointerup", "pointercancel"]) vlak.addEventListener(s, los);
  vlak.addEventListener("click", (e) => { if (Date.now() - schoof < 80) e.stopImmediatePropagation(); }, true); // dat was slepen
  vlak.addEventListener("wheel", (e) => { if (!wiel(e)) return; e.preventDefault(); bewogen(); const [x, y] = punt(e); zoomOp(x, y, st.zoom - Math.max(-0.6, Math.min(0.6, e.deltaY * (e.deltaMode ? 0.06 : 0.003) * (e.ctrlKey ? 3 : 1)))); }, { passive: false });
  vlak.addEventListener("dblclick", (e) => { if (!e.target.closest("button, [role=button]")) { bewogen(); zoomOp(...punt(e), st.zoom + 1); } });
  vlak.addEventListener("click", (e) => { const z = e.target.closest("[data-zoom]"); if (z) stap(Number(z.dataset.zoom)); });
  doek.addEventListener("keydown", (e) => {
    const s = 90 / maat(), d = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key];
    if (d) { bewogen(); zet(st.x + d[0], st.y + d[1], st.zoom); } else if (e.key === "+" || e.key === "=") stap(1); else if (e.key === "-") stap(-1); else return;
    e.preventDefault();
  });
  /** De maat van het vlak overnemen. */
  function meet() {
    st.breed = vlak.clientWidth; st.hoog = vlak.clientHeight; const dpr = Math.min(3, devicePixelRatio || 1);
    doek.width = Math.round(st.breed * dpr); doek.height = Math.round(st.hoog * dpr); geknipt = null;
  }
  return { st, maat, scherm, blok, zet, zoomOp, haal, teken, meet };
}
