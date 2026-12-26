import { icoon } from "/shared/iconen.js";
import { CITIES } from "/shared/europe.js";
import { kort, rolNaam } from "./cloudtekening.js";
import { naarLat, naarLon, naarX, naarY, TEGEL } from "./kaartrekenen.js";
import { landkaart } from "./landkaart.js";

/**
 * De kaart bij "Waar alles staat": de plekken van je cloud op een echte landkaart, met per plek de rol als badge. Schuiven en zoomen
 * kan met de vingers, de knoppen, het wieltje en het toetsenbord. De labels houden hun grootte en zoeken na elke beweging een vrije
 * plek naast hun stip. Wat een tik doet, regelt zekerheid.js (data-meer: de plekken in die stad, data-rol: de uitleg van een rol).
 */
const KLEUR = { zee: "#0a4a37", land: "#3a9a79", grens: "#0a4a37" };
/** Landnamen, met vanaf welke zoom ze passen. */
const LANDEN = { NO: [9, 61.3], SE: [15.2, 62.6], FI: [26, 62.8], DK: [9.2, 56.1, 4.4], GB: [-1.6, 52.7], IE: [-8, 53.2, 4], FR: [2.4, 46.7], ES: [-3.7, 40.2], PT: [-8.2, 39.6, 4.6], DE: [10.3, 51.4], NL: [5.8, 52.5, 5.2], BE: [4.7, 50.6, 5.2],
  CH: [8.2, 46.8, 4.4], AT: [14.4, 47.5, 4], IT: [12.4, 43], PL: [19.3, 52.1], CZ: [15.3, 49.8, 4], SK: [19.5, 48.7, 4.4], HU: [19.3, 47.1, 4], RO: [24.9, 45.8], BG: [25.2, 42.7, 4], GR: [22, 39.4], HR: [16.4, 45.5, 5], SI: [14.8, 46.1, 5.4], RS: [20.8, 44.1, 4.4],
  UA: [31, 49.2], BY: [28, 53.4], LT: [23.9, 55.3, 4], LV: [25.3, 56.9, 4], EE: [25.8, 58.7, 4], IS: [-18.6, 64.9], LU: [6.1, 49.75, 6.4] };

const over = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const volgordes = (r) => (r.length < 2 ? [r] : r.flatMap((x, i) => volgordes(r.filter((_, j) => j !== i)).map((v) => [x, ...v])));
/** Voor elk label een plek naast zijn stip. De volgorde maakt uit wie de beste plek krijgt, dus we proberen ze allemaal (bij veel steden één). */
function schik(steden, breed, hoog, bezet) {
  const zet = (rij) => {
    const vol = [...bezet], plek = new Map(); let totaal = 0;
    for (const s of rij) {
      const { w, h } = s; let best = null;
      for (const af of [22, 38, 58, 84]) for (let i = 0; i < 12; i++) {
        const hoek = (i * Math.PI) / 6, x = Math.max(6, Math.min(breed - w - 6, s.x + Math.cos(hoek) * (af + w / 2) - w / 2)), y = Math.max(6, Math.min(hoog - h - 6, s.y + Math.sin(hoek) * (af + h / 2) - h / 2)), vak = { x: x - 3, y: y - 3, w: w + 6, h: h + 6 };
        const straf = vol.reduce((t, v) => t + over(vak, v), 0) * 10 + af; if (!best || straf < best.straf) best = { straf, vak, x, y };
      }
      vol.push(best.vak); plek.set(s, best); totaal += best.straf;
    }
    return { totaal, plek };
  };
  return (steden.length > 5 ? [steden] : volgordes(steden)).map(zet).reduce((a, b) => (b.totaal < a.totaal ? b : a)).plek;
}

