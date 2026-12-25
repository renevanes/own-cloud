import { tijd } from "/shared/weergave.js";
import { afstandTekst, dagKort, duurTekst, maakBasis } from "/shared/persoonlijk.js";
import { cijfers, leesGpx, lijn, maakGpx, maakZeef } from "./mijn-routes/route.js";

const SOORT = { wandelen: "Wandelen", hardlopen: "Hardlopen", fietsen: "Fietsen", auto: "Auto", anders: "Anders" }, BEWAARD = "eigen-route-opname";

/** Routes opnemen, uit GPX halen en terugkijken (src/persoonlijk/eenvoudig.ts). Rekenen gebeurt in mijn-routes/route.js. */
function maakRoutes({ root, api, esc, melding }) {
  const b = maakBasis({ root, esc }), API = "/api/mijn-routes/routes"; let items = [], opname = null;
  const snelheid = (ms) => `${(ms * 3.6).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} km/u`, tekening = (d) => (d ? `<svg class="ps-lijn" viewBox="0 0 300 180" role="img" aria-label="De vorm van de route"><path d="${esc(d)}"/></svg>` : "");
  const blok = (c) => `<dl class="ps-cijfers"><div><dt>Afstand</dt><dd>${afstandTekst(c.meter)}</dd></div><div><dt>Tijd</dt><dd>${duurTekst(c.duur)}</dd></div>${c.beweegt ? `<div><dt>Gemiddeld</dt><dd>${snelheid(c.meter / (c.beweegt / 1000))}</dd></div>` : ""}${c.top ? `<div><dt>Snelst</dt><dd>${snelheid(c.top)}</dd></div>` : ""}${c.stijgt >= 10 ? `<div><dt>Omhoog</dt><dd>${Math.round(c.stijgt)} m</dd></div>` : ""}</dl>`;

  function teken() {
    if (opname) return tekenOpname();
    const los = bewaard();
    b.teken(`${b.kop("Mijn routes", { doe: "gpx", icoon: "upload", naam: "GPX-bestand toevoegen" }, { doe: "start", icoon: "speel", naam: "Route opnemen", vol: true })}
      ${los ? `<section class="ps-kaart"><p>Er staat nog een opname van ${esc(dagKort(los.punten[0][3]))} klaar, van ${afstandTekst(cijfers(los.punten).meter)}.</p><div class="row-actions">${b.knop({ doe: "verder", icoon: "speel", tekst: "Verdergaan", vol: true })}${b.knop({ doe: "redden", icoon: "bewaar", tekst: "Bewaren" })}${b.knop({ doe: "gooi", icoon: "prullenbak", tekst: "Weggooien" })}</div></section>` : ""}
      ${b.bladen(items, (r) => b.rij({ id: r.id, icoon: "kaart", titel: r.naam, sub: esc(`${dagKort(r.begin)} · ${SOORT[r.soort] ?? ""} · ${duurTekst(r.duur)}`), rechts: afstandTekst(r.meter) }), { leeg: b.leeg("kaart", "Nog geen routes. Neem er een op, of kies een GPX-bestand uit een andere app.") })}
      <input type="file" accept=".gpx,application/gpx+xml" multiple hidden>`,
    { open, start: () => start([]), gpx: () => b.vak.querySelector("input[type=file]").click(), verder: () => start(los.punten), redden: () => bewaarOpname(los.punten), gooi: () => { localStorage.removeItem(BEWAARD); teken(); melding("Opname weggegooid."); }, _opnieuw: teken });
    b.vak.querySelector("input[type=file]").onchange = (e) => bestanden([...e.target.files]);
  }
  async function laad() { items = (await api(API)).items; if (!opname) teken(); }

  // ───────── Opnemen ─────────
  const bewaard = () => { try { const o = JSON.parse(localStorage.getItem(BEWAARD)); return o?.punten?.length > 1 ? o : null; } catch { return null; } };
  function tekenOpname() {
    const c = cijfers(opname.punten);
    b.teken(`${b.kop("Route opnemen")}<section class="ps-kaart"><p class="ps-groot">${afstandTekst(c.meter)}</p>${tekening(lijn(opname.punten))}${blok({ ...c, duur: Date.now() - opname.begin })}<p class="muted">${opname.fout ? esc(opname.fout) : "Laat dit scherm open. Met het scherm uit stopt de opname."}</p><div class="row-actions">${b.knop({ doe: "stop", icoon: "stop", tekst: "Stoppen en bewaren", vol: true })}</div></section>`,
      { stop: async () => { const p = opname.punten; stop(); await bewaarOpname(p); } });
  }
  function start(punten) {
    if (!navigator.geolocation) return melding("Dit toestel kan je plek niet bepalen.");
    const zeef = maakZeef(); let getekend = 0;
    opname = { punten: [...punten], begin: punten[0]?.[3] ?? Date.now(), fout: "" };
    opname.volg = navigator.geolocation.watchPosition((p) => {
      const n = zeef(p.coords.latitude, p.coords.longitude, p.coords.altitude, p.timestamp, p.coords.accuracy, p.coords.speed); if (!opname) return; opname.fout = "";
      if (n) { opname.punten.push(n); if (opname.punten.length % 5 === 0) try { localStorage.setItem(BEWAARD, JSON.stringify({ punten: opname.punten })); } catch { /* vol: dan alleen in het geheugen */ } }
      if (Date.now() - getekend > 2000 && !root.hidden) { getekend = Date.now(); tekenOpname(); }
    }, (e) => { if (!opname) return; opname.fout = e.code === 1 ? "Je toestel geeft je plek niet door. Sta locatie toe voor deze app of website." : "Je plek is nu niet te bepalen. We proberen het opnieuw."; tekenOpname(); }, { enableHighAccuracy: true, maximumAge: 0 });
    navigator.wakeLock?.request("screen").then((s) => { if (opname) opname.scherm = s; else s.release(); }).catch(() => {});
    tekenOpname();
  }
  function stop() { navigator.geolocation.clearWatch(opname.volg); opname.scherm?.release().catch(() => {}); if (opname.punten.length > 1) try { localStorage.setItem(BEWAARD, JSON.stringify({ punten: opname.punten })); } catch { /* staat nog in het geheugen */ } opname = null; }
  async function bewaarOpname(punten) {
    if (punten.length < 2) { localStorage.removeItem(BEWAARD); teken(); return melding("Er is niets opgenomen: je bent nog niet van je plek geweest."); }
    try { const r = await maak("", punten, "wandelen"); localStorage.removeItem(BEWAARD); await laad(); open(r.id); } catch (e) { teken(); melding(e.message); }
  }

  const rond = (p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6, p[2] === null ? null : Math.round(p[2] * 10) / 10, p[3]];
  function maak(naam, punten, soort) { const p = punten.map(rond), c = cijfers(p); return api(API, { method: "POST", body: { naam: (naam || `Route van ${dagKort(c.begin)}`).slice(0, 120), soort, ...c, lijn: lijn(p), punten: p } }); }
  async function bestanden(lijst) {
    let n = 0, dubbel = 0;
    for (const f of lijst) try {
      const g = leesGpx(await f.text()); if (g.punten.length < 2) throw new Error("In dit bestand staat geen route.");
      if (!g.gepland && items.some((r) => Math.abs(r.begin - g.punten[0][3]) < 60_000)) { dubbel++; continue; }
      await maak(g.naam, g.punten, "wandelen"); n++;
    } catch (e) { melding(`${f.name}: ${e.message}`); }
    await laad(); if (n) melding(n === 1 ? "Route toegevoegd." : `${n} routes toegevoegd.`); else if (dubbel) melding("Deze route had je al.");
  }

  async function open(id) {
    const r = items.find((x) => x.id === id); if (!r) return;
    b.venster({ titel: esc(r.naam), weg: async () => { await api(`${API}/${id}`, { method: "DELETE" }); await laad(); }, tekst: "Opslaan",
      html: `<p class="muted">${esc(dagKort(r.begin))} ${tijd(r.begin)}</p>${tekening(r.lijn)}${blok(r)}<div class="row"><label>Naam<input name="naam" required maxlength="120" value="${esc(r.naam)}"></label><label>Soort<select name="soort">${Object.entries(SOORT).map(([k, n]) => `<option value="${k}" ${k === r.soort ? "selected" : ""}>${n}</option>`).join("")}</select></label></div><div class="row-actions">${b.knop({ doe: "gpx", icoon: "download", tekst: "GPX-bestand" })}</div>`,
      doen: { gpx: async () => { const { punten } = await api(`${API}/${id}/punten`), a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([maakGpx(r.naam, punten)], { type: "application/gpx+xml" })); a.download = `${r.naam.replace(/[\\/:*?"<>|]/g, " ")}.gpx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000); } },
      bewaar: async (f) => { if (f.naam.value !== r.naam || f.soort.value !== r.soort) { await api(`${API}/${id}`, { method: "PATCH", body: { naam: f.naam.value, soort: f.soort.value } }); await laad(); } } });
  }
  return { show: async () => { try { await laad(); } catch (e) { if (!opname) b.fout("Mijn routes", e); } }, ververs: laad };
}
export const onderdeel = { maak: maakRoutes };
