import { icoon } from "/shared/iconen.js";
import { beeldVak, klok, speler } from "/shared/speler.js";
import { bytes } from "/shared/weergave.js";
import * as bewaard from "./podcasts/bewaard.js";

export const onderdeel = { maak: createPodcasts, stijl: true };
const DELEN = [["", "Luisteren", "speel"], ["volgen", "Volgend", "ster"], ["ontdekken", "Ontdekken", "zoek"], ["bewaard", "Bewaard", "download"]];

/** Podcasts (src/luisteren/podcasts.ts). Elk scherm heeft een eigen adres: #deel/podcasts/p12 is een podcast, a34 een aflevering. */
export function createPodcasts(kit) {
  const { root, api, esc, melding } = kit, $ = (s, el = root) => el.querySelector(s), sp = speler(kit), smal = () => matchMedia("(max-width: 900px)").matches;
  root.classList.add("podcasts");
  root.innerHTML = `<div class="files-head pod-kop"><button type="button" class="ghost icoonknop" data-doe="terug" aria-label="Terug" hidden>${icoon("links")}</button><h2></h2><button type="button" class="ghost icoonknop" data-doe="keuzes" aria-label="Instellingen van Podcasts">${icoon("instellingen")}</button></div>
    <nav class="pod-delen" aria-label="Podcasts">${DELEN.map(([d, naam]) => `<a href="#deel/podcasts/${d}" data-deel="${d}">${naam}</a>`).join("")}</nav><div class="pod-vak"></div>`;
  const vak = $(".pod-vak"), dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "podDlg"; document.body.append(dlg);
  const st = { sub: "", alles: null, op: [], blad: 0, lijst: "nieuw", zoek: "", q: "", bewaard: [], podcast: null, deze: null, zichtbaar: false };
  let beurt = 0, wacht, meld;

  const ga = (sub) => { location.hash = `#deel/podcasts/${sub}`; }, zet = (url, method, body) => api(`/api/podcasts${url}`, { method, body });
  const dag = (ms) => { const d = new Date(ms), v = new Date(); return d.toDateString() === v.toDateString() ? "Vandaag" : d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", ...(d.getFullYear() === v.getFullYear() ? {} : { year: "numeric" }) }); };
  const lang = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} u ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`);
  const hoelang = (a) => (a.klaar ? "Beluisterd" : a.plek && a.duur ? `Nog ${lang(a.duur - a.plek)}` : a.duur ? lang(a.duur) : "");
  const leeg = (ic, tekst, knop = "") => `<div class="files-empty pod-leeg">${icoon(ic)}<span>${tekst}</span>${knop}</div>`;
  const perBlad = (hoog = 66, rest = 330) => (smal() ? Math.min(10, Math.max(3, Math.floor((innerHeight - rest - (sp.nu() ? 62 : 0)) / hoog))) : 25);
  const sleutel = (id) => `podcast:${id}`;

  // ───────── Regels en bladen ─────────
  const regel = (a, zonderNaam) => { const speelt = sp.speelt(sleutel(a.id)); st.op.push(a); return `<li class="${a.klaar ? "klaar" : ""}"><button type="button" class="file-row" data-aflevering="${a.id}">${zonderNaam ? "" : beeldVak(a.beeld)}<span class="grow"><b>${esc(a.titel)}</b><small>${esc([zonderNaam ? "" : a.podcast, dag(a.datum), hoelang(a)].filter(Boolean).join(" · "))}</small>${a.plek && a.duur ? `<progress max="${a.duur}" value="${a.plek}" aria-label="Beluisterd"></progress>` : ""}</span></button>
    ${st.bewaard.some((b) => b.id === a.id) ? `<span class="pod-hier" title="Staat op dit toestel">${icoon("download", "klein")}</span>` : ""}<button type="button" class="ghost icoonknop" data-speel="${a.id}" aria-label="${speelt ? "Pauzeren" : "Afspelen"}">${icoon(speelt ? "pauze" : "speel")}</button></li>`; };
  function bladen(items, n, totaal = items.length) {
    const max = Math.max(1, Math.ceil(totaal / n)); st.blad = Math.min(st.blad, max - 1);
    return { deze: items.slice(st.blad * n, (st.blad + 1) * n), knoppen: max < 2 ? "" : `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${st.blad ? "" : "disabled"}>Vorige</button><span class="muted">${st.blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${st.blad < max - 1 ? "" : "disabled"}>Volgende</button></div>` };
  }

  // ───────── Schermen ─────────
  const LIJSTEN = { nieuw: "Nieuw", verder: "Verder", hierna: "Hierna" };
  async function luisteren() {
    const a = st.alles, telt = (l) => (a[l].length ? ` (${a[l].length})` : "");
    if (!a.podcasts.length && !a.verder.length && !a.hierna.length) return leeg("geluid", "Zoek een podcast en volg hem. Nieuwe afleveringen staan dan vanzelf hier.", `<a class="btn primary" href="#deel/podcasts/ontdekken">Podcasts zoeken</a><button type="button" class="ghost" data-doe="opml">Overnemen uit een andere app</button>`);
    if (!st.zelf) st.lijst = a.verder.length ? "verder" : "nieuw";
    const b = bladen(a[st.lijst], perBlad(66, 390));
    return `<div class="chips">${Object.entries(LIJSTEN).map(([l, naam]) => `<button type="button" data-lijst="${l}" aria-pressed="${l === st.lijst}">${naam}${telt(l)}</button>`).join("")}</div>
      <ul class="file-list">${b.deze.map((x) => regel(x)).join("") || `<li class="files-empty">${{ nieuw: "Je bent helemaal bij.", verder: "Hier staat waar je halverwege bent.", hierna: "Zet afleveringen klaar met Hierna. Ze spelen dan na elkaar." }[st.lijst]}</li>`}</ul>${b.knoppen}`;
  }
  const tegel = (p) => `<button type="button" class="pod-tegel" data-podcast="${p.id}">${beeldVak(p.beeld, "geluid", "vol")}<b>${esc(p.titel)}</b><small>${p.fout ? "Niet bij te werken" : p.nieuw ? `${p.nieuw} nieuw` : ""}</small></button>`;
  async function volgen() {
    const l = [...st.alles.podcasts].sort((a, b) => (b.nieuw > 0) - (a.nieuw > 0)), b = bladen(l, smal() ? 3 * Math.max(1, Math.floor((innerHeight - 330) / 165)) : 60);
    return l.length ? `<div class="pod-tegels">${b.deze.map(tegel).join("")}</div>${b.knoppen}` : leeg("ster", "Je volgt nog geen podcasts.", '<a class="btn primary" href="#deel/podcasts/ontdekken">Podcasts zoeken</a>');
  }
  async function ontdekken() {
    if (!st.gevonden || st.gevonden.q !== st.zoek) st.gevonden = { q: st.zoek, items: /^https?:\/\/\S+$/.test(st.zoek) ? [{ feed: st.zoek, titel: st.zoek, maker: "Podcast op dit adres", beeld: "" }] : (await api(`/api/podcasts/zoeken?q=${encodeURIComponent(st.zoek)}`)).items };
    const g = st.gevonden.items, b = bladen(g, perBlad(66, 390));
    return `<ul class="file-list">${b.deze.map((p) => `<li><button type="button" class="file-row" data-feed="${esc(p.feed)}">${beeldVak(p.beeld)}<span class="grow"><b>${esc(p.titel)}</b><small>${esc([p.maker, p.soort].filter(Boolean).join(" · "))}</small></span></button>${p.gevolgd ? `<span class="pod-hier" title="Je volgt deze podcast">${icoon("vink")}</span>` : `<button type="button" class="ghost icoonknop" data-volg="${esc(p.feed)}" aria-label="Volgen">${icoon("plus")}</button>`}</li>`).join("") || `<li class="files-empty">Niets gevonden.</li>`}</ul>${b.knoppen}`;
  }
  async function bewaardScherm() {
    const b = bladen(st.bewaard, perBlad());
    return st.bewaard.length ? `<p class="muted pod-uitleg">${bytes(st.bewaard.reduce((n, a) => n + a.grootte, 0))} op dit toestel. Beluisterde afleveringen gaan hier vanzelf weg.</p><ul class="file-list">${b.deze.map((x) => regel(x)).join("")}</ul>${b.knoppen}` : leeg("download", "Bewaar een aflevering op dit toestel om zonder internet te luisteren.");
  }
  async function podcast(id) {
    const n = perBlad(57, 420), r = await api(`/api/podcasts/${id}?vanaf=${st.blad * n}&aantal=${n}&q=${encodeURIComponent(st.q)}`), p = (st.podcast = r.podcast), b = bladen([], n, r.totaal);
    return `<div class="pod-over">${beeldVak(p.beeld, "geluid", "midden")}<div class="grow"><p class="muted">${esc(p.maker)}</p><div class="row-actions"><button type="button" class="${p.gevolgd ? "ghost" : "primary"}" data-doe="volg">${icoon(p.gevolgd ? "vink" : "plus")}${p.gevolgd ? "Gevolgd" : "Volgen"}</button><button type="button" class="ghost icoonknop" data-doe="podcast" aria-label="Instellingen van deze podcast">${icoon("instellingen")}</button></div></div></div>
      ${p.fout ? `<p class="error">${esc(p.fout)}</p>` : p.tekst ? `<button type="button" class="pod-tekst" data-doe="tekst">${esc(p.tekst)}</button>` : ""}
      ${r.totaal > n || st.q ? `<input type="search" name="q" placeholder="Zoeken in deze podcast" aria-label="Zoeken in deze podcast" value="${esc(st.q)}">` : ""}<ul class="file-list">${r.items.map((x) => regel(x, true)).join("") || '<li class="files-empty">Niets gevonden.</li>'}</ul>${b.knoppen}`;
  }
  const haalAflevering = async (id) => { try { return await api(`/api/podcasts/aflevering/${id}`); } catch (e) { const a = st.bewaard.find((x) => x.id === Number(id)); if (a && e.status !== 404) return a; throw e; } };
  function bewaarKnop(a) {
    const deel = bewaard.voortgang(a.id), hier = st.bewaard.some((b) => b.id === a.id);
    return deel !== undefined ? `<button type="button" class="ghost" data-doe="bewaarstop">${icoon("sluit")}${Math.round(deel * 100)}%</button>` : `<button type="button" class="ghost" data-doe="bewaar" aria-pressed="${hier}">${icoon(hier ? "vink" : "download")}${hier ? "Op dit toestel" : "Bewaren"}</button>`;
  }
  async function aflevering(id) {
    const a = (st.deze = await haalAflevering(id)), speelt = sp.speelt(sleutel(a.id)); st.op.push(a);
    return `<div class="pod-over">${beeldVak(a.beeld, "geluid", "midden")}<div class="grow"><b class="pod-titel">${esc(a.titel)}</b><p class="muted"><a href="#deel/podcasts/p${a.podcastId}">${esc(a.podcast)}</a><br>${esc([dag(a.datum), hoelang(a)].filter(Boolean).join(" · "))}</p></div></div>
      <div class="row-actions pod-acties"><button type="button" class="primary" data-speel="${a.id}">${icoon(speelt ? "pauze" : "speel")}${speelt ? "Pauzeren" : a.plek ? "Verder luisteren" : "Afspelen"}</button><button type="button" class="ghost" data-doe="hierna" aria-pressed="${!!a.hierna}">${icoon(a.hierna ? "vink" : "lijst")}Hierna</button>${bewaard.kan() ? bewaarKnop(a) : ""}<button type="button" class="ghost" data-doe="klaar" aria-pressed="${!!a.klaar}">${icoon(a.klaar ? "vink" : "goed")}Beluisterd</button></div>
      ${a.over?.some((o) => o.waarom === "reclame") ? '<p class="muted pod-uitleg">De reclame in deze aflevering slaan we over.</p>' : ""}<div class="pod-lees">${netjes(a.tekst || a.begin || "")}</div>`;
  }
  /** Tijden in de tekst worden knoppen, webadressen links. */
  const netjes = (tekst) => esc(tekst).replace(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noreferrer noopener">${u.replace(/^https?:\/\/(?:www\.)?/, "")}</a>`)
    .replace(/(^|[\s(\[])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=$|[\s)\].,:;–-])/gm, (_, voor, t) => `${voor}<button type="button" class="link" data-tijd="${t.split(":").reduce((n, x) => n * 60 + Number(x), 0)}">${t}</button>`);

  async function teken() {
    const mij = ++beurt, { sub } = st, soort = /^([pa])(\d+)$/.exec(sub), deel = DELEN.find(([d]) => d === sub);
    for (const a of root.querySelectorAll("[data-deel]")) a.setAttribute("aria-current", a.dataset.deel === sub ? "page" : "false");
    $(".pod-delen").hidden = !!soort; $('[data-doe="terug"]').hidden = !soort; $('[data-doe="keuzes"]').hidden = !!soort;
    let html, op = []; const oud = st.op; st.op = op;
    try {
      st.bewaard = await bewaard.lijst();
      if (!soort) { try { st.alles = await api("/api/podcasts"); sp.spoel(st.alles.keuzes); } catch (e) { if (!st.bewaard.length || e.status === 404) throw e; if (sub !== "bewaard") { if (mij === beurt) ga("bewaard"); return; } } }
      html = soort ? await (soort[1] === "p" ? podcast : aflevering)(soort[2]) : await ({ "": luisteren, volgen, ontdekken, bewaard: bewaardScherm }[sub] ?? luisteren)();
    } catch (e) { html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) { st.op = oud; return; }
    $("h2").textContent = !soort ? "Podcasts" : soort[1] === "p" ? st.podcast?.titel ?? "Podcast" : "Aflevering";
    if (sub === "ontdekken") {
      if (!$(".pod-zoek")) vak.innerHTML = `<form class="pod-zoek"><input type="search" name="zoek" placeholder="Zoek een podcast" aria-label="Zoek een podcast" value="${esc(st.zoek)}"></form><div class="pod-uit"></div>`;
      $(".pod-uit").innerHTML = html; return;
    }
    const actief = document.activeElement?.name === "q"; vak.innerHTML = html;
    if (actief && $("[name=q]")) { const q = $("[name=q]"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }

  // ───────── Spelen ─────────
  /** Zet een aflevering klaar voor de speler. Staat hij op dit toestel, dan speelt die. */
  async function stuk(a) {
    const hier = await bewaard.geluid(a.id);
    return {
      sleutel: sleutel(a.id), titel: a.titel, sub: a.podcast, beeld: a.beeld, url: hier ?? a.url, reserve: hier ? undefined : `/api/podcasts/aflevering/${a.id}/geluid`, link: `deel/podcasts/a${a.id}`,
      plek: a.klaar ? 0 : a.plek, duur: a.duur, over: a.over ?? [], hoofdstukken: a.hoofdstukken ?? [], snelheid: a.snelheid ?? 1,
      async bewaar(plek, duur, klaar) {
        a.plek = klaar ? 0 : plek; a.klaar = klaar; const stand = klaar ? { klaar: true } : { plek: Math.round(plek), duur: Math.round(duur) };
        try { await zet(`/aflevering/${a.id}/stand`, "PUT", stand); } catch { await bewaard.onthoud(a.id, stand); }
        if (klaar) { if (hier) await bewaard.weg(a.id); bij(); }
      },
      async daarna() {
        let v; try { v = (await api(`/api/podcasts/aflevering/${a.id}`)).daarna; } catch { v = (await bewaard.lijst()).find((x) => x.id !== a.id && !x.klaar); }
        return v ? stuk(await haalAflevering(v.id)) : null;
      },
      kies: { snelheid: (s) => (a.podcastId && zet(`/${a.podcastId}`, "PATCH", { snelheid: s }).catch(() => {})) },
    };
  }
  async function speel(id, vanaf) {
    if (vanaf === undefined && sp.wissel(sleutel(id))) return;
    const a = await haalAflevering(id); sp.speel(await stuk(vanaf === undefined ? a : { ...a, plek: vanaf, klaar: false }));
  }
  const bij = () => { clearTimeout(meld); meld = setTimeout(() => { if (st.zichtbaar && !dlg.open && !["q", "zoek"].includes(document.activeElement?.name)) teken(); }, 150); };
  sp.bij(bij);
  addEventListener("online", () => bewaard.stuurStand(api).then(bij, () => {}));

  // ───────── Vensters ─────────
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  function venster(html, bewaar) {
    dlg.innerHTML = `<form>${html}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>${bewaar ? "Annuleren" : "Sluiten"}</button>${bewaar ? '<button class="primary">Opslaan</button>' : ""}</div></form>`;
    dlg.firstChild.onsubmit = async (e) => { e.preventDefault(); try { await bewaar?.(e.target.elements); dlg.close(); await teken(); } catch (err) { $(".error", dlg).textContent = err.message; } };
    dlg.showModal();
  }
  const keus = (naam, label, opties, nu) => `<label>${label}<select name="${naam}">${opties.map(([w, t]) => `<option value="${w}" ${String(w) === String(nu) ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
  const vink = (naam, label, aan) => `<label class="check"><input type="checkbox" name="${naam}" ${aan ? "checked" : ""}> ${label}</label>`;
  const SEC = [5, 10, 15, 30, 45, 60].map((n) => [n, `${n} seconden`]), SNEL = [0.8, 1, 1.2, 1.5, 1.75, 2, 2.5].map((n) => [n, `${String(n).replace(".", ",")}×`]);
  function keuzes() {
    const k = st.alles?.keuzes; if (!k) return;
    venster(`<h3>Instellingen van Podcasts</h3>${keus("na", "Als een aflevering klaar is", [["zelfde", "Verder met dezelfde podcast"], ["nieuw", "Verder met wat nieuw is"], ["hierna", "Alleen wat bij Hierna staat"], ["stop", "Stoppen"]], k.na)}
      <div class="row">${keus("terug", "Terugspoelen", SEC, k.terug)}${keus("vooruit", "Vooruitspoelen", SEC, k.vooruit)}</div>${keus("snelheid", "Snelheid", SNEL, k.snelheid)}${vink("reclame", "Reclame overslaan als de maker aangeeft waar die zit", k.reclame)}
      <div class="row-actions"><button type="button" class="ghost" data-opml>Overnemen uit een andere app</button><a class="btn ghost" href="/api/podcasts/opml" download="podcasts.opml">Lijst downloaden</a></div>`,
    (f) => zet("/keuzes", "PUT", { na: f.na.value, terug: Number(f.terug.value), vooruit: Number(f.vooruit.value), snelheid: Number(f.snelheid.value), reclame: f.reclame.checked }));
    $("[data-opml]", dlg).onclick = opml;
  }
  function instellingen() {
    const p = st.podcast, tijden = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120].map((n) => [n, n ? `${n} seconden` : "Niets"]);
    venster(`<h3>${esc(p.titel)}</h3>${vink("melding", "Melding bij een nieuwe aflevering", p.melding)}${keus("snelheid", "Snelheid", [["", "Gewoon"], ...SNEL], p.snelheid ?? "")}<div class="row">${keus("begin", "Begin overslaan", tijden, p.begin)}${keus("eind", "Einde overslaan", tijden, p.eind)}</div>`,
      (f) => zet(`/${p.id}`, "PATCH", { melding: f.melding.checked, snelheid: f.snelheid.value ? Number(f.snelheid.value) : null, begin: Number(f.begin.value), eind: Number(f.eind.value) }));
  }
  function opml() {
    const i = document.createElement("input"); i.type = "file"; i.accept = ".opml,.xml,text/xml,text/x-opml";
    i.onchange = async () => { try { const r = await zet("/opml", "POST", { opml: await i.files[0].text() }); dlg.close(); melding(r.nieuw ? `${r.nieuw} podcasts erbij. De afleveringen komen er zo aan.` : "Je volgt deze podcasts al."); ga("volgen"); setTimeout(teken, 4000); } catch (e) { melding(e.message); } };
    i.click();
  }

  // ───────── Knoppen ─────────
  const doe = {
    terug: () => (history.length > 1 ? history.back() : ga("")), keuzes, opml, podcast: instellingen,
    tekst: () => venster(`<h3>${esc(st.podcast.titel)}</h3><div class="pod-lees">${netjes(st.podcast.tekst)}</div>`),
    volg: async () => { const p = st.podcast; await zet(`/${p.id}`, "PATCH", { gevolgd: !p.gevolgd }); await teken(); if (p.gevolgd) melding("Je volgt deze podcast niet meer.", async () => { await zet(`/${p.id}`, "PATCH", { gevolgd: true }); await teken(); }); },
    hierna: async () => { const a = st.deze, ids = (await api("/api/podcasts")).hierna.map((x) => x.id); await zet("/hierna", "PUT", { ids: a.hierna ? ids.filter((x) => x !== a.id) : [...ids, a.id] }); await teken(); },
    klaar: async () => { const a = st.deze; if (!a.klaar && sp.nu()?.sleutel === sleutel(a.id)) sp.stop(); await zet(`/aflevering/${a.id}/stand`, "PUT", { klaar: !a.klaar }); await teken(); },
    bewaar: async () => { const a = st.deze; if (st.bewaard.some((b) => b.id === a.id)) { await bewaard.weg(a.id); await teken(); return; } const klaar = bewaard.bewaar(a, () => { if (st.deze?.id === a.id && st.sub === `a${a.id}`) { const k = $('[data-doe^="bewaar"]'); if (k) k.outerHTML = bewaarKnop(a); } }); $('[data-doe="bewaar"]').outerHTML = bewaarKnop(a); await klaar; bij(); },
    bewaarstop: () => bewaard.weg(st.deze.id),
  };
  root.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k) return; const d = k.dataset;
    try {
      if (d.speel) await speel(Number(d.speel));
      else if (d.aflevering) ga(`a${d.aflevering}`); else if (d.podcast) ga(`p${d.podcast}`);
      else if (d.tijd) await speel(st.deze.id, Number(d.tijd));
      else if (d.feed || d.volg) { k.disabled = true; try { const { id } = await zet("", "POST", { feed: d.feed ?? d.volg, volg: !!d.volg }); st.gevonden = null; if (d.feed) ga(`p${id}`); else { melding("Je volgt deze podcast."); await teken(); } } finally { k.disabled = false; } }
      else if (d.lijst) { st.lijst = d.lijst; st.zelf = true; st.blad = 0; await teken(); }
      else if (d.blad) { st.blad += Number(d.blad); await teken(); }
      else if (d.doe) await doe[d.doe]();
    } catch (err) { melding(err.message); }
  });
  root.addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(wacht); st.zoek = e.target.elements.zoek.value.trim(); st.blad = 0; teken(); });
  root.addEventListener("input", (e) => { const { name, value } = e.target; if (!["q", "zoek"].includes(name)) return; clearTimeout(wacht); wacht = setTimeout(() => { st[name] = value.trim(); st.blad = 0; teken(); }, name === "q" ? 300 : 700); });

  return {
    async show(sub = "") { if (sub !== st.sub) { st.blad = 0; st.q = ""; if (vak.innerHTML) vak.innerHTML = ""; } st.sub = sub ?? ""; st.zichtbaar = true; bewaard.stuurStand(api).catch(() => {}); await teken(); },
    leave() { st.zichtbaar = false; }, ververs: () => teken(),
  };
}
