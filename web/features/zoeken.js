import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { phoneScreen } from "./fold.js";
import { wijsAan } from "./wijzen.js";
import { createZoekrecent } from "./zoekrecent.js";
import { schermHoogte } from "/shared/schermhoogte.js";

/**
 * Eén zoekbalk voor alles (src/zoeken.ts). Zonder keuze van elk onderdeel de beste paar; kies je een onderdeel, dan alles daarvan
 * per bladzijde. `openers` weet per soort hoe je een resultaat opent; een resultaat met een eigen adres (naar) heeft dat niet nodig.
 */
export function createZoeken({ api, esc, me, openers }, delen) {
  const $ = (s, el = document) => el.querySelector(s), veld = $("#zoekQ"), lijst = $("#zoekLijst"), soorten = $("#zoekSoorten"), status = $("#zoekStatus"), pager = $("#zoekPager");
  const st = { /** De cloud is er nu niet: dit komt uit wat op dit toestel staat (sw-zoeken.js). */ hier: false, overal: false, q: "", soort: "", blad: 0, groepen: [], tellers: [] };
  let beurt = 0, timer;
  // Eerst in de omgeving die open staat; met één tik overal.
  const omg = () => (st.overal ? null : delen.omgevingen.open());
  const recent = createZoekrecent({ api, esc, me, omgeving: () => delen.omgevingen.open()?.id });
  const waar = document.createElement("p"); waar.className = "muted zoek-waar"; soorten.after(waar);
  const zonder = document.createElement("p"); zonder.className = "muted zoek-zonder"; zonder.hidden = true; zonder.textContent = "Zonder verbinding zoek je in wat op dit apparaat staat."; waar.after(zonder);
  waar.onclick = (e) => { if (e.target.closest("button")) { st.overal = !st.overal; st.blad = 0; zoek(); } };
  function tekenWaar() {
    const o = delen.omgevingen.open(); waar.hidden = !o || st.q.length < 2;
    if (o) waar.innerHTML = `${esc(st.overal ? "Je zoekt overal." : `Je zoekt in ${o.naam}.`)} <button type="button" class="link" data-geen-icoon>${esc(st.overal ? `Alleen in ${o.naam}` : "Overal zoeken")}</button>`;
  }

  // Telefoon: zoveel regels als er passen. Foto's staan in een raster en tellen dus anders.
  const perBlad = () => (st.soort === "fotos" ? (phoneScreen() ? 4 * Math.max(3, Math.floor((schermHoogte() - 300) / (innerWidth / 4))) : 48) : phoneScreen() ? Math.max(4, Math.floor((schermHoogte() - 290) / 62)) : 25);
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });

  async function zoek() {
    tekenWaar();
    const mijn = ++beurt;
    if (st.q.length < 2) { st.groepen = st.tellers = []; return teken(st.q ? "Typ nog een letter." : ""); }
    const p = new URLSearchParams({ q: st.q, aantal: st.soort ? perBlad() : 6, ...(omg() ? { omgeving: omg().id } : {}) });
    if (st.soort) { p.set("soort", st.soort); p.set("vanaf", st.blad * perBlad()); }
    try {
      const { groepen, fotosVolgen, offline } = await api("/api/zoeken?" + p);
      if (mijn !== beurt) return;
      st.hier = !!offline;
      st.groepen = groepen;
      if (!st.soort) st.tellers = groepen.map(({ soort, titel, totaal }) => ({ soort, titel, totaal }));
      const stuk = groepen.filter((g) => g.fout).map((g) => g.titel);
      teken(stuk.length ? `Zoeken in ${stuk.join(" en ")} lukte nu niet.` : groepen.some((g) => g.totaal) ? "" : fotosVolgen ? "Nog even in je foto's kijken…" : `Niets gevonden voor “${st.q}”.`);
      if (fotosVolgen) fotosErbij(mijn);
    } catch (err) {
      if (mijn !== beurt) return;
      st.groepen = st.tellers = []; st.hier = false;
      teken(err.status === 404 ? "Je servers worden nog bijgewerkt. Zoeken in alles kan daarna." : err.message);
    }
  }

  /** Het zoeken op wat er op een foto staat moest nog op gang komen: de rest staat er al, de foto's komen erbij. */
  async function fotosErbij(mijn) {
    const r = await api("/api/zoeken?" + new URLSearchParams({ q: st.q, soort: "fotos", aantal: 6, ...(omg() ? { omgeving: omg().id } : {}) })).catch(() => null), g = r?.groepen[0];
    if (mijn !== beurt) return;
    if (g) { st.groepen = st.groepen.map((x) => (x.soort === "fotos" ? g : x)); st.tellers = st.tellers.map((t) => (t.soort === "fotos" ? { ...t, totaal: g.totaal } : t)); }
    teken(st.groepen.some((x) => x.totaal) ? "" : `Niets gevonden voor “${st.q}”.`);
  }

  const regel = (g, r, i) => {
    const wanneer = !r.datum ? "" : g.soort === "agenda" && !r.heleDag ? datumTijd(r.datum) : dag(r.datum);
    const icon = ["bestanden", "elders"].includes(g.soort) ? (r.isMap ? "map" : /^image/.test(r.soort) ? "foto" : "bestand") : r.icoon ?? g.icoon;
    if (r.alleen === "app") r = { ...r, tekst: "In de app op je telefoon" };
    return `<button type="button" class="file-row" data-soort="${esc(g.soort)}" data-i="${i}">${r.beeld ? `<span class="tegel album"><img loading="lazy" src="/api/photos/${Number(r.beeld)}/thumb" alt=""></span>` : `<span class="tegel">${icoon(icon)}</span>`}<span class="grow"><b>${omg() ? "" : delen.omgevingen.stipVan(r.omgeving)}${esc(r.titel)}</b><small>${[wanneer, r.sub, r.tekst].filter(Boolean).map(esc).join(" · ")}</small></span></button>`;
  };
  const foto = (r, i) => `<button type="button" class="zoek-foto" data-soort="fotos" data-i="${i}" aria-label="${esc(`${r.titel}, ${dag(r.datum)}`)}">${r.has_thumb ? `<img loading="lazy" src="/api/photos/${r.id}/thumb${r.bewerkt ? `?v=${Number(r.bewerkt)}` : ""}" alt="">` : `<span>${esc(r.titel)}</span>`}${r.is_video ? icoon("speel", "klein vol") : ""}</button>`;

  /** Hoeveel regels per onderdeel: samen ongeveer één scherm, eerlijk verdeeld. */
  function verdeel(groepen) {
    if (!phoneScreen()) return new Map(groepen.map((g) => [g.soort, g.soort === "fotos" ? 6 : 4]));
    const uit = new Map(groepen.map((g) => [g.soort, g.soort === "fotos" ? 4 : 1]));
    let over = Math.floor((schermHoogte() - 210 - groepen.reduce((n, g) => n + 44 + (g.soort === "fotos" ? 90 : 62), 0)) / 62);
    for (let ronde = 2; ronde <= 4 && over > 0; ronde++) for (const g of groepen) if (over > 0 && g.soort !== "fotos" && g.items.length >= ronde) { uit.set(g.soort, ronde); over--; }
    return uit;
  }

  function teken(tekst) {
    status.textContent = tekst; status.hidden = !tekst; zonder.hidden = !st.hier || st.q.length < 2;
    const raak = st.groepen.filter((g) => g.items.length), aantal = verdeel(raak), knoppen = st.tellers.filter((t) => t.totaal);
    const laatst = st.q ? "" : recent.html((x, i) => regel(x, x.r, i));
    $("#zoekUitleg").hidden = !!(st.q || laatst);
    soorten.hidden = !st.soort && knoppen.length < 2;
    soorten.innerHTML = [{ soort: "", titel: "Alles" }, ...knoppen].map((t) => `<button type="button" class="ghost" data-kies="${esc(t.soort)}" aria-pressed="${t.soort === st.soort}">${esc(t.titel)}${t.totaal ? ` <span class="muted">${t.totaal}</span>` : ""}</button>`).join("");
    lijst.innerHTML = laatst || raak.map((g) => {
      const items = st.soort ? g.items : g.items.slice(0, aantal.get(g.soort));
      const kop = st.soort ? "" : `<div class="zoek-kop"><h3>${esc(g.titel)}</h3>${g.totaal > items.length ? `<button type="button" class="link" data-kies="${esc(g.soort)}">Alle ${g.totaal}</button>` : ""}</div>`;
      return kop + (g.soort === "fotos" ? `<div class="zoek-fotos">${items.map(foto).join("")}</div>` : `<ul class="file-list">${items.map((r, i) => `<li>${regel(g, r, i)}</li>`).join("")}</ul>`);
    }).join("");
    const bladen = st.soort ? Math.ceil((st.groepen[0]?.totaal ?? 0) / perBlad()) : 0;
    pager.hidden = bladen < 2; $("span", pager).textContent = `${st.blad + 1} van ${bladen}`;
    $('[data-blad="-1"]', pager).disabled = !st.blad; $('[data-blad="1"]', pager).disabled = st.blad >= bladen - 1;
  }

  const kies = (soort) => { st.soort = soort; st.blad = 0; zoek(); $("#tab-zoeken").scrollTop = 0; };
  const nieuw = () => { clearTimeout(timer); const q = veld.value.trim(); if (q === st.q) return; Object.assign(st, { q, overal: false, soort: "", blad: 0 }); zoek(); };
  veld.oninput = () => { clearTimeout(timer); timer = setTimeout(nieuw, 250); };
  $("#zoekForm").onsubmit = (e) => { e.preventDefault(); nieuw(); recent.vraag(st.q); veld.blur(); }; // toetsenbord weg, resultaten in beeld
  soorten.onclick = (e) => { const b = e.target.closest("[data-kies]"); if (b) kies(b.dataset.kies); };
  pager.onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { st.blad += Number(b.dataset.blad); zoek(); $("#tab-zoeken").scrollTop = 0; } };
  const openResultaat = async (soort, r, items) => { if (openers[soort]) await openers[soort](r, items); else if (r.naar) await wijsAan(r); };
  /** Een tik in de lijst met wat je het laatst zocht en opende. */
  async function uitRecent(knop) {
    const { recent: doe, wat, nr, q } = knop.dataset;
    if (doe === "vraag") { veld.value = q; nieuw(); return recent.vraag(q); }
    await (doe === "weg" ? recent.haalWeg(wat, Number(nr)) : doe === "wis" ? recent.wis() : recent.zet(doe === "aan"));
    teken("");
  }
  async function openRecent(i) {
    const x = recent.pak(i); if (!x) return;
    if (!(await recent.nogEr(x))) { await recent.haalWeg("geopend", i); return teken(`“${x.r.titel}” is er niet meer.`); }
    recent.geopend(x.soort, x.icoon, { ...x.r, omgeving: x.omg ?? undefined }, true);
    await openResultaat(x.soort, x.r, [x.r]);
  }
  lijst.onclick = async (e) => {
    const knop = e.target.closest("[data-recent]"); if (knop) return uitRecent(knop);
    const meer = e.target.closest("[data-kies]"); if (meer) return kies(meer.dataset.kies);
    const b = e.target.closest("[data-i]"); if (!b) return;
    if (!st.q) return openRecent(Number(b.dataset.i)).catch((err) => { status.hidden = false; status.textContent = err.message; });
    const g = st.groepen.find((x) => x.soort === b.dataset.soort), r = g?.items[Number(b.dataset.i)]; if (!r) return;
    recent.vraag(st.q); recent.geopend(g.soort, g.icoon, g.soort === "fotos" && r.has_thumb ? { ...r, beeld: r.id } : r, st.overal);
    try { await openResultaat(g.soort, r, g.items); }
    catch (err) { status.hidden = false; status.textContent = err.message; }
  };
  /** De verbinding is terug: dezelfde vraag nog eens, nu aan je cloud. */
  const terug = async () => { if (st.hier && st.q && !document.querySelector("#tab-zoeken").hidden && !(await delen.offline.files.weg())) { st.hier = false; zoek(); } };
  addEventListener("online", terug); navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "offline-status") void terug(); });
  matchMedia("(max-width: 900px)").addEventListener("change", () => { if (st.q) { st.blad = 0; zoek(); } });

  return {
    /** Een andere omgeving geopend: dezelfde zoekopdracht, daar. */
    wissel() { st.overal = false; st.blad = 0; if (st.q) zoek(); else teken(""); },
    /** Terug van een resultaat: je zoekwoord staat er nog; de lijst wordt stil ververst. */
    show() { void recent.laad().then(() => { if (!st.q) teken(""); }); if (st.q) return zoek(); teken(""); veld.focus(); },
    /** Voor de zoek- en doebalk (doebalk.js): het beste van elk onderdeel (schermen en knoppen van de app achteraan), een regel ervan, en die openen. */
    async paar(q, aantal = 3) { const o = delen.omgevingen.open(); return (await api("/api/zoeken?" + new URLSearchParams({ q, aantal, ...(o ? { omgeving: o.id } : {}) }))).groepen.filter((g) => g.items.length).sort((a, b) => (a.soort === "instellingen") - (b.soort === "instellingen")); },
    regel, async open(g, r, q) { recent.vraag(q); recent.geopend(g.soort, g.icoon, r, false); await openResultaat(g.soort, r, g.items); },
    /** Het hele scherm, met deze vraag er al in. */
    alles(q) { veld.value = q; nieuw(); location.hash = "zoeken"; },
    /** Bij uitloggen: niets blijft op dit apparaat staan. */
    vergeet: recent.vergeet,
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createZoeken };