/** De plekken per stad, met de maat van het label. Wat geen bekende plek heeft, valt weg. */
function perStad(plekken, { waar, klein, breed }) {
  const steden = new Map();
  plekken.forEach((p, nr) => {
    const at = CITIES[p.kaart]; if (!at) return;
    const [plaats, bedrijf] = waar(p), s = steden.get(plaats) ?? steden.set(plaats, { plaats, vx: naarX(at[0]), vy: naarY(at[1]), wat: [], alle: [] }).get(plaats);
    s.alle.push(nr);
    if (!klein || !s.wat.some((w) => w.soort === p.soort && w.werkt === p.werkt)) s.wat.push({ ...p, nr, bedrijf: bedrijf ?? "" });
  });
  return [...steden.values()].map((s) => {
    // Elke badge met zijn plek in het label: naast elkaar op de kleine kaart, anders onder elkaar met het bedrijf erachter.
    let rechts = 10;
    s.badges = s.wat.map((p, i) => { const lang = rolNaam(p).length * 6.9 + 16, x = klein ? rechts : 10; rechts += lang + 5; return { p, breed: lang, x, y: klein ? 26 : 27 + i * 26, ernaast: klein ? "" : p.werkt ? kort(p.bedrijf, 18) : "Reageert niet" }; });
    s.w = Math.min(breed - 12, Math.max(s.plaats.length * 8 + 20, ...s.badges.map((b) => b.x + b.breed + (b.ernaast ? 7 + b.ernaast.length * 6.7 : 0) + 10))); s.h = klein ? 54 : 31 + s.badges.length * 26;
    s.stuk = s.wat.some((p) => !p.werkt); return s;
  });
}

export const opKaart = (plekken) => plekken.some((p) => CITIES[p.kaart]);

/**
 * Zet de kaart in `el`. `stand` onthoudt waar je keek ({ x, y, zoom } zodra je zelf schoof of zoomde), ook als het scherm opnieuw
 * getekend wordt. `klein` is de lage kaart boven de lijst; `groot` opent hem schermvullend en ontbreekt als hij dat al is.
 */
