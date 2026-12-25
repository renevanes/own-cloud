import { icoon } from "/shared/iconen.js";
import { chips, deelScherm, leeg, vink } from "/shared/deelscherm.js";
import { artikelTekst, taalVan, zinnenVan } from "/shared/leesartikel.js";
import { beeldVak } from "/shared/speler.js";
import { voorlezer } from "/shared/voorlezen.js";
import { kan } from "/shared/bewaren.js";
import * as mee from "./later-lezen/mee.js";

export const onderdeel = { maak: createLaterLezen, stijl: true };
const DELEN = [["", "Te lezen"], ["bladwijzers", "Bladwijzers"], ["gelezen", "Gelezen"]], PAGINA = /^p(\d+)$/;
/** Een adres om te bewaren, of een woord om op te zoeken? */
const isAdres = (t) => /^https?:\/\/\S+$/i.test(t) || /^(?:[\p{L}\d-]+\.)+\p{L}{2,}(?:[/?#:]\S*)?$/u.test(t);

/** Later lezen (src/luisteren/laterlezen.ts). Adressen: #deel/later-lezen/p12 is een pagina. */
export function createLaterLezen(kit) {
  const { root, api, esc, melding } = kit, ds = deelScherm(kit, { id: "later-lezen", titel: "Later lezen", delen: DELEN, tandwiel: () => keuzes() }), { $, vak, dlg, ga } = ds, stem = voorlezer(), rol = document.querySelector("#tab-deel");
  const st = { sub: "", q: "", map: "", mappen: [], deze: null, zonder: false, leest: 0, lijst: "" }; let beurt = 0, wacht, plekKlok;
  const zet = (url, method, body) => api(`/api/later-lezen${url}`, { method, body });
  /** Wijzigen; zonder verbinding op dit toestel, dan gaat het later naar je cloud. */
  async function wijzig(id, wat) {
    try { return await zet(`/${id}`, "PATCH", wat); } catch (e) { const s = mee.zonderNet(e) && await mee.pas(id, wat); if (!s) throw e; return s; }
  }

  // ───────── Lijsten ─────────
  const regel = (s) => `<li><button type="button" class="file-row" data-pagina="${s.id}"><span class="grow"><b>${esc(s.titel)}</b><small>${[esc(s.site), s.map && st.sub !== "bladwijzers" ? esc(s.map) : "", s.stand === "wacht" ? "Wordt opgehaald" : s.minuten ? `${s.minuten} min lezen` : "", s.bladwijzer && st.sub !== "bladwijzers" ? icoon("bladwijzer") : ""].filter(Boolean).join(" · ")}</small></span>${s.beeld && !st.zonder ? beeldVak(s.beeld, "bladwijzer") : ""}</button></li>`;
  async function hier(lijst, n) {
    const q = st.q.toLowerCase(), alle = (await mee.lijst()).filter((s) => (q ? `${s.titel} ${s.site} ${s.map}`.toLowerCase().includes(q) : lijst === "bladwijzers" ? s.bladwijzer && (!st.map || s.map === st.map) : lijst === "gelezen" ? s.gelezen && !s.bladwijzer : !s.gelezen));
    return { totaal: alle.length, items: alle.slice(ds.blad * n, (ds.blad + 1) * n), mappen: [], nieuws: 0 };
  }
  async function overzicht() {
    const lijst = st.sub || "lezen", n = ds.past(71, 330, 20); let r;
    try { r = await api(`/api/later-lezen?lijst=${lijst}&aantal=${n}&vanaf=${ds.blad * n}&q=${encodeURIComponent(st.q)}&map=${encodeURIComponent(lijst === "bladwijzers" ? st.map : "")}`); st.zonder = false; }
    catch (e) { if (!mee.zonderNet(e) || !(await mee.lijst()).length) throw e; r = await hier(lijst, n); st.zonder = true; }
    if (ds.blad && !r.items.length) { ds.blad = 0; return overzicht(); }
    if (st.map && lijst === "bladwijzers" && !st.zonder && !r.mappen.includes(st.map)) { st.map = ""; return overzicht(); }
    if (!st.zonder) st.mappen = r.mappen;
    const niets = st.q ? "Niets gevonden." : { lezen: "Plak hierboven het adres van een pagina. Op je telefoon kies je in een andere app Delen en dan Later lezen.", bladwijzers: "Pagina's die je wilt houden. Neem ze over uit je browser met het tandwiel, of zet bij een pagina een bladwijzer.", gelezen: "Hier komt wat je uit hebt." }[lijst];
    return `<form class="later-veld"><input type="search" name="q" placeholder="Adres bewaren, of zoeken" aria-label="Adres bewaren, of zoeken" autocapitalize="off" autocomplete="off" spellcheck="false" maxlength="4000" value="${esc(st.q)}"><button class="primary" hidden>Bewaren</button></form>
      ${st.zonder ? '<p class="muted ds-uitleg">Geen verbinding. Dit zijn de pagina\'s op dit toestel.</p>' : ""}${lijst === "bladwijzers" && r.mappen.length && !st.q ? chips("map", [["", "Alles"], ...r.mappen.map((m) => [esc(m), esc(m)])], esc(st.map)) : ""}
      ${r.items.length ? `<ul class="file-list">${r.items.map(regel).join("")}</ul>${ds.bladen([], n, r.totaal).knoppen}` : leeg("bladwijzer", niets)}
      ${lijst === "lezen" && r.nieuws && !st.q ? `<a class="later-los" href="#deel/nieuws/bewaard">${r.nieuws === 1 ? "1 bericht bewaard in Nieuws" : `${r.nieuws} berichten bewaard in Nieuws`}</a>` : ""}`;
  }

  // ───────── Een pagina ─────────
  async function haalStuk(id) {
    try { const s = await api(`/api/later-lezen/${id}`); st.zonder = false; return s; } catch (e) { const s = mee.zonderNet(e) && await mee.stuk(id); if (!s) throw e; st.zonder = true; return s; }
  }
  async function pagina(id, mij) {
    let s = await haalStuk(id);
    // Een bladwijzer uit je browser: de tekst komt pas als je hem opent.
    if (s.stand === "link" && !s.fout && !st.zonder) { if (mij === beurt) { ds.kop("", s.site, true); vak.innerHTML = `<p class="muted ds-leeg">De pagina wordt opgehaald…</p>`; } s = await zet(`/${id}/ophalen`, "POST").catch(() => s); }
    if (mij === beurt) st.deze = s;
    const datum = new Date(s.datum).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
    return `<article class="nieuws-bericht"><h2>${esc(s.titel)}</h2><p class="muted">${[esc(s.maker), s.minuten ? `${s.minuten} min lezen` : "", `Bewaard op ${datum}`].filter(Boolean).join(" · ")}</p>
      <div class="row-actions pod-acties"><button type="button" class="ghost" data-doe="klaar" aria-pressed="${s.gelezen}">${icoon("vink")}${s.gelezen ? "Gelezen" : "Klaar"}</button><button type="button" class="ghost" data-doe="bladwijzer" aria-pressed="${s.bladwijzer}">${icoon("bladwijzer")}Bladwijzer</button>${stem.kan && s.tekst.length ? `<button type="button" class="ghost" data-doe="voor">${icoon("voorlezen")}Voorlezen</button>` : ""}<a class="btn ghost" href="${esc(s.url)}" target="_blank" rel="noreferrer noopener">${icoon("extern")}Op de site</a>${st.zonder ? "" : `<button type="button" class="ghost icoonknop" data-doe="meer" aria-label="Meer">${icoon("puntjes")}</button>`}</div>
      ${s.beeld && !st.zonder ? `<img class="nieuws-beeld" src="${esc(s.beeld)}" alt="">` : ""}
      <div class="nieuws-tekst">${s.tekst.length ? artikelTekst(esc, s.tekst) : `${s.uitleg ? `<p>${esc(s.uitleg)}</p>` : ""}<p class="muted">${esc(s.stand === "wacht" ? "De site antwoordt nu niet. Je cloud probeert het later nog eens." : s.fout ?? "Van deze pagina is alleen de link bewaard.")}</p>`}</div>
      ${s.tekst.length > 8 && !s.gelezen ? `<div class="row-actions later-einde"><button type="button" class="primary" data-doe="klaar">${icoon("vink")}Klaar met lezen</button></div>` : ""}</article>`;
  }
  const blokken = () => [...vak.querySelectorAll(".nieuws-tekst > *")];
  /** Bij welke alinea je bent: de eerste die nog in beeld is. */
  function bewaarPlek() {
    clearTimeout(plekKlok); plekKlok = 0; const s = st.deze; if (!s?.tekst.length || s.gelezen || !PAGINA.test(st.sub)) return;
    const boven = rol.getBoundingClientRect().top + 60, i = rol.scrollTop < 80 ? 0 : Math.max(0, blokken().findIndex((b) => b.getBoundingClientRect().bottom > boven));
    if (i !== s.plek) { s.plek = i; wijzig(s.id, { plek: i }).catch(() => {}); }
  }
  rol.addEventListener("scroll", () => { if (st.zichtbaar && PAGINA.test(st.sub) && !plekKlok) plekKlok = setTimeout(bewaarPlek, 2500); }, { passive: true });

  async function teken(begin = false) {
    const mij = ++beurt, n = PAGINA.exec(st.sub); let html, mis = false;
    try { html = n ? await pagina(n[1], mij) : await overzicht(); } catch (e) { mis = true; html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) return;
    ds.kop(st.sub, n ? (mis ? "Later lezen" : st.deze.site) : undefined, !!n);
    const veld = document.activeElement?.name === "q" && root.contains(document.activeElement) ? document.activeElement : null, w = veld?.value, van = veld?.selectionStart; vak.innerHTML = html;
    if (veld && $("[name=q]")) { const v = $("[name=q]"); v.value = w; v.focus(); v.setSelectionRange(van, van); toonKnop(v); }
    if (n && begin && !mis) { const b = st.deze.plek > 1 && blokken()[st.deze.plek]; if (b) { b.scrollIntoView({ block: "start" }); rol.scrollTop -= 70; } }
  }

  // ───────── Vensters ─────────
  function meer(s) {
    const naam = `later-mappen`;
    ds.venster(`<label>Titel<input name="titel" maxlength="300" value="${esc(s.titel)}" required></label><label>Map<input name="map" maxlength="80" value="${esc(s.map)}" list="${naam}" placeholder="Geen map"><datalist id="${naam}">${st.mappen.map((m) => `<option value="${esc(m)}">`).join("")}</datalist></label>
      <div class="later-knoppen"><button type="button" class="ghost" data-actie="ophalen">${icoon("ververs")}Opnieuw ophalen</button><button type="button" class="ghost" data-actie="weg">${icoon("prullenbak")}Weggooien</button></div>`,
    async (f) => { const map = f.map.value.trim(); await zet(`/${s.id}`, "PATCH", { titel: f.titel.value, map, ...(map && !s.bladwijzer ? { bladwijzer: true } : {}) }); }, { daarna: () => teken() });
    dlg.querySelector(".later-knoppen").onclick = async (e) => {
      const k = e.target.closest("[data-actie]"); if (!k) return; k.disabled = true;
      try {
        if (k.dataset.actie === "weg") { await zet(`/${s.id}`, "DELETE"); dlg.close(); st.deze = null; terug(); melding("De pagina is weg.", async () => { await zet(`/${s.id}/terug`, "POST"); await teken(); }); }
        else { const r = await zet(`/${s.id}/ophalen`, "POST"); dlg.close(); await teken(); melding(r.stand === "klaar" ? "De pagina is opnieuw opgehaald." : r.fout ?? "Ophalen lukt nu niet."); }
      } catch (err) { k.disabled = false; $(".error", dlg).textContent = err.message; }
    };
  }
  function keuzes() {
    ds.venster(`<h3>Later lezen</h3>${kan() ? vink("mee", "Op dit toestel bewaren, om zonder internet te lezen", mee.mag()) : ""}
      <div class="later-knoppen"><button type="button" class="ghost" data-actie="over">${icoon("map-in")}Bladwijzers overnemen</button><a class="btn ghost" href="/api/later-lezen/bladwijzers.html" download="bladwijzers.html">${icoon("download")}Alles downloaden</a></div>
      <p class="muted">Overnemen: kies in je browser Bladwijzers exporteren en geef dat bestand hier op.</p>`);
    const m = $("[name=mee]", dlg); if (m) m.onchange = async () => { try { await mee.zetMee(m.checked); if (m.checked) { await mee.bij(api); melding("Je leeslijst staat nu ook op dit toestel."); } } catch (e) { $(".error", dlg).textContent = e.message; } };
    $('[data-actie="over"]', dlg).onclick = async () => {
      try {
        const f = await ds.kiesBestand(".html,.htm,text/html"); if (f.size > 60 * 1024 ** 2) throw new Error("Dit bestand is te groot.");
        const html = (await f.text()).replace(/ (?:ICON|ICON_URI)="[^"]*"/gi, ""), r = await zet("/overnemen", "POST", { html }); // de plaatjes van de sites maken zo'n bestand groot
        dlg.close(); if (r.gevonden) ga("bladwijzers"); await teken();
        melding(!r.gevonden ? "In dit bestand staan geen bladwijzers." : r.vol ? "Je lijst is vol. Niet alles is overgenomen." : r.nieuw === 1 ? "1 bladwijzer overgenomen." : r.nieuw ? `${r.nieuw} bladwijzers overgenomen.` : "Je had deze bladwijzers al.");
      } catch (e) { $(".error", dlg).textContent = e.message; }
    };
  }

  // ───────── Knoppen ─────────
  const terug = () => (history.length > 1 ? history.back() : ga(st.lijst));
  const toonKnop = (v) => { const k = v.form.querySelector("button"); k.hidden = !isAdres(v.value.trim()); };
  const doe = {
    klaar: async () => { const s = st.deze, gelezen = !s.gelezen; clearTimeout(plekKlok); plekKlok = 0; st.deze = await wijzig(s.id, { gelezen }); if (!gelezen) return teken(); terug(); melding("Klaar. Je vindt hem terug bij Gelezen.", async () => { await wijzig(s.id, { gelezen: false }); await teken(); }); },
    bladwijzer: async () => { await wijzig(st.deze.id, { bladwijzer: !st.deze.bladwijzer }); await teken(); },
    meer: () => meer(st.deze),
    /** Nog een keer tikken pauzeert. */
    voor: () => {
      const s = st.deze; if (st.leest === s.id && stem.bezig()) return stem.leest() ? stem.pauze() : stem.speel();
      const knop = (aan) => { const k = $('[data-doe="voor"]'); if (k && st.deze?.id === s.id) k.innerHTML = `${icoon(aan ? "pauze" : "voorlezen")}${aan ? "Pauzeren" : "Voorlezen"}`; }, weg = () => { st.leest = 0; knop(false); };
      st.leest = s.id;
      return stem.start({ zinnen: zinnenVan(s), taal: taalVan(s), titel: s.titel, sub: s.site, bij: (_, leest) => knop(leest), klaar: weg, gestopt: weg, fout: (t) => { weg(); melding(t); } });
    },
  };
  root.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k) return; const d = k.dataset;
    try {
      if (d.pagina) ga(`p${d.pagina}`);
      else if (d.map !== undefined) { st.map = d.map; ds.blad = 0; await teken(); }
      else if (d.blad) { ds.blad += Number(d.blad); await teken(); }
      else if (d.doe) { k.disabled = true; try { await doe[d.doe](); } finally { k.disabled = false; } }
    } catch (err) { melding(err.message); }
  });
  root.addEventListener("submit", async (e) => {
    e.preventDefault(); const f = e.target, v = f.elements.q, url = v?.value.trim(); if (!v || !isAdres(url)) return; const k = f.querySelector("button");
    k.disabled = true; k.textContent = "Bewaren…";
    try { const r = await zet("", "POST", { url, bladwijzer: st.sub === "bladwijzers" }); st.q = ""; v.value = ""; ds.blad = 0; await teken(); melding(r.al ? "Deze pagina had je al. Hij staat weer bovenaan." : "Bewaard."); void mee.bij(api).catch(() => {}); }
    catch (err) { k.disabled = false; k.textContent = "Bewaren"; melding(err.message); }
  });
  root.addEventListener("input", (e) => {
    if (e.target.name !== "q") return; const t = e.target.value.trim(); toonKnop(e.target); clearTimeout(wacht);
    if (!isAdres(t) && !/^https?:/i.test(t)) wacht = setTimeout(() => { if (t === st.q) return; st.q = t.slice(0, 200); ds.blad = 0; teken(); }, 300);
  });

  return {
    async show(sub = "") {
      if (plekKlok) bewaarPlek();
      if (st.leest && sub !== `p${st.leest}`) stem.stop();
      const open = PAGINA.test(sub), anders = sub !== st.sub;
      if (anders && !open) { if (sub !== st.lijst) { ds.blad = 0; st.q = ""; } st.lijst = sub; }
      st.sub = sub; st.zichtbaar = true; if (anders) { vak.innerHTML = ""; rol.scrollTop = 0; }
      await teken(true); if (!open) void mee.bij(api).catch(() => {});
    },
    leave() { if (plekKlok) bewaarPlek(); st.zichtbaar = false; if (st.leest) stem.stop(); },
    /** Je leeslijst op dit toestel bijwerken, ook als dit scherm niet open is (web/features/meelezen.js). */
    bij: () => mee.bij(api),
    /** Een open pagina blijft staan, en een veld waar je in typt ook. */
    async ververs() { if (!dlg.open && !PAGINA.test(st.sub) && !$("[name=q]")?.value) await teken(); },
  };
}
