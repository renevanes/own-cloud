import { icoon } from "/shared/iconen.js";
import { groepeer, MAX_ZOOM, naarLat, naarLon, naarX, naarY, passend, raakt, TEGEL } from "./kaartrekenen.js";
import { landkaart } from "./landkaart.js";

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
  const $ = (s) => dlg.querySelector(s), doek = $("canvas"), laag = $(".kaart-groepen"), vlak = $(".kaart-vlak"), blad = $(".kaart-gekozen"), jaar = $("select"), zin = $(".kaart-melding");
  let kleuren = {};
  const { st, maat, scherm, blok, zet, haal: haalLaag, teken: tekenKaart, meet } = landkaart(vlak, doek, {
    kleuren: () => kleuren, fijn: FIJN, minZoom: (s) => Math.max(0, Math.log2(Math.max(s.breed, s.hoog * 0.7) / TEGEL)), actief: () => dlg.open,
    erop: (g) => { tekenNamen(g); plaatsGroepen(); }, inRust,
  });
  Object.assign(st, { alle: [], fotos: [], groepen: [], namen: [], gekozen: null, beurt: 0 });

  /** Plaatsnamen, de grootste eerst; wat over een andere naam of over een groep foto's zou vallen, blijft weg. */
  function tekenNamen(g) {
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
  /** De kaart staat stil: nieuwe groepen en de namen in beeld. */
  async function inRust() {
    maakGroepen(); tekenKaart();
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

  vlak.addEventListener("click", (e) => {
    if (e.target.closest("[data-zoom]")) return;
    const k = e.target.closest(".kaart-groep"); if (k) kiesGroep(k.groep); else if (st.gekozen) { wegGroep(); maakGroepen(); }
  });
  new ResizeObserver(() => { if (!vlak.clientWidth) return; meet(); zet(st.x, st.y, st.zoom); tekenKaart(); }).observe(vlak);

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
