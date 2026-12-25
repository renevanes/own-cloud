import { icoon } from "./iconen.js";
import { voorlezer } from "./voorlezen.js";

/**
 * De knoppen onder een document dat je leest: letters groter en kleiner, zoeken en voorlezen. Het document zelf verandert niet: wat
 * gevonden is en de zin die klinkt kleuren we met CSS.highlights, dus ook een document dat je daarna gaat bewerken blijft schoon.
 */
const STAPPEN = [0.8, 1, 1.25, 1.5, 1.8, 2.2], SLEUTEL = "leesmaat", MAX_RAAK = 2000, MAX_ZINNEN = 4000;
const kanKleuren = typeof Highlight === "function" && !!CSS.highlights;
const BLOK = "p,h1,h2,h3,h4,h5,h6,td,th,li,pre,button";

/** Alle tekst van `vel` als één string, met waar elk stukje staat. Tussen twee alinea's komt een regeleinde. */
function lees(vel) {
  const delen = [], loop = document.createTreeWalker(vel, NodeFilter.SHOW_TEXT); let tekst = "", vorig = null;
  for (let n; (n = loop.nextNode()); ) { const blok = n.parentElement.closest(BLOK) ?? vel; if (vorig && blok !== vorig) tekst += "\n"; vorig = blok; delen.push({ n, van: tekst.length }); tekst += n.data; }
  return { tekst, delen };
}
function stuk({ delen }, van, tot) {
  const zoek = (plek) => { let a = 0, b = delen.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (delen[m].van <= plek) a = m; else b = m - 1; } return delen[a]; };
  const r = new Range(), x = zoek(van), y = zoek(tot - 1); r.setStart(x.n, Math.min(x.n.length, van - x.van)); r.setEnd(y.n, Math.min(y.n.length, tot - y.van)); return r;
}
const plat = (s) => s.replace(/[A-Z\u00c0-\u024f]/g, (c) => { const l = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return l.length === 1 ? l : c; });

