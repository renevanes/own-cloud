import { icoon } from "/shared/iconen.js";
import { knipVlak, groepeer, MAX_ZOOM, naarLat, naarLon, naarX, naarY, passend, raakt, TEGEL, uitpakken } from "./kaartrekenen.js";

/**
 * Foto's op de kaart. De kaart zelf (web/kaart) komt van je eigen cloud en wordt hier getekend, dus er gaat geen enkele plaats naar een
 * kaartdienst van buiten. Foto's dicht bij elkaar zijn één groep; tik erop en ze staan eronder. Inzoomen geeft kleinere groepen.
 */
const FIJN = 4.5; // vanaf hier de kaart met alle kust, grenzen, meren en rivieren
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });

function createFotokaart({ api, esc, openers }) {
  const knop = document.createElement("button"); knop.type = "button"; knop.id = "photoMapButton"; knop.className = "ghost"; knop.innerHTML = `${icoon("kaart")}Kaart`;
  document.querySelector("#albumButton").after(knop);
  const dlg = document.createElement("dialog"); dlg.id = "photoMap"; dlg.className = "dlg kaart-dlg"; dlg.setAttribute("aria-label", "Foto's op de kaart"); document.body.append(dlg);
  dlg.innerHTML = `<div class="kaart-kop"><h2 class="grow">Foto's op de kaart</h2><select aria-label="Jaar" hidden></select><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>
    <div class="kaart-vlak"><canvas tabindex="0" role="img" aria-label="Kaart met je foto's. Schuiven kan met de pijltjes, in- en uitzoomen met plus en min."></canvas><div class="kaart-groepen"></div>
      <div class="kaart-zoom"><button type="button" class="icoonknop" data-zoom="1" aria-label="Inzoomen">${icoon("plus")}</button><button type="button" class="icoonknop" data-zoom="-1" aria-label="Uitzoomen"><span aria-hidden="true">−</span></button></div>
      <p class="kaart-bron">Plaatsnamen: <a href="https://www.geonames.org" target="_blank" rel="noopener noreferrer">GeoNames</a></p>
      <p class="kaart-melding" role="status" hidden></p></div>
    <div class="kaart-gekozen" hidden></div>`;
  const $ = (s) => dlg.querySelector(s), doek = $("canvas"), laag = $(".kaart-groepen"), vlak = $(".kaart-vlak"), blad = $(".kaart-gekozen"), jaar = $("select"), zin = $(".kaart-melding"), g = doek.getContext("2d");
  const st = { x: 0.5, y: 0.4, zoom: 1, breed: 0, hoog: 0, alle: [], fotos: [], groepen: [], namen: [], gekozen: null, beurt: 0 };
  const lagen = {}; let geknipt = null, kleuren = {}, teken = 0, rust = 0;

  const maat = () => TEGEL * 2 ** st.zoom;
  const minZoom = () => Math.max(0, Math.log2(Math.max(st.breed, st.hoog * 0.7) / TEGEL));
  const scherm = (x, y) => [(x - st.x) * maat() + st.breed / 2, (y - st.y) * maat() + st.hoog / 2];
  const blok = (ruim = 0) => { const w = (st.breed / maat()) * (0.5 + ruim), h = (st.hoog / maat()) * (0.5 + ruim); return { x0: st.x - w, x1: st.x + w, y0: st.y - h, y1: st.y + h }; };

  function zet(x, y, zoom) {
    st.zoom = Math.max(minZoom(), Math.min(MAX_ZOOM, zoom));
    const w = st.breed / maat() / 2, h = st.hoog / maat() / 2;
    st.x = w >= 0.5 ? 0.5 : Math.max(w, Math.min(1 - w, x)); st.y = h >= 0.5 ? 0.5 : Math.max(h, Math.min(1 - h, y));
    if (!teken) teken = requestAnimationFrame(() => { teken = 0; tekenKaart(); });
    clearTimeout(rust); rust = setTimeout(inRust, 180);
  }
  /** Zoomen terwijl het punt onder je vinger of muis op zijn plek blijft. */
  function zoomOp(px, py, zoom) {
    const x = st.x + (px - st.breed / 2) / maat(), y = st.y + (py - st.hoog / 2) / maat(), z = Math.max(minZoom(), Math.min(MAX_ZOOM, zoom)), m = TEGEL * 2 ** z;
    zet(x - (px - st.breed / 2) / m, y - (py - st.hoog / 2) / m, z);
  }

  // ───────── De kaart zelf ─────────
  async function haalLaag(naam) {
    lagen[naam] ??= fetch(`/kaart/${naam}.json`).then((r) => { if (!r.ok) throw new Error("De kaart kan nu niet geladen worden."); return r.json(); })
      .then((k) => (lagen[naam].klaar = Object.fromEntries(["land", "water", "grens", "rivier"].map((s) => [s, uitpakken(k[s], k.schaal)]))));
    try { return await lagen[naam]; } catch (err) { delete lagen[naam]; throw err; }
  }
  /** Knippen op ruim het beeld: binnen dat stuk kost schuiven en een beetje zoomen dan bijna niets. */
  function knip() {
    const fijn = st.zoom >= FIJN && lagen.detail?.klaar, k = fijn || lagen.wereld?.klaar; if (!k) return null;
    const nu = blok();
    if (geknipt?.k === k && nu.x0 >= geknipt.b.x0 && nu.x1 <= geknipt.b.x1 && nu.y0 >= geknipt.b.y0 && nu.y1 <= geknipt.b.y1 && Math.abs(st.zoom - geknipt.zoom) < 1.5) return geknipt;
    const ruim = blok(0.75), b = { x0: ruim.x0, x1: ruim.x1, y0: ruim.y0, y1: ruim.y1 }, m = maat(), uit = { k, b, zoom: st.zoom, x: st.x, y: st.y, m, paden: {} };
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
  function tekenKaart() {
    if (!dlg.open || !st.breed) return;
    const dpr = doek.width / st.breed, k = knip();
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = kleuren.zee; g.fillRect(0, 0, st.breed, st.hoog);
    if (k) {
      const s = maat() / k.m; g.save(); g.translate(...scherm(k.x, k.y)); g.scale(s, s);
      g.fillStyle = kleuren.land; g.fill(k.paden.land, "evenodd");
      g.strokeStyle = kleuren.zee; g.lineWidth = Math.min(1.6, 0.4 + st.zoom / 10) / s; g.stroke(k.paden.rivier);
      g.fillStyle = kleuren.zee; g.fill(k.paden.water, "evenodd");
      g.strokeStyle = kleuren.grens; g.lineWidth = 1 / s; g.stroke(k.paden.grens); g.restore();
    }
    tekenNamen(); plaatsGroepen();
  }
  /** Plaatsnamen, de grootste eerst; wat over een andere naam of over een groep foto's zou vallen, blijft weg. */
  function tekenNamen() {
    const bezet = st.groepen.map((x) => { const [a, b] = scherm(x.x, x.y); return [a - 30, b - 30, a + 30, b + 34]; });
    g.font = `500 12px ${kleuren.letter}`; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 3; g.strokeStyle = kleuren.land; g.fillStyle = kleuren.naam;
    for (const n of st.namen) {
      const [x, y] = scherm(n.x, n.y); if (x < 0 || y < 0 || x > st.breed || y > st.hoog) continue;
      const w = g.measureText(n.naam).width, v = [x - 4, y - 9, x + w + 9, y + 9];
      if (v[2] > st.breed || bezet.some((o) => v[0] < o[2] && v[2] > o[0] && v[1] < o[3] && v[3] > o[1])) continue;
      bezet.push(v); g.beginPath(); g.arc(x, y, 2.2, 0, 7); g.fill(); g.strokeText(n.naam, x + 6, y); g.fillText(n.naam, x + 6, y);
    }
  }

  // ───────── De groepen foto's ─────────
  function plaatsGroepen() { for (const el of laag.children) { const [x, y] = scherm(el.groep.x, el.groep.y); el.style.transform = `translate(${x}px, ${y}px)`; } }
  let vorigeZoom = null;
  function maakGroepen(opnieuw = false) {
    const z = Math.round(st.zoom * 2) / 2;
    if (opnieuw || z !== vorigeZoom) { vorigeZoom = z; st.groepen = groepeer(st.fotos, z); }
    const b = blok(0.3), zien = st.groepen.filter((x) => raakt({ x0: x.x, x1: x.x, y0: x.y, y1: x.y }, b)), oud = new Map([...laag.children].map((el) => [el.sleutel, el]));
    laag.replaceChildren(...zien.map((x) => {
      const sleutel = `${x.fotos[0].id}:${x.fotos.length}`; let el = oud.get(sleutel);
      if (!el) {
        el = document.createElement("button"); el.type = "button"; el.sleutel = sleutel; el.className = "kaart-groep";
        el.setAttribute("aria-label", x.fotos.length === 1 ? "1 foto" : `${x.fotos.length} foto's`);
        el.innerHTML = `<img src="/api/photos/${Number(x.fotos[0].id)}/thumb" alt="" loading="lazy">${x.fotos.length > 1 ? `<span>${x.fotos.length > 999 ? "999+" : x.fotos.length}</span>` : ""}`;
        el.querySelector("img").onerror = (e) => e.target.remove();
      }
      el.groep = x; el.classList.toggle("gekozen", !!st.gekozen && x.fotos.some((f) => f.id === st.gekozen)); return el;
    }));
    plaatsGroepen();
  }
  /** De kaart staat stil: nieuwe groepen, de fijne kaart als je ver genoeg inzoomt, en de namen in beeld. */
  async function inRust() {
    if (!dlg.open) return;
    maakGroepen(); tekenKaart();
    if (st.zoom >= FIJN && !lagen.detail?.klaar) haalLaag("detail").then(tekenKaart).catch(() => {}); // dan blijft de grove kaart staan
    const beurt = ++st.beurt, b = blok(), graden = [Math.max(-180, naarLon(b.x0)), Math.max(-90, naarLat(b.y1)), Math.min(180, naarLon(b.x1)), Math.min(90, naarLat(b.y0))].map((n) => n.toFixed(4));
    try {
      const rijen = await api(`/api/kaart/plaatsen?gebied=${graden.join(",")}`); if (beurt !== st.beurt) return;
      st.namen = rijen.map((n) => ({ naam: n.naam, x: naarX(n.lon), y: naarY(n.lat) })); tekenKaart();
    } catch { /* zonder namen kan ook */ }
  }

  /** De foto's van een groep onder de kaart. De rijen zelf komen per gebied van de cloud. */
  let kies = 0;
  async function kiesGroep(x) {
    const beurt = ++kies, n = x.fotos.length, eerste = x.fotos.at(-1).taken_at, laatste = x.fotos[0].taken_at, midden = x.fotos[n >> 1]; st.gekozen = x.fotos[0].id; maakGroepen();
    const wanneer = dag(eerste) === dag(laatste) ? dag(eerste) : `${dag(eerste)} tot ${dag(laatste)}`;
    const verder = n > 1 && st.zoom < MAX_ZOOM - 1 && Math.max(x.x1 - x.x0, x.y1 - x.y0) * maat() > 4;
    blad.hidden = false; blad.innerHTML = `<div class="row"><p class="grow"><b>${n === 1 ? "1 foto" : `${n} foto's`}</b><small>${esc(wanneer)}</small></p>${verder ? '<button type="button" class="ghost" data-in>Inzoomen</button>' : ""}<button type="button" class="ghost icoonknop" data-weg aria-label="Sluit deze foto's">${icoon("sluit")}</button></div><div class="kaart-rij" aria-busy="true"></div>`;
    blad.querySelector("[data-weg]").onclick = () => { wegGroep(); maakGroepen(); doek.focus(); };
    const door = blad.querySelector("[data-in]"); if (door) door.onclick = () => { const p = passend(x, st.breed, st.hoog, 64, MAX_ZOOM); wegGroep(); zet(p.x, p.y, Math.max(st.zoom + 1, p.zoom)); };
    const rij = blad.querySelector(".kaart-rij"), ids = new Set(x.fotos.map((f) => f.id)), rand = 0.000002;
    const gebied = [naarLon(x.x0) - rand, naarLat(x.y1) - rand, naarLon(x.x1) + rand, naarLat(x.y0) + rand].map((v) => v.toFixed(7)).join(",");
    void api(`/api/kaart/plek?lat=${midden.lat}&lon=${midden.lon}`).then(({ plek }) => { if (beurt === kies && plek) blad.querySelector("b").textContent = plek; if (beurt === kies && plek) blad.querySelector("small").textContent = `${n === 1 ? "1 foto" : `${n} foto's`}, ${wanneer}`; }).catch(() => {});
    try {
      // Andere groepen kunnen in hetzelfde gebied liggen: doorgaan tot deze groep er is, met hooguit tien bladzijden.
      const lijst = [], haal = async (voor) => api(`/api/photos?${new URLSearchParams({ gebied, limit: "500", before: String(voor.taken_at), beforeId: String(voor.id) })}`);
      let voor = { taken_at: laatste, id: x.fotos[0].id + 1 };
      for (let i = 0; i < 10 && lijst.length < Math.min(n, 500); i++) { const r = await haal(voor); if (beurt !== kies) return; lijst.push(...r.filter((f) => ids.has(f.id))); if (r.length < 500) break; voor = r.at(-1); }
      rij.removeAttribute("aria-busy");
      const stuk = 40; let tot = 0; const bij = () => { rij.insertAdjacentHTML("beforeend", lijst.slice(tot, tot + stuk).map((f, i) => `<button type="button" data-foto="${tot + i}" aria-label="${esc(dag(f.taken_at))}">${f.has_thumb ? `<img src="/api/photos/${Number(f.id)}/thumb${f.bewerkt ? `?v=${Number(f.bewerkt)}` : ""}" alt="" loading="lazy">` : icoon(f.is_video ? "speel" : "foto")}</button>`).join("")); tot += stuk; };
      bij(); rij.onscroll = () => { if (tot < lijst.length && rij.scrollLeft + rij.clientWidth > rij.scrollWidth - 300) bij(); };
      rij.onclick = (e) => { const b = e.target.closest("[data-foto]"); if (b) openers.fotos(lijst[b.dataset.foto], lijst); };
    } catch (err) { if (beurt === kies) rij.textContent = err.message; }
  }
  const wegGroep = () => { kies++; st.gekozen = null; blad.hidden = true; blad.innerHTML = ""; };

  // ───────── Schuiven en zoomen ─────────
  const vingers = new Map(); let sleep = null;
  const punt = (e) => { const r = vlak.getBoundingClientRect(), f = r.width / vlak.clientWidth || 1; return [(e.clientX - r.left) / f, (e.clientY - r.top) / f]; }; // ook bij grotere tekst
  const greep = () => { const p = [...vingers.values()], [a, b = a] = p; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, ver: Math.hypot(a[0] - b[0], a[1] - b[1]) }; };
  vlak.addEventListener("pointerdown", (e) => { if (e.button || e.target.closest(".kaart-zoom, .kaart-bron")) return; vingers.set(e.pointerId, punt(e)); sleep = { ...greep(), ver0: 0 }; });
  vlak.addEventListener("pointermove", (e) => {
    if (!vingers.has(e.pointerId)) return; vingers.set(e.pointerId, punt(e)); const nu = greep(), dx = nu.x - sleep.x, dy = nu.y - sleep.y;
    if (!sleep.los && vingers.size === 1 && Math.hypot(dx, dy) < 6) return; // een tik mag een beetje bewegen
    if (!sleep.los) { sleep.los = true; try { vlak.setPointerCapture(e.pointerId); } catch { /* vinger al weg */ } }
    zet(st.x - dx / maat(), st.y - dy / maat(), st.zoom);
    if (vingers.size > 1 && sleep.ver > 10 && nu.ver > 10) zoomOp(nu.x, nu.y, st.zoom + Math.log2(nu.ver / sleep.ver));
    sleep = { ...nu, los: true };
  });
  let schoof = 0;
  const los = (e) => { if (!vingers.delete(e.pointerId)) return; if (sleep?.los) schoof = Date.now(); if (vingers.size) sleep = { ...greep(), los: true }; else sleep = null; };
  for (const s of ["pointerup", "pointercancel"]) vlak.addEventListener(s, los);
  vlak.addEventListener("wheel", (e) => { e.preventDefault(); const [x, y] = punt(e); zoomOp(x, y, st.zoom - Math.max(-0.6, Math.min(0.6, e.deltaY * (e.deltaMode ? 0.06 : 0.003) * (e.ctrlKey ? 3 : 1)))); }, { passive: false });
  vlak.addEventListener("dblclick", (e) => { if (!e.target.closest("button")) zoomOp(...punt(e), st.zoom + 1); });
  vlak.addEventListener("click", (e) => {
    if (Date.now() - schoof < 80) return; // dat was slepen
    const z = e.target.closest("[data-zoom]"), k = e.target.closest(".kaart-groep");
    if (z) zoomOp(st.breed / 2, st.hoog / 2, st.zoom + Number(z.dataset.zoom)); else if (k) kiesGroep(k.groep); else if (st.gekozen) { wegGroep(); maakGroepen(); }
  });
  doek.addEventListener("keydown", (e) => {
    const stap = 90 / maat(), d = { ArrowLeft: [-stap, 0], ArrowRight: [stap, 0], ArrowUp: [0, -stap], ArrowDown: [0, stap] }[e.key];
    if (d) zet(st.x + d[0], st.y + d[1], st.zoom); else if (e.key === "+" || e.key === "=") zoomOp(st.breed / 2, st.hoog / 2, st.zoom + 1); else if (e.key === "-") zoomOp(st.breed / 2, st.hoog / 2, st.zoom - 1); else return;
    e.preventDefault();
  });
  new ResizeObserver(() => {
    if (!vlak.clientWidth) return;
    st.breed = vlak.clientWidth; st.hoog = vlak.clientHeight; const dpr = Math.min(3, devicePixelRatio || 1);
    doek.width = Math.round(st.breed * dpr); doek.height = Math.round(st.hoog * dpr); geknipt = null; zet(st.x, st.y, st.zoom); tekenKaart();
  }).observe(vlak);

  // ───────── Openen ─────────
  const meld = (tekst) => { zin.hidden = !tekst; zin.textContent = tekst ?? ""; };
  function filter() { const j = Number(jaar.value); st.fotos = j ? st.alle.filter((f) => f.jaar === j) : st.alle; }
  jaar.onchange = () => { filter(); wegGroep(); maakGroepen(true); overzicht(); };
  function overzicht() {
    if (!st.fotos.length) return zet(naarX(10), naarY(48), 3);
    const r = { x0: 1, y0: 1, x1: 0, y1: 0 }; for (const f of st.fotos) { r.x0 = Math.min(r.x0, f.x); r.x1 = Math.max(r.x1, f.x); r.y0 = Math.min(r.y0, f.y); r.y1 = Math.max(r.y1, f.y); }
    const p = passend(r, st.breed, st.hoog); zet(p.x, p.y, p.zoom);
  }
  async function haalFotos() {
    st.alle = (await api("/api/photos/map")).map((f) => ({ ...f, x: naarX(f.lon), y: naarY(f.lat), jaar: new Date(f.taken_at).getFullYear() }));
    const jaren = [...new Set(st.alle.map((f) => f.jaar))].sort((a, b) => b - a), was = jaar.value;
    jaar.hidden = jaren.length < 2; jaar.innerHTML = `<option value="">Alle jaren</option>${jaren.map((j) => `<option value="${j}">${j}</option>`).join("")}`; jaar.value = jaren.includes(Number(was)) ? was : "";
    filter(); meld(st.alle.length ? "" : "Je foto's hebben nog geen plaats. Zet in de camera van je telefoon de locatie aan; dan staan nieuwe foto's vanzelf op de kaart.");
  }
  /** Zonder `foto` alles in beeld; met een foto (met lat en lon) kijk je daar. */
  async function open(foto) {
    const css = getComputedStyle(dlg); kleuren = { zee: css.getPropertyValue("--kaart-zee"), land: css.getPropertyValue("--kaart-land"), grens: css.getPropertyValue("--kaart-grens"), naam: css.getPropertyValue("--text"), letter: css.fontFamily };
    wegGroep(); st.alle = st.fotos = st.groepen = st.namen = []; laag.replaceChildren(); jaar.value = ""; jaar.hidden = true;
    dlg.showModal(); doek.focus(); st.breed = vlak.clientWidth; st.hoog = vlak.clientHeight; meld("Laden…"); overzicht();
    const kaart = haalLaag("wereld").then(tekenKaart);
    try { await haalFotos(); } catch (err) { return meld(err.message); }
    if (foto) zet(naarX(foto.lon), naarY(foto.lat), 11); else overzicht();
    maakGroepen(true); tekenKaart(); if (foto) { const x = st.groepen.find((o) => o.fotos.some((f) => f.id === foto.id)); if (x) kiesGroep(x); }
    await kaart.catch((err) => meld(err.message));
  }
  knop.onclick = () => open(); $("[data-dicht]").onclick = () => dlg.close();
  // In het grote venster kan een foto zijn weggegooid: dan klopt de kaart niet meer.
  document.querySelector("#photoDlg").addEventListener("close", () => { if (dlg.open) haalFotos().then(() => { if (st.gekozen && !st.fotos.some((f) => f.id === st.gekozen)) wegGroep(); maakGroepen(true); }).catch(() => {}); });
  return { open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotokaart };
