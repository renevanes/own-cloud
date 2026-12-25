import { icoon } from "/shared/iconen.js";
import { chips, deelScherm, leeg } from "/shared/deelscherm.js";
import { beeldVak } from "/shared/speler.js";
import { voorlezer } from "/shared/voorlezen.js";

export const onderdeel = { maak: createNieuws, stijl: true };
const DELEN = [["", "Nieuws"], ["bewaard", "Bewaard"], ["bronnen", "Bronnen"]];

/** Nieuws (src/luisteren/nieuws.ts). Adressen: #deel/nieuws/n12 is een bericht. */
export function createNieuws(kit) {
  const { root, api, esc, melding } = kit, ds = deelScherm(kit, { id: "nieuws", titel: "Nieuws", delen: DELEN }), { $, vak, dlg, ga } = ds, stem = voorlezer();
  const st = { sub: "", bron: 0, alles: false, q: "", items: [], totaal: 0, bronnen: [], bekend: [], deze: null, zichtbaar: false };
  let beurt = 0, wacht, gehaald = 0;
  const zet = (url, method, body) => api(`/api/nieuws${url}`, { method, body });
  const wanneer = (ms) => { const m = Math.round((Date.now() - ms) / 60_000), d = new Date(ms); return m < 1 ? "Zojuist" : m < 60 ? `${m} min geleden` : m < 12 * 60 ? `${Math.round(m / 60)} uur geleden` : d.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" }); };

  // ───────── Schermen ─────────
  const regel = (b) => `<li class="${b.gelezen ? "klaar" : ""}"><button type="button" class="file-row" data-bericht="${b.id}"><span class="grow"><b>${esc(b.titel)}</b><small>${esc(b.bron)} · ${wanneer(b.datum)}</small></span>${b.beeld ? beeldVak(b.beeld, "nieuws") : ""}</button></li>`;
  const hoeveel = () => ds.past(71, 325, 20);
  async function haal() {
    const n = hoeveel(), lijst = st.sub === "bewaard" ? "bewaard" : st.alles ? "alles" : "nieuw";
    const r = await api(`/api/nieuws?lijst=${lijst}&aantal=${n}&vanaf=${ds.blad * n}&q=${encodeURIComponent(st.q)}${st.bron && lijst !== "bewaard" ? `&bron=${st.bron}` : ""}`);
    if (ds.blad && !r.items.length) { ds.blad = 0; return haal(); }
    Object.assign(st, { items: r.items, totaal: r.totaal, bronnen: r.bronnen }); return ds.bladen([], n, r.totaal).knoppen;
  }
  async function krant() {
    if (st.bron && st.bronnen.length && !st.bronnen.some((b) => b.id === st.bron)) st.bron = 0;
    const knoppen = await haal();
    if (!st.bronnen.length) return leeg("nieuws", "Kies de sites die je wilt lezen. Hun nieuws komt dan vanzelf hier binnen.", `<button type="button" class="primary" data-doe="begin">Beginnen met NOS en NU.nl</button><a class="btn ghost" href="#deel/nieuws/bronnen">Zelf kiezen</a>`);
    const keuze = [[0, "Alles"], ...st.bronnen.map((b) => [b.id, `${esc(b.naam)}${b.nieuw ? ` (${b.nieuw})` : ""}`])];
    return `${st.bronnen.length > 1 ? chips("bron", keuze, st.bron) : ""}<ul class="file-list">${st.items.map(regel).join("") || `<li class="files-empty">${st.alles ? "Hier staat nog niets." : "Je bent helemaal bij."}</li>`}</ul>${knoppen}
      <div class="row-actions nieuws-onder">${st.alles || !st.totaal ? "" : `<button type="button" class="ghost" data-doe="gelezen">${icoon("vink")}Alles gelezen</button>`}<button type="button" class="ghost" data-doe="alles" aria-pressed="${st.alles}">${st.alles ? "Alleen nieuw" : "Ook gelezen"}</button></div>`;
  }
  async function bewaard() {
    const knoppen = await haal();
    return st.totaal || st.q ? `<input type="search" name="q" placeholder="Zoeken in bewaard" aria-label="Zoeken in bewaard" value="${esc(st.q)}"><ul class="file-list">${st.items.map(regel).join("") || '<li class="files-empty">Niets gevonden.</li>'}</ul>${knoppen}` : leeg("bewaar", "Bewaar een bericht om het later te lezen. Het blijft hier staan, ook als de site het weghaalt.");
  }
  async function bronnen() {
    const r = await api("/api/nieuws/bronnen"); Object.assign(st, r);
    const rij = [...r.bronnen.map((b) => `<li><button type="button" class="file-row" data-instel="${b.id}"><span class="grow"><b>${esc(b.naam)}</b><small class="${b.fout ? "error" : ""}">${esc(b.fout ?? b.url.replace(/^https?:\/\/(?:www\.)?/, ""))}</small></span></button><span class="pod-hier">${icoon("vink")}</span></li>`),
      ...r.bekend.filter((b) => !b.gevolgd).map((b) => `<li><div class="file-row"><span class="grow"><b>${esc(b.naam)}</b></span></div><button type="button" class="ghost" data-volg="${esc(b.url)}">Volgen</button></li>`)], b = ds.bladen(rij, ds.past(66, 350));
    return `<form class="nieuws-erbij"><input name="url" placeholder="Adres van een andere site" aria-label="Adres van een andere site" inputmode="url" autocapitalize="off" autocomplete="off" required><button class="primary">Volgen</button></form>
      <ul class="file-list">${b.deze.join("")}</ul>${b.knoppen}<div class="row-actions nieuws-onder"><button type="button" class="ghost" data-doe="opml">Lijst overnemen</button>${r.bronnen.length ? '<a class="btn ghost" href="/api/nieuws/opml" download="nieuws.opml">Lijst downloaden</a>' : ""}</div>`;
  }
  const tekstVan = (b) => b.tekst.map((x) => (x.s === "h" ? `<h3>${esc(x.t)}</h3>` : `<p>${esc(x.t)}</p>`)).join("") || '<p class="muted">De site geeft hier alleen de titel.</p>';
  /** Engels of Nederlands? De gewone woordjes verraden het. */
  const taalVan = (b) => { const t = ` ${b.titel} ${b.tekst.map((x) => x.t).join(" ")} `.toLowerCase(), n = (r) => (t.match(r) ?? []).length; return n(/ (?:the|and|of|is|was|with) /g) > n(/ (?:de|het|een|en|van|met) /g) ? "en" : "nl"; };
  const plek = () => st.items.findIndex((x) => x.id === st.deze?.id);
  async function bericht(id) {
    let b = await api(`/api/nieuws/${id}`);
    if (!b.gelezen) { b = await zet(`/${id}`, "PATCH", { gelezen: true }); const x = st.items.find((y) => y.id === b.id); if (x) x.gelezen = true; }
    st.deze = b; const i = plek();
    return `<article class="nieuws-bericht"><h2>${esc(b.titel)}</h2><p class="muted">${esc([b.bron, b.maker, wanneer(b.datum)].filter(Boolean).join(" · "))}</p>
      <div class="row-actions pod-acties"><button type="button" class="ghost" data-doe="bewaar" aria-pressed="${b.bewaard}">${icoon(b.bewaard ? "vink" : "bewaar")}${b.bewaard ? "Bewaard" : "Bewaren"}</button>${b.link && !b.heel ? `<button type="button" class="ghost" data-doe="heel">${icoon("tekst")}Hele artikel</button>` : ""}${stem.kan ? `<button type="button" class="ghost" data-doe="voor">${icoon("voorlezen")}Voorlezen</button>` : ""}${b.link ? `<a class="btn ghost" href="${esc(b.link)}" target="_blank" rel="noreferrer noopener">${icoon("extern")}Op de site</a>` : ""}</div>
      ${b.beeld ? `<img class="nieuws-beeld" src="${esc(b.beeld)}" alt="" referrerpolicy="no-referrer">` : ""}<div class="nieuws-tekst">${tekstVan(b)}</div></article>
      ${st.items.length > 1 && i >= 0 ? `<div class="files-pager"><button type="button" class="ghost" data-naar="${st.items[i - 1]?.id ?? ""}" ${i > 0 ? "" : "disabled"}>Vorige</button><button type="button" class="ghost" data-naar="${st.items[i + 1]?.id ?? ""}" ${i < st.items.length - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  async function teken() {
    const mij = ++beurt, { sub } = st, n = /^n(\d+)$/.exec(sub); let html;
    try { html = n ? await bericht(n[1]) : await ({ "": krant, bewaard, bronnen }[sub] ?? krant)(); } catch (e) { html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) return;
    ds.kop(sub, n ? st.deze?.bron : undefined, !!n);
    const actief = ["q", "url"].includes(document.activeElement?.name) && document.activeElement, oud = actief && { naam: actief.name, w: actief.value }; vak.innerHTML = html;
    const terug = oud && $(`[name=${oud.naam}]`); if (terug) { terug.value = oud.w; terug.focus(); }
  }

  // ───────── Knoppen ─────────
  function instellingen(b) {
    ds.venster(`<h3>${esc(b.naam)}</h3><label>Naam<input name="naam" maxlength="120" value="${esc(b.naam)}" required></label>
      <label>Alleen berichten met een link die zo begint<input name="alleen" maxlength="200" value="${esc(b.alleen)}" placeholder="Alles" autocapitalize="off"></label><p class="muted">Laat leeg voor alles. Voorbeeld: site.nl/nieuws/</p><button type="button" class="ghost" data-weg>${icoon("prullenbak")}Niet meer volgen</button>`,
    (f) => zet(`/bronnen/${b.id}`, "PATCH", { naam: f.naam.value, alleen: f.alleen.value }), { daarna: teken });
    $("[data-weg]", dlg).onclick = async () => {
      try { await zet(`/bronnen/${b.id}`, "DELETE"); dlg.close(); await teken(); melding("Je volgt deze site niet meer. Wat je bewaarde blijft.", async () => { await zet("/bronnen", "POST", { url: b.url, naam: b.naam, alleen: b.alleen }); await teken(); }); } catch (e) { $(".error", dlg).textContent = e.message; }
    };
  }
  const doe = {
    begin: async () => { const { bekend } = await api("/api/nieuws/bronnen"); await Promise.all(bekend.filter((b) => b.eerste).map((b) => zet("/bronnen", "POST", { url: b.url }))); await teken(); },
    alles: () => { st.alles = !st.alles; ds.blad = 0; return teken(); },
    gelezen: async () => { const r = await zet("/gelezen", "POST", { tot: Date.now(), ...(st.bron ? { bron: st.bron } : {}) }); ds.blad = 0; await teken(); melding(r.aantal === 1 ? "1 bericht gelezen." : `${r.aantal} berichten gelezen.`, async () => { await zet("/ongelezen", "POST", { op: r.op }); await teken(); }); },
    bewaar: async () => { await zet(`/${st.deze.id}`, "PATCH", { bewaard: !st.deze.bewaard }); await teken(); },
    /** De titel en dan de tekst. Nog een keer tikken pauzeert. */
    voor: () => {
      if (st.leest === st.deze.id && stem.bezig()) return stem.leest() ? stem.pauze() : stem.speel();
      const b = st.deze, los = (t) => t.match(/[^.!?]+[.!?]*["”']?\s*/g) ?? [t], knop = (n) => { const k = $('[data-doe="voor"]'); if (k && st.deze?.id === b.id) k.innerHTML = `${icoon(n ? "pauze" : "voorlezen")}${n ? "Pauzeren" : "Voorlezen"}`; }, weg = () => { st.leest = 0; knop(false); };
      st.leest = b.id;
      return stem.start({ zinnen: [b.titel, ...b.tekst.flatMap((x) => los(x.t))].filter((t) => /[\p{L}\p{N}]/u.test(t)).map((t) => ({ t: t.trim().slice(0, 3000) })), taal: taalVan(b), titel: b.titel, sub: b.bron, bij: (_, leest) => knop(leest), klaar: weg, gestopt: weg, fout: (t) => { weg(); melding(t); } });
    },
    heel: async () => { await zet(`/${st.deze.id}/heel`, "POST"); await teken(); },
    opml: async () => { const f = await ds.kiesBestand(".opml,.xml,text/xml,text/x-opml"), r = await zet("/opml", "POST", { opml: await f.text() }); melding(r.nieuw ? `${r.nieuw} sites erbij. Het nieuws komt er zo aan.` : "Je volgt deze sites al."); await teken(); },
  };
  const volg = async (url, knop) => { knop.disabled = true; try { await zet("/bronnen", "POST", { url }); await teken(); } finally { knop.disabled = false; } };
  root.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k) return; const d = k.dataset;
    try {
      if (d.bericht) ga(`n${d.bericht}`);
      else if (d.naar) location.replace(`#deel/nieuws/n${d.naar}`); // Terug gaat dan in één keer naar de lijst
      else if (d.bron) { st.bron = Number(d.bron); ds.blad = 0; await teken(); }
      else if (d.blad) { ds.blad += Number(d.blad); await teken(); }
      else if (d.volg) await volg(d.volg, k);
      else if (d.instel) instellingen(st.bronnen.find((b) => b.id === Number(d.instel)));
      else if (d.doe) { k.disabled = true; try { await doe[d.doe](); } finally { k.disabled = false; } }
    } catch (err) { melding(err.message); }
  });
  root.addEventListener("submit", async (e) => { e.preventDefault(); const f = e.target; if (!f.elements.url) return; try { const url = f.elements.url.value.trim(); await volg(url, f.querySelector("button")); $("[name=url]").value = ""; melding("Je volgt deze site."); } catch (err) { melding(err.message); } });
  root.addEventListener("input", (e) => { if (e.target.name !== "q") return; clearTimeout(wacht); wacht = setTimeout(() => { st.q = e.target.value.trim(); ds.blad = 0; teken(); }, 300); });
  const haalNieuw = () => { if (Date.now() - gehaald < 60_000) return null; gehaald = Date.now(); return zet("/ververs", "POST").catch(() => {}); };

  return {
    async show(sub = "") {
      const lijst = !/^n\d/.test(sub ?? ""); if (sub !== st.sub) { if (lijst && !/^n\d/.test(st.sub)) ds.blad = 0; if (lijst) st.q = ""; vak.innerHTML = ""; root.closest(".tab, section")?.scrollTo?.(0, 0); }
      if (st.leest && sub !== `n${st.leest}`) stem.stop(); st.sub = sub ?? ""; st.zichtbaar = true; await teken();
    },
    leave() { st.zichtbaar = false; if (st.leest) stem.stop(); },
    /** De knop Verversen kijkt ook bij de sites zelf. Een open bericht blijft staan. */
    async ververs() { await haalNieuw(); if (!dlg.open && !/^n\d/.test(st.sub)) await teken(); },
  };
}
