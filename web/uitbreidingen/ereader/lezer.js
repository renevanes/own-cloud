import { icoon } from "/shared/iconen.js";
import { keus } from "/shared/deelscherm.js";
import { voorlezer } from "/shared/voorlezen.js";
import { bladen } from "./bladen.js";
import { zinnen } from "./epub.js";
import { schermHoogte } from "/shared/schermhoogte.js";

const LETTERS = "ereaderLetters", STANDAARD = { grootte: 19, regel: 1.55, letter: "serif", kleur: "app", tempo: 1 };
const lees = () => { try { return { ...STANDAARD, ...JSON.parse(localStorage.getItem(LETTERS) ?? "{}") }; } catch { return { ...STANDAARD }; } };

/** Het open boek: bladeren, inhoud, zoeken, markeren en voorlezen. `o`: boek (epub), gegevens (van de server), bewaar(plek), merk(...), sluit(). */
export function lezer({ esc, melding, ds }, o) {
  const { boek, gegevens } = o, el = document.createElement("div"), stem = voorlezer(); let keuze = lees(), i = -1, bezig = 0, plek = 0, merken = gegevens.merken ?? [], wacht, dicht = false, zin = null, gevonden = null;
  el.className = "boek"; el.innerHTML = `<header class="boek-balk"><button type="button" class="ghost icoonknop" data-doe="dicht" aria-label="Boek sluiten">${icoon("links")}</button><b class="grow">${esc(gegevens.titel)}</b>
      <button type="button" class="ghost icoonknop" data-doe="zoek" aria-label="Zoeken in het boek">${icoon("zoek")}</button><button type="button" class="ghost icoonknop" data-doe="bladwijzer" aria-label="Bladwijzer">${icoon("bladwijzer")}</button><button type="button" class="ghost icoonknop" data-doe="inhoud" aria-label="Inhoud en markeringen">${icoon("opsomming")}</button><button type="button" class="ghost icoonknop" data-doe="letters" aria-label="Letters en kleur">${icoon("opmaak")}</button></header>
    <div class="boek-vak" tabindex="0"></div>
    <div class="boek-kies" hidden><button type="button" data-doe="markeer">${icoon("palet")}Markeren</button><button type="button" data-doe="notitie">${icoon("notitie")}Notitie</button>${stem.kan ? `<button type="button" data-doe="vanaf">${icoon("voorlezen")}Voorlezen</button>` : ""}</div>
    <footer class="boek-balk"><button type="button" class="ghost icoonknop boek-stem" data-doe="stem" aria-label="Voorlezen" ${stem.kan ? "" : "hidden"}>${icoon("voorlezen")}</button><label class="grow"><span class="sr">Plek in het boek</span><input type="range" name="deel" min="0" max="1000"></label><small></small><button type="button" class="ghost icoonknop" data-doe="stopstem" aria-label="Stoppen met voorlezen" hidden>${icoon("sluit")}</button></footer>`;
  const $ = (s) => el.querySelector(s), vak = $(".boek-vak"), b = bladen(vak), schuif = $("[name=deel]");
  const kleuren = globalThis.CSS?.highlights;
  const kleur = (naam, bereiken) => { if (!kleuren) return; const l = bereiken.filter(Boolean); if (l.length) kleuren.set(naam, new Highlight(...l)); else kleuren.delete(naam); };
  const deel = () => boek.deel(i, b.lengte() ? Math.min(1, plek / b.lengte()) : 0);
  const klaar = () => i === boek.aantal - 1 && b.blad() === b.aantal() - 1;

  // ───────── Tonen ─────────
  function opmaak() { el.dataset.kleur = keuze.kleur; el.dataset.letter = keuze.letter; el.style.setProperty("--letter", `${keuze.grootte}px`); el.style.setProperty("--regel", keuze.regel); }
  function verf() {
    kleur("boek-merk", merken.filter((m) => m.hoofdstuk === i && m.tot > m.van).map((m) => b.bereik(m.van, m.tot)));
    kleur("boek-zin", zin && zin.hoofdstuk === i ? [b.bereik(zin.van, zin.tot)] : []); kleur("boek-vond", gevonden?.hoofdstuk === i ? [b.bereik(gevonden.van, gevonden.tot)] : []);
  }
  const hier = () => merken.find((m) => m.hoofdstuk === i && m.van === m.tot && b.bladBij(m.van) === b.blad());
  function stand() {
    const d = klaar() ? 1 : deel(); if (document.activeElement !== schuif) schuif.value = Math.round(d * 1000);
    const over = b.aantal() - 1 - b.blad(); $("footer small").textContent = `${Math.round(d * 100)}%${over ? ` · nog ${over}` : ""}`;
    const k = $('[data-doe="bladwijzer"]'); k.setAttribute("aria-pressed", !!hier()); knoppen();
  }
  function knoppen() { const s = $(".boek-stem"), leest = stem.leest() && !!zin; s.innerHTML = icoon(leest ? "pauze" : "voorlezen"); s.setAttribute("aria-label", leest ? "Voorlezen pauzeren" : "Voorlezen"); $('[data-doe="stopstem"]').hidden = !zin; }
  function bewaar(meteen) { clearTimeout(wacht); const p = { hoofdstuk: i, teken: plek, deel: klaar() ? 1 : deel(), klaar: klaar(), op: Date.now() }; const doe = () => { wacht = null; o.bewaar(p); }; if (meteen) doe(); else wacht = setTimeout(doe, 1200); }
  function naarBlad(n, glijden) { b.ga(n, glijden); plek = b.teken(); stand(); bewaar(); }
  /** Een hoofdstuk openen op een teken, een ankerpunt of het einde. */
  async function open(n, bij = 0) {
    const mij = ++bezig; if (n < 0 || n >= boek.aantal) return false;
    if (n !== i) {
      const nieuw = await boek.hoofdstuk(n), beelden = [...nieuw.querySelectorAll("img")]; if (mij !== bezig || dicht) return false;
      const laden = Promise.all(beelden.map(async (x) => { try { const u = await boek.plaatje(x.dataset.beeld); if (!u) return x.remove(); x.src = u; await x.decode(); } catch { x.remove(); } }));
      await Promise.race([Promise.all([laden, document.fonts?.ready]), new Promise((r) => setTimeout(r, 2500))]); if (mij !== bezig || dicht) return false;
      i = n; b.zet(nieuw); laden.then(() => { if (i === n && !dicht) opnieuw(); });
    }
    const doel = typeof bij === "string" ? [...b.tekst.querySelectorAll("[data-id]")].find((x) => x.dataset.id === bij) : null;
    b.ga(bij === Infinity ? b.aantal() - 1 : doel ? b.bladVanDeel(doel) : typeof bij === "number" ? b.bladBij(bij) : 0);
    plek = typeof bij === "number" && bij !== Infinity ? bij : b.teken(); verf(); stand(); return true;
  }
  /** Andere letters of een ander formaat: op dezelfde zin blijven. */
  function opnieuw() { if (i < 0) return; b.meet(); b.ga(b.bladBij(plek)); verf(); stand(); }
  async function blader(kant) {
    kies(false); if (kant > 0) { if (b.blad() < b.aantal() - 1) naarBlad(b.blad() + 1, true); else if (await open(i + 1)) bewaar(); else melding("Dit was het einde van het boek.", null, 2500); }
    else if (b.blad() > 0) naarBlad(b.blad() - 1, true); else if (await open(i - 1, Infinity)) bewaar();
  }

  // ───────── Bedienen ─────────
  let vinger = null;
  const gekozen = () => { const s = getSelection(); return s.rangeCount && !s.isCollapsed && vak.contains(s.anchorNode) && vak.contains(s.focusNode) ? s.getRangeAt(0) : null; };
  const kies = (aan) => { $(".boek-kies").hidden = !aan; };
  const opSelectie = () => { if (!dicht) kies(!!gekozen()); };
  document.addEventListener("selectionchange", opSelectie);
  vak.addEventListener("touchstart", (e) => { vinger = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, op: Date.now() } : null; }, { passive: true });
  vak.addEventListener("touchend", (e) => { const v = vinger; vinger = null; if (!v || gekozen()) return; const x = e.changedTouches[0].clientX - v.x, y = e.changedTouches[0].clientY - v.y; if (Math.abs(x) > 45 && Math.abs(x) > 1.5 * Math.abs(y) && Date.now() - v.op < 900) { e.preventDefault(); blader(x < 0 ? 1 : -1); } });
  vak.addEventListener("click", (e) => {
    const a = e.target.closest("a"); if (a?.dataset.hoofdstuk) { e.preventDefault(); terug.push({ hoofdstuk: i, teken: plek }); open(Number(a.dataset.hoofdstuk), a.dataset.anker || 0).then(() => bewaar()); melding("Naar een andere plek in het boek.", () => { const t = terug.pop(); if (t) open(t.hoofdstuk, t.teken); }); return; }
    if (a || gekozen()) return;
    const r = vak.getBoundingClientRect(), x = (e.clientX - r.left) / r.width; if (x < 0.28) blader(-1); else if (x > 0.72) blader(1); else el.classList.toggle("vol");
  });
  const terug = [];
  const toets = (e) => { if (dicht || document.querySelector("dialog:modal") || e.target.matches?.("input, textarea, select")) return; const k = { ArrowRight: 1, PageDown: 1, " ": 1, ArrowLeft: -1, PageUp: -1 }[e.key]; if (k) { e.preventDefault(); blader(k); } };
  addEventListener("keydown", toets);
  schuif.addEventListener("change", async () => { const p = boek.bij(schuif.value / 1000); if (await open(p.hoofdstuk)) { const n = Math.min(b.aantal() - 1, Math.floor(p.binnen * b.aantal())); schuif.blur(); naarBlad(n); } });

  // ───────── Markeren ─────────
  async function merk(notitie = "") { const r = gekozen(); if (!r) return; const van = b.tekenVan(r.startContainer, r.startOffset), tekst = r.toString().replace(/\s+/g, " ").trim().slice(0, 2000), tot = van + r.toString().length; getSelection().removeAllRanges(); merken = await o.merk({ hoofdstuk: i, van, tot, tekst, notitie }); verf(); }
  const naamVan = (h) => [...boek.inhoud].reverse().find((x) => x.hoofdstuk <= h)?.titel ?? `Deel ${h + 1}`;
  function inhoud(soort = "inhoud", blad = 0) {
    const regels = soort === "inhoud" ? (boek.inhoud.length ? boek.inhoud : Array.from({ length: boek.aantal }, (_, h) => ({ titel: `Deel ${h + 1}`, hoofdstuk: h, anker: "", diep: 0 }))).map((x, n) => ({ ...x, n })) : merken, N = innerWidth <= 900 ? Math.max(5, Math.floor((schermHoogte() - 260) / 58)) : 10;
    if (soort === "inhoud" && blad === null) blad = Math.floor(Math.max(0, regels.findLastIndex((x) => x.hoofdstuk <= i)) / N); const max = Math.max(1, Math.ceil(regels.length / N)), deze = regels.slice(blad * N, (blad + 1) * N);
    const nu = regels.findLast?.((x) => x.hoofdstuk <= i);
    const f = ds.venster(`<div class="ds-chips" data-geen-icoon><button type="button" data-soort="inhoud" aria-pressed="${soort === "inhoud"}">Inhoud</button><button type="button" data-soort="merken" aria-pressed="${soort !== "inhoud"}">Markeringen${merken.length ? ` (${merken.length})` : ""}</button></div>
      <ul class="file-list boek-inhoud">${deze.map((x) => (soort === "inhoud" ? `<li><button type="button" class="file-row" data-naar="${x.n}" style="padding-left:${4 + x.diep * 16}px" ${x === nu ? 'aria-current="true"' : ""}><span class="grow"><b>${esc(x.titel)}</b></span></button></li>` : `<li><button type="button" class="file-row" data-merk="${x.id}"><span class="grow"><b>${esc(x.tekst || "Bladwijzer")}</b><small>${esc(x.notitie || naamVan(x.hoofdstuk))}</small></span></button><button type="button" class="ghost icoonknop" data-weg="${x.id}" aria-label="Weghalen">${icoon("prullenbak")}</button></li>`)).join("") || '<li class="files-empty">Houd je vinger op een woord om iets te markeren.</li>'}</ul>
      ${max < 2 ? "" : `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${blad < max - 1 ? "" : "disabled"}>Volgende</button></div>`}`);
    f.onclick = async (e) => {
      const d = e.target.closest("button")?.dataset; if (!d) return;
      if (d.soort) inhoud(d.soort, d.soort === "inhoud" ? null : 0); else if (d.blad) inhoud(soort, blad + Number(d.blad));
      else if (d.naar) { const x = regels[Number(d.naar)]; ds.dlg.close(); await open(x.hoofdstuk, x.anker || 0); bewaar(); }
      else if (d.merk) { const m = merken.find((x) => x.id === Number(d.merk)); ds.dlg.close(); await open(m.hoofdstuk, m.van); bewaar(); }
      else if (d.weg) try { merken = await o.merkWeg(Number(d.weg)); verf(); stand(); inhoud(soort, Math.min(blad, Math.max(0, Math.ceil(merken.length / N) - 1))); } catch (err) { melding(err.message); }
    };
  }
  function zoek() {
    let beurt = 0, timer; const f = ds.venster(`<h3>Zoeken in het boek</h3><input type="search" name="woord" aria-label="Zoeken in het boek" autofocus><ul class="file-list boek-inhoud"></ul>`), uit = f.querySelector("ul");
    f.elements.woord.oninput = () => { clearTimeout(timer); timer = setTimeout(async () => {
      const mij = ++beurt, w = f.elements.woord.value.trim(), plat = (t) => t.toLowerCase(), max = innerWidth <= 900 ? Math.max(4, Math.floor((schermHoogte() - 260) / 62)) : 12, l = []; if (w.length < 2) { uit.innerHTML = ""; return; }
      for (let h = 0; h < boek.aantal && l.length < max; h++) { const t = await boek.tekst(h), p = plat(t), z = plat(w); if (mij !== beurt || p.length !== t.length) { if (mij !== beurt) return; continue; } for (let at = p.indexOf(z); at >= 0 && l.length < max; at = p.indexOf(z, at + z.length)) l.push({ hoofdstuk: h, van: at, tot: at + z.length, voor: t.slice(Math.max(0, at - 30), at), woord: t.slice(at, at + z.length), na: t.slice(at + z.length, at + z.length + 60) }); }
      if (mij !== beurt) return; uit.innerHTML = l.map((x, n) => `<li><button type="button" class="file-row" data-n="${n}"><span class="grow"><b class="boek-vond">${esc(x.voor)}<mark>${esc(x.woord)}</mark>${esc(x.na)}</b><small>${esc(naamVan(x.hoofdstuk))}</small></span></button></li>`).join("") + (l.length === max ? '<li class="muted">Er kunnen er meer zijn. Zoek op meer woorden om preciezer te zoeken.</li>' : "") || '<li class="files-empty">Niets gevonden.</li>';
      uit.onclick = async (e) => { const d = e.target.closest("[data-n]"); if (!d) return; gevonden = l[d.dataset.n]; ds.dlg.close(); await open(gevonden.hoofdstuk, gevonden.van); bewaar(); };
    }, 300); };
  }
  function letters() {
    const f = ds.venster(`<h3>Letters en kleur</h3><div class="row boek-maat"><span class="grow">Grootte</span><button type="button" class="ghost" data-maat="-1" aria-label="Kleiner">A−</button><button type="button" class="ghost" data-maat="1" aria-label="Groter">A+</button></div>
      <div class="row">${keus("letter", "Letter", [["serif", "Boekletter"], ["sans", "Gewone letter"]], keuze.letter)}${keus("regel", "Regels", [[1.35, "Dicht op elkaar"], [1.55, "Gewoon"], [1.85, "Ruim"]], keuze.regel)}</div>
      <div class="row">${keus("kleur", "Kleur", [["app", "Zoals de app"], ["wit", "Wit"], ["sepia", "Sepia"], ["nacht", "Nacht"]], keuze.kleur)}${keus("tempo", "Tempo van voorlezen", [0.8, 1, 1.2, 1.4, 1.7, 2].map((n) => [n, `${String(n).replace(".", ",")}×`]), keuze.tempo)}</div>`);
    const zet = (nieuw) => { keuze = { ...keuze, ...nieuw }; localStorage.setItem(LETTERS, JSON.stringify(keuze)); opmaak(); requestAnimationFrame(opnieuw); };
    f.onclick = (e) => { const m = Number(e.target.closest("[data-maat]")?.dataset.maat); if (m) zet({ grootte: Math.max(14, Math.min(34, keuze.grootte + m * 1.5)) }); };
    f.onchange = (e) => { const { name, value } = e.target; zet({ [name]: ["regel", "tempo"].includes(name) ? Number(value) : value }); if (name === "tempo") stem.tempo(Number(value)); };
  }

  // ───────── Voorlezen ─────────
  /** De tekst van het hoofdstuk dat klinkt; dat kan een ander zijn dan je ziet als je intussen verder bladert. */
  async function leesVoor(h, teken) {
    if (h !== i) await open(h, teken); if (dicht) return;
    const lijst = zinnen(b.tekst, boek.taal, teken);
    if (!lijst.length) { if (h + 1 < boek.aantal) return leesVoor(h + 1, 0); zin = null; stem.stop(); verf(); knoppen(); return; }
    await stem.start({
      zinnen: lijst, taal: boek.taal, tempo: keuze.tempo, titel: gegevens.titel, sub: naamVan(h), door: () => !dicht && h + 1 < boek.aantal,
      bij(n, leest) { const z = lijst[n], volgde = !zin || (zin.hoofdstuk === i && b.bladBij(zin.van) === b.blad()); zin = { ...z, hoofdstuk: h }; verf(); if (leest && volgde && i === h) { const p = b.bladBij(z.van); if (p !== b.blad()) b.ga(p, true); plek = z.van; stand(); bewaar(); } knoppen(); },
      klaar() { if (dicht) return; if (h + 1 < boek.aantal) leesVoor(h + 1, 0); else { zin = null; verf(); stand(); } },
      gestopt() { zin = null; if (!dicht) { verf(); knoppen(); } },
      fout(t) { zin = null; verf(); knoppen(); melding(t); },
    });
  }
  const doe = {
    dicht: () => o.sluit(), zoek, inhoud: () => inhoud("inhoud", null), letters,
    async bladwijzer() { const m = hier(); merken = m ? await o.merkWeg(m.id) : await o.merk({ hoofdstuk: i, van: plek, tot: plek, tekst: (await boek.tekst(i)).slice(plek, plek + 80).replace(/\s+/g, " ").trim(), notitie: "" }); stand(); },
    markeer: () => merk(), stem: () => (zin ? stem.leest() ? stem.pauze() : stem.speel() : leesVoor(i, plek)), stopstem: () => stem.stop(),
    vanaf() { const r = gekozen(), t = b.tekenVan(r.startContainer, r.startOffset); getSelection().removeAllRanges(); return leesVoor(i, t); },
    notitie() { const r = gekozen()?.cloneRange(); if (!r) return; ds.venster(`<h3>Notitie</h3><p class="muted boek-citaat">${esc(r.toString().slice(0, 160))}</p><textarea name="tekst" rows="4" maxlength="5000" aria-label="Notitie" required autofocus></textarea>`, async (f) => { const s = getSelection(); s.removeAllRanges(); s.addRange(r); await merk(f.tekst.value.trim()); }); },
  };
  el.addEventListener("click", async (e) => { const k = e.target.closest("[data-doe]"); if (!k) return; try { await doe[k.dataset.doe](); } catch (err) { melding(err.message); } });
  // De knoppen mogen de selectie niet weghalen voor ze hem gebruiken.
  $(".boek-kies").addEventListener("pointerdown", (e) => e.preventDefault());
  const oogDicht = () => { if (document.hidden && wacht) bewaar(true); }; document.addEventListener("visibilitychange", oogDicht);
  const maat = new ResizeObserver(() => { if (i >= 0) opnieuw(); });

  return {
    el,
    async begin() { opmaak(); await open(Math.min(gegevens.hoofdstuk, boek.aantal - 1), gegevens.teken); maat.observe(vak); vak.focus({ preventScroll: true }); if (!gegevens.gelezen) bewaar(); },
    sluit() { if (dicht) return; if (wacht) bewaar(true); dicht = true; if (zin) stem.stop(); maat.disconnect(); removeEventListener("keydown", toets); document.removeEventListener("selectionchange", opSelectie); document.removeEventListener("visibilitychange", oogDicht); for (const n of ["boek-merk", "boek-zin", "boek-vond"]) kleuren?.delete(n); boek.sluit(); el.remove(); },
  };
}