/** Zet de knoppen onderin `venster`. `vel` is het element met de tekst. Geeft een functie die alles weer weghaalt. */
export function leesbalk(venster, vel, titel) {
  const balk = document.createElement("div"), stem = voorlezer(); balk.className = "lees-balk"; balk.setAttribute("role", "toolbar"); balk.setAttribute("aria-label", "Lezen");
  balk.innerHTML = `<div class="lees-zoek" hidden><input type="search" aria-label="Zoeken in dit document" placeholder="Zoeken in dit document" autocomplete="off"><span role="status"></span><button type="button" data-lees="vorige" aria-label="Vorige">${icoon("links")}</button><button type="button" data-lees="volgende" aria-label="Volgende">${icoon("rechts")}</button></div>
    <div class="lees-knoppen"><button type="button" data-lees="kleiner" aria-label="Letters kleiner"><span style="font-size:14px">A</span></button><button type="button" data-lees="groter" aria-label="Letters groter"><span style="font-size:21px">A</span></button><span class="grow"></span>${stem.kan ? `<button type="button" data-lees="voor" aria-pressed="false">${icoon("voorlezen")}<span>Voorlezen</span></button>` : ""}<button type="button" data-lees="zoek" aria-pressed="false">${icoon("zoek")}<span>Zoeken</span></button></div>`;
  venster.append(balk);
  const $ = (s) => balk.querySelector(s), veld = $("input"), stand = $("[role=status]"); let raak = [], nu = -1, leest = false, bezig = true;
  const kleur = (naam, ...r) => { if (!kanKleuren) return; if (r.length) CSS.highlights.set(naam, new Highlight(...r)); else CSS.highlights.delete(naam); };
  /** In beeld schuiven, ongeveer op een derde van boven. */
  function naar(r, altijd = true) {
    let om = vel; while (om && om !== venster && !(om.scrollHeight > om.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(om).overflowY))) om = om.parentElement; if (!om) return;
    const a = r.getBoundingClientRect(), b = om.getBoundingClientRect(); if (altijd || a.top < b.top || a.bottom > b.bottom - 20) om.scrollBy({ top: a.top - b.top - b.height / 3 });
  }

  function maat(d = 0) {
    let i = STAPPEN.indexOf(Number(localStorage.getItem(SLEUTEL))); if (i < 0) i = 1; i = Math.max(0, Math.min(STAPPEN.length - 1, i + d)); if (d) localStorage.setItem(SLEUTEL, STAPPEN[i]);
    vel.style.zoom = STAPPEN[i] === 1 ? "" : STAPPEN[i]; $("[data-lees=kleiner]").disabled = i === 0; $("[data-lees=groter]").disabled = i === STAPPEN.length - 1;
  }
  function zoek() {
    raak = []; nu = -1; const q = plat(veld.value.trim()); if (q) { const t = lees(vel), p = plat(t.tekst); for (let i = 0; (i = p.indexOf(q, i)) >= 0 && raak.length < MAX_RAAK; i += q.length) raak.push(stuk(t, i, i + q.length)); }
    kleur("lees-raak", ...raak); if (raak.length) ga(1); else { kleur("lees-nu"); stand.textContent = q ? "Niet gevonden" : ""; } for (const k of ["vorige", "volgende"]) $(`[data-lees=${k}]`).disabled = raak.length < 2;
  }
  function ga(d) { if (!raak.length) return; nu = (nu + d + raak.length) % raak.length; kleur("lees-nu", raak[nu]); naar(raak[nu]); stand.textContent = `${nu + 1} van ${raak.length}`; }
  function zoeken(aan) { $(".lees-zoek").hidden = !aan; $("[data-lees=zoek]").setAttribute("aria-pressed", String(aan)); if (aan) { veld.focus(); zoek(); } else { raak = []; kleur("lees-raak"); kleur("lees-nu"); stand.textContent = ""; } }

  function zet(aan) { leest = aan; const k = $("[data-lees=voor]"); if (k) { k.setAttribute("aria-pressed", String(aan)); k.lastElementChild.textContent = aan ? "Stoppen" : "Voorlezen"; } if (!aan) kleur("lees-zin"); }
  function voor() {
    if (leest) return stem.stop(); const t = lees(vel), zinnen = [];
    for (const { segment, index } of new Intl.Segmenter("nl", { granularity: "sentence" }).segment(t.tekst)) { const van = index + /^\s*/.exec(segment)[0].length, tot = index + segment.trimEnd().length; if (tot > van && /[\p{L}\p{N}]/u.test(segment) && zinnen.length < MAX_ZINNEN) for (let a = van; a < tot; a += 3000) zinnen.push({ t: t.tekst.slice(a, Math.min(tot, a + 3000)), van: a, tot: Math.min(tot, a + 3000) }); }
    if (!zinnen.length) { zeg("Er is geen tekst om voor te lezen."); return; }
    // Beginnen bij wat je nu ziet.
    const boven = venster.querySelector(".viewer-media")?.getBoundingClientRect().top ?? 0, i = Math.max(0, zinnen.findIndex((z) => stuk(t, z.van, z.tot).getBoundingClientRect().bottom > boven + 8));
    zet(true); stem.start({ zinnen, i, titel, taal: "nl", bij(n, bezigNu) { if (!bezig) return; const r = stuk(t, zinnen[n].van, zinnen[n].tot); kleur("lees-zin", r); if (bezigNu) naar(r, false); }, klaar: () => zet(false), gestopt: () => zet(false), fout(tekst) { zet(false); zeg(tekst); } });
  }
  function zeg(tekst) { let p = $(".lees-bericht"); if (!p) { p = document.createElement("p"); p.className = "lees-bericht"; p.setAttribute("role", "alert"); balk.prepend(p); } p.textContent = tekst; }
  const DOE = { kleiner: () => maat(-1), groter: () => maat(1), vorige: () => ga(-1), volgende: () => ga(1), zoek: () => zoeken($(".lees-zoek").hidden), voor };
  balk.onclick = (e) => { const d = e.target.closest("[data-lees]")?.dataset.lees; if (d) { $(".lees-bericht")?.remove(); DOE[d](); } };
  let wacht; veld.oninput = () => { clearTimeout(wacht); wacht = setTimeout(zoek, 200); };
  veld.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(wacht); if (nu < 0) zoek(); else ga(e.shiftKey ? -1 : 1); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); zoeken(false); } };
  maat();
  return () => { if (!bezig) return; bezig = false; clearTimeout(wacht); if (leest) stem.stop(); for (const k of ["lees-raak", "lees-nu", "lees-zin"]) kleur(k); vel.style.zoom = ""; balk.remove(); };
}