export function cloudKaart(el, plekken, { api, waar, esc, land, klein = false, stand, groot }) {
  el.innerHTML = `<div class="kaart-vlak ck${klein ? " ck-klein" : ""}"><canvas tabindex="0" role="application" aria-label="Kaart van Europa met de plekken van je cloud. Schuiven kan met de pijltjes, in- en uitzoomen met plus en min."></canvas><svg class="ct ck-laag" role="group" aria-label="De plekken op de kaart"></svg>
    <p class="kaart-bron" hidden>Plaatsnamen: <a href="https://www.geonames.org" target="_blank" rel="noopener noreferrer">GeoNames</a></p><div class="kaart-zoom" data-geen-icoon><button type="button" data-alles aria-label="Alles in beeld" hidden>${icoon("terugdraai")}</button>${groot ? `<button type="button" data-groot aria-label="Kaart schermvullend">${icoon("vergroot")}</button>` : ""}<button type="button" class="icoonknop" data-zoom="1" aria-label="Inzoomen">${icoon("plus")}</button><button type="button" class="icoonknop" data-zoom="-1" aria-label="Uitzoomen"><span aria-hidden="true">−</span></button></div></div>`;
  const vlak = el.firstElementChild, doek = vlak.querySelector("canvas"), laag = vlak.querySelector(".ck-laag"), knoppen = vlak.querySelector(".kaart-zoom"), alles = vlak.querySelector("[data-alles]"), bron = vlak.querySelector(".kaart-bron");
  let steden = [], hoofd = null, letter = "", vers = true, plaatsen = [], beurt = 0;

  const k = landkaart(vlak, doek, {
    kleuren: () => KLEUR, fijn: 6, minZoom: () => 2, maxZoom: 11, actief: () => vlak.isConnected && vlak.clientWidth > 0,
    wiel: (e) => !klein || e.ctrlKey, // boven de lijst blijft het wieltje om te scrollen
    bewogen: () => { stand.zelf = true; alles.hidden = false; vlak.classList.add("ck-vrij"); },
    inRust: () => { vers = true; Object.assign(stand, { x: k.st.x, y: k.st.y, zoom: k.st.zoom }); k.teken(); void haalPlaatsen(); },
    naar: () => { const m = [k.st.breed / 2, k.st.hoog / 2], ver = (s) => Math.hypot(s.x - m[0], s.y - m[1]), s = steden.filter((x) => x.zicht).sort((a, b) => ver(a) - ver(b))[0]; return s ? [s.x, s.y] : null; },
    erop: (g) => { plaats(); namen(g); },
  });

  /** Alles in beeld, met ruimte voor de labels eromheen. */
  function passend() {
    const xs = steden.map((s) => s.vx), ys = steden.map((s) => s.vy), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], { breed, hoog } = k.st;
    const zoom = Math.min(5.2, Math.log2(Math.min(Math.max(80, breed - 160) / Math.max(x1 - x0, 1e-9), Math.max(80, hoog - (klein ? 120 : 190)) / Math.max(y1 - y0, 1e-9)) / TEGEL));
    k.zet((x0 + x1) / 2, (y0 + y1) / 2, zoom);
  }

  function bouw() {
    steden = perStad(plekken, { waar, klein, breed: k.st.breed }); hoofd = steden.find((s) => s.wat.some((p) => p.soort === "hoofd")) ?? steden[0]; letter = getComputedStyle(vlak).fontFamily; vers = true;
    laag.innerHTML = `${steden.map((s) => (s === hoofd ? "" : `<path class="ct-lijn ct-spoor" data-spoor/>`)).join("")}${steden.map(() => `<path class="ct-draad"/>`).join("")}${steden.map((s) => `<circle r="7" class="ck-stip ${s.stuk ? "ct-rood" : "ct-geel"}"/>`).join("")}${steden.map((s) => {
      const zeg = [s.plaats, ...s.wat.map((p) => [rolNaam(p), p.bedrijf, p.werkt ? "" : "Reageert niet"].filter(Boolean).join(" · "))].join(", ");
      return `<g data-stad><g role="button" tabindex="0" class="ct-ding${s.stuk ? " ct-stuk" : ""}" data-meer="${s.alle.join()}" aria-label="${esc(zeg)}"><rect width="${s.w}" height="${s.h}" rx="10" class="ct-label"/><text x="10" y="18" class="ct-stad">${esc(kort(s.plaats, 40))}</text>${s.badges.map((b) => (b.ernaast ? `<text x="${b.x + b.breed + 7}" y="${b.y + 14.5}" class="ct-rol">${esc(b.ernaast)}</text>` : "")).join("")}</g>
        ${s.badges.map((b) => `<g role="button" tabindex="0" class="ct-pil${b.p.werkt ? "" : " ct-pil-uit"}" data-rol="${b.p.soort}" aria-label="Uitleg over de rol ${rolNaam(b.p)}" transform="translate(${b.x} ${b.y})"><rect y="-3" width="${b.breed}" height="26" class="ct-raak"/><rect width="${b.breed}" height="20" rx="10" class="ct-r-${b.p.soort}"/><text x="${b.breed / 2}" y="14.5" class="ct-r-${b.p.soort}">${rolNaam(b.p)}</text></g>`).join("")}</g>`;
    }).join("")}`;
    const spoor = [...laag.querySelectorAll("[data-spoor]")], draad = laag.querySelectorAll(".ct-draad"), stip = laag.querySelectorAll(".ck-stip"), label = laag.querySelectorAll("[data-stad]");
    steden.forEach((s, i) => { s.el = { spoor: s === hoofd ? null : spoor.shift(), draad: draad[i], stip: stip[i], label: label[i] }; });
  }

  /** Alles op zijn plek. Tijdens het schuiven blijft een label naast zijn stip hangen; staat de kaart stil, dan schikken ze opnieuw. */
  function plaats() {
    const { breed, hoog } = k.st;
    for (const s of steden) { [s.x, s.y] = k.scherm(s.vx, s.vy); s.zicht = s.x > 0 && s.y > 0 && s.x < breed && s.y < hoog; }
    const zicht = steden.filter((s) => s.zicht);
    if (vers || zicht.some((s) => !s.af)) {
      vers = false; const vakken = [...steden.map((s) => ({ x: s.x - 9, y: s.y - 9, w: 18, h: 18 })), { x: knoppen.offsetLeft - 4, y: knoppen.offsetTop - 4, w: knoppen.offsetWidth + 12, h: knoppen.offsetHeight + 12 }];
      if (zicht.length) for (const [s, p] of schik(zicht, breed, hoog, vakken)) s.af = [p.x - s.x, p.y - s.y];
    }
    for (const s of steden) {
      const { spoor, draad, stip, label } = s.el; spoor?.setAttribute("d", `M${hoofd.x} ${hoofd.y}L${s.x} ${s.y}`); stip.setAttribute("cx", s.x); stip.setAttribute("cy", s.y);
      label.style.display = draad.style.display = s.zicht ? "" : "none"; if (!s.zicht) continue;
      const x = s.x + s.af[0], y = s.y + s.af[1]; label.setAttribute("transform", `translate(${x} ${y})`);
      draad.setAttribute("d", `M${s.x} ${s.y}L${Math.max(x + 10, Math.min(x + s.w - 10, s.x))} ${Math.max(y + 6, Math.min(y + s.h - 6, s.y))}`);
    }
  }
  /** Dichtbij ook de namen van steden, van je eigen cloud. */
  async function haalPlaatsen() {
    const nr = ++beurt; if (k.st.zoom < 5) { plaatsen = []; bron.hidden = true; return; }
    const b = k.blok(), gebied = [naarLon(b.x0), naarLat(b.y1), naarLon(b.x1), naarLat(b.y0)].map((n) => n.toFixed(4)).join(",");
    try { const rijen = await api(`/api/kaart/plaatsen?gebied=${gebied}`); if (nr !== beurt) return; plaatsen = rijen.map((n) => ({ naam: n.naam, x: naarX(n.lon), y: naarY(n.lat) })); bron.hidden = !plaatsen.length; k.teken(); } catch { /* zonder namen kan ook */ }
  }
  /** Landnamen, waar geen label of stip staat. */
  function namen(g) {
    const vol = steden.filter((s) => s.zicht).flatMap((s) => [{ x: s.x + s.af[0], y: s.y + s.af[1], w: s.w, h: s.h }, { x: s.x - 9, y: s.y - 9, w: 18, h: 18 }]);
    for (const el of [knoppen, bron]) vol.push({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    g.font = `600 12px ${letter}`; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 3; g.strokeStyle = KLEUR.land; g.fillStyle = "#06291d";
    for (const [cc, [lon, lat, vanaf = 3]] of Object.entries(LANDEN)) {
      if (k.st.zoom < vanaf) continue;
      const naam = land(cc), [x, y] = k.scherm(naarX(lon), naarY(lat)), w = g.measureText(naam).width, vak = { x: x - w / 2 - 3, y: y - 9, w: w + 6, h: 18 };
      if (vak.x < 0 || vak.y < 0 || vak.x + vak.w > k.st.breed || y + 9 > k.st.hoog || vol.some((v) => over(vak, v))) continue;
      vol.push(vak); g.strokeText(naam, x, y); g.fillText(naam, x, y);
    }
    g.font = `500 12px ${letter}`; g.textAlign = "left"; g.fillStyle = "#0a3d2c";
    for (const n of plaatsen) {
      const [x, y] = k.scherm(n.x, n.y), vak = { x: x - 4, y: y - 9, w: g.measureText(n.naam).width + 13, h: 18 };
      if (x < 4 || y < 9 || vak.x + vak.w > k.st.breed || y + 9 > k.st.hoog || vol.some((v) => over(vak, v))) continue;
      vol.push(vak); g.beginPath(); g.arc(x, y, 2.2, 0, 7); g.fill(); g.strokeText(n.naam, x + 6, y); g.fillText(n.naam, x + 6, y);
    }
  }

  alles.onclick = () => { delete stand.zelf; alles.hidden = true; vlak.classList.remove("ck-vrij"); passend(); };
  if (groot) vlak.querySelector("[data-groot]").onclick = groot;
  new ResizeObserver(() => {
    if (!vlak.clientWidth) return;
    k.meet(); bouw();
    if (stand.zelf) { alles.hidden = false; vlak.classList.add("ck-vrij"); k.zet(stand.x, stand.y, stand.zoom); } else passend();
    k.teken(); k.haal("wereld").then(k.teken).catch(() => {}); // zonder landkaart blijven de plekken staan
  }).observe(vlak);
}
