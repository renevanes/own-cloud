import { icoon } from "/shared/iconen.js";
import { deelScherm, leeg, smal } from "/shared/deelscherm.js";
import { bewaarplek } from "/shared/bewaren.js";
import { kleineKaft, leesEpub } from "./ereader/epub.js";
import { lezer } from "./ereader/lezer.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { plat } from "/shared/plat.js";

export const onderdeel = { maak: createEreader, stijl: true };
const MAP = "Boeken", inhoudVan = (b) => `/api/bestanden/${b.id}/inhoud/${encodeURIComponent(b.naam)}`;
const bewaard = bewaarplek("ereader", { haal: inhoudVan, stand: (id) => `/api/ereader/${id}/plek`, soort: "application/epub+zip" });

/** Geen verbinding, of je cloud is even weg (dan antwoordt sw.js met 503). */
const zonderNet = (e) => !e.status || e.status >= 502;

/** E-reader (src/luisteren/ereader.ts). De boeken staan in Bestanden; #deel/ereader/b12 is een open boek. */
export function createEreader(kit) {
  const { root, api, esc, melding } = kit, ds = deelScherm(kit, { id: "ereader", titel: "E-reader", delen: [["", "Boeken"]] }), { $, vak, ga } = ds;
  const st = { sub: "", boeken: [], hier: [], q: "", open: null, zonder: false }; let beurt = 0, wacht;
  const zet = (url, method, body) => api(`/api/ereader${url}`, { method, body });

  // ───────── De boekenkast ─────────
  async function haal() {
    st.hier = await bewaard.lijst();
    try { st.boeken = (await api("/api/ereader")).boeken; st.zonder = false; } catch (e) { if (!st.hier.length || !zonderNet(e)) throw e; st.boeken = st.hier; st.zonder = true; }
  }
  const tegel = (b) => `<div class="boek-tegel"><button type="button" data-boek="${b.id}"><span class="boek-kaft">${b.kaft && !st.zonder ? `<img src="${esc(b.kaft)}" alt="" loading="lazy">` : `<i>${esc(b.titel)}</i>`}</span><b>${esc(b.titel)}</b><small>${b.klaar ? "Uitgelezen" : b.gelezen ? `${Math.round(b.deel * 100)}%` : esc(b.maker) || "Nog niet begonnen"}</small></button><button type="button" class="ghost icoonknop boek-meer" data-meer="${b.id}" aria-label="Meer over ${esc(b.titel)}">${icoon("puntjes")}</button></div>`;
  async function kast() {
    await haal();
    const l = st.boeken.filter((b) => plat(`${b.titel} ${b.maker}`).includes(plat(st.q))), b = ds.bladen(l, smal() ? 3 * Math.max(1, Math.floor((schermHoogte() - 300) / (innerWidth / 3 * 1.35 + 50))) : 40);
    const erbij = `<button type="button" class="primary" data-doe="erbij">${icoon("plus")}Boek toevoegen</button>`;
    if (!st.boeken.length) return leeg("boek", "Zet hier je eigen boeken neer (epub). Ze komen in Bestanden, in de map Boeken.", erbij);
    return `<div class="boek-kop">${st.boeken.length > 6 || st.q ? `<input type="search" name="q" placeholder="Zoeken" aria-label="Zoeken in je boeken" value="${esc(st.q)}">` : '<span class="grow"></span>'}${st.zonder ? "" : erbij}</div>${st.zonder ? '<p class="muted ds-uitleg">Geen verbinding. Dit zijn de boeken op dit apparaat.</p>' : ""}<div class="boek-tegels">${b.deze.map(tegel).join("") || '<p class="muted">Niets gevonden.</p>'}</div>${b.knoppen}`;
  }
  async function teken() {
    const mij = ++beurt; let html; try { html = await kast(); } catch (e) { html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) return; ds.kop("", "E-reader"); const q = document.activeElement?.name === "q"; vak.innerHTML = html; if (q && $("[name=q]")) { const v = $("[name=q]"); v.focus(); v.setSelectionRange(v.value.length, v.value.length); }
  }

  // ───────── Een boek ─────────
  const gegevensVan = async (epub) => ({ titel: (epub.titel || "").slice(0, 300), maker: epub.maker.slice(0, 300), kaft: await kleineKaft(await epub.kaft()) });
  async function open(id) {
    const mij = ++beurt; ds.kop("", "E-reader"); vak.innerHTML = '<p class="muted ds-leeg">Het boek gaat open…</p>';
    let g; const hier = (await bewaard.lijst()).find((b) => b.id === id);
    await bewaard.stuurStand(api).catch(() => {});
    try { g = await api(`/api/ereader/${id}`); } catch (e) { if (!hier || !zonderNet(e)) throw e; g = { ...hier, merken: hier.merken ?? [] }; }
    let bestand = await bewaard.bestand(id);
    if (!bestand) { const r = await fetch(inhoudVan(g)); if (!r.ok) throw new Error("Het boek kon niet worden opgehaald."); bestand = await r.blob(); }
    const epub = await leesEpub(await bestand.arrayBuffer()); if (mij !== beurt) { epub.sluit(); return; }
    if (!g.bekend && navigator.onLine) { const x = await gegevensVan(epub).catch(() => null); if (x) { x.titel ||= g.titel; Object.assign(g, await zet(`/${id}`, "PUT", x).catch(() => ({ titel: x.titel }))); } }
    if (mij !== beurt) { epub.sluit(); return; }
    const l = (st.open = lezer({ esc, melding, ds }, {
      boek: epub, gegevens: g, sluit: () => (history.length > 1 ? history.back() : ga()),
      bewaar: async (p) => { try { await zet(`/${id}/plek`, "PUT", p); } catch (e) { if (zonderNet(e)) await bewaard.onthoud(id, p); } },
      merk: async (m) => (await zet(`/${id}/merken`, "POST", m)).merken, merkWeg: async (m) => (await zet(`/merken/${m}`, "DELETE")).merken,
    }));
    document.body.append(l.el); document.body.classList.add("leest"); vak.innerHTML = ""; await l.begin();
  }
  function dicht() { st.open?.sluit(); st.open = null; document.body.classList.remove("leest"); }

  // ───────── Toevoegen en weghalen ─────────
  async function erbij(lijst) {
    const goed = [...lijst].filter((f) => /\.epub$/i.test(f.name)); if (!goed.length) return melding("Alleen boeken in epub kunnen hier open.");
    const knop = $('[data-doe="erbij"]'); if (knop) { knop.disabled = true; knop.textContent = "Toevoegen…"; }
    let fout = "", gelukt = 0; const { id: map } = await api("/api/bestanden/map", { method: "POST", body: { naam: MAP, hergebruik: true } });
    for (const f of goed) {
      try {
        const epub = await leesEpub(await f.arrayBuffer()), x = await gegevensVan(epub); epub.sluit();
        const vorm = new FormData(); vorm.append("bestand", f, f.name); const r = await fetch(`/api/bestanden/upload?map=${map}`, { method: "POST", body: vorm }), uit = await r.json().catch(() => null);
        const klaar = r.ok && uit?.[0]; if (!klaar?.id) throw new Error(klaar?.fout ?? uit?.error ?? "Uploaden lukte niet.");
        x.titel ||= f.name.replace(/\.epub$/i, ""); await zet(`/${klaar.id}`, "PUT", x); gelukt++;
      } catch (e) { fout = `${f.name}: ${e.message}`; }
    }
    await teken(); if (fout) melding(fout); else melding(gelukt === 1 ? "Het boek staat erbij." : `${gelukt} boeken staan erbij.`);
  }
  function meer(b) {
    const hier = st.hier.some((x) => x.id === b.id), f = ds.venster(`<h3>${esc(b.titel)}</h3><p class="muted">${esc(b.maker)}</p><div class="boek-acties">
      ${bewaard.kan() && !st.zonder ? `<button type="button" class="ghost" data-actie="hier">${icoon(hier ? "sluit" : "download")}${hier ? "Van dit apparaat halen" : "Op dit apparaat bewaren"}</button>` : ""}
      ${st.zonder ? "" : `<button type="button" class="ghost" data-actie="klaar">${icoon("vink")}${b.klaar ? "Opnieuw beginnen" : "Uitgelezen"}</button><button type="button" class="ghost" data-actie="weg">${icoon("prullenbak")}Naar de prullenbak</button>`}</div>`);
    f.onclick = async (e) => {
      const k = e.target.closest("[data-actie]"); if (!k) return; k.disabled = true;
      try {
        if (k.dataset.actie === "hier") { if (hier) await bewaard.weg(b.id); else { k.textContent = "Bewaren…"; await bewaard.bewaar({ ...b, ...(await api(`/api/ereader/${b.id}`)) }); melding("Dit boek kun je nu ook zonder internet lezen."); } }
        if (k.dataset.actie === "klaar") await zet(`/${b.id}/plek`, "PUT", { hoofdstuk: 0, teken: 0, deel: b.klaar ? 0 : 1, klaar: !b.klaar });
        if (k.dataset.actie === "weg") { await api(`/api/bestanden/${b.id}`, { method: "DELETE" }); await bewaard.weg(b.id).catch(() => {}); melding("Het boek staat in de prullenbak van Bestanden.", async () => { await api(`/api/bestanden/${b.id}/terugzetten`, { method: "POST" }); await teken(); }); }
        ds.dlg.close(); await teken();
      } catch (err) { k.disabled = false; $(".error", ds.dlg).textContent = err.message; }
    };
  }
  root.addEventListener("click", async (e) => {
    const d = e.target.closest("button")?.dataset; if (!d) return;
    try {
      if (d.boek) ga(`b${d.boek}`); else if (d.meer) meer(st.boeken.find((b) => b.id === Number(d.meer)));
      else if (d.blad) { ds.blad += Number(d.blad); await teken(); }
      else if (d.doe === "erbij") { const i = Object.assign(document.createElement("input"), { type: "file", multiple: true, accept: ".epub,application/epub+zip" }); i.onchange = () => erbij(i.files).catch((err) => { melding(err.message); teken(); }); i.click(); }
    } catch (err) { melding(err.message); }
  });
  root.addEventListener("input", (e) => { if (e.target.name !== "q") return; clearTimeout(wacht); wacht = setTimeout(() => { st.q = e.target.value.trim(); ds.blad = 0; teken(); }, 200); });

  return {
    async show(sub = "") {
      dicht(); st.sub = sub ?? ""; const m = /^b(\d+)$/.exec(st.sub);
      if (!m) { bewaard.stuurStand(api).catch(() => {}); return teken(); }
      try { await open(Number(m[1])); } catch (e) { dicht(); ds.kop("", "E-reader", true); vak.innerHTML = leeg("fout", esc(e.message)); }
    },
    leave() { beurt++; dicht(); },
    async ververs() { if (!st.open && !ds.dlg.open && !st.sub) await teken(); },
  };
}
