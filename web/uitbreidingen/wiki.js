import { icoon } from "/shared/iconen.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { uitGewoon } from "/shared/wikitekst.js";
import { maakBlad } from "./wiki/blad.js";
import { maakBoom, maakTakken } from "./wiki/boom.js";
import { maakVensters } from "./wiki/vensters.js";
import { titelVan, wanneer, zin } from "./wiki/woorden.js";

/**
 * De wiki (src/wiki): links je ruimtes of de pagina's van de open ruimte, rechts de pagina; op de telefoon één van de twee.
 *
 *   wiki/blad.js       één pagina: lezen, schrijven, bewaren en reacties
 *   wiki/veld.js       het vak waarin je schrijft, met wat er met de regels gebeurt in wiki/bewerken.js en plakken in wiki/plakken.js
 *   wiki/balk.js       de knoppen erbij, invoegen en verwijzen
 *   wiki/lezen.js      van tekst naar opmaak
 *   wiki/vensters.js   nieuw, verplaatsen, labels, versies en alles over een ruimte
 *
 * Het adres is #deel/wiki/<pagina>, #deel/wiki/r<ruimte>, #deel/wiki/r<ruimte>/<label> of #deel/wiki/weg. Met /schrijf erachter begin je meteen te typen.
 */
const REGEL = 53, RIJ = 61, NAAST = 268;

async function maak(kit) {
  const { api, esc, root, melding } = kit, takken = await maakTakken(), smal = () => matchMedia("(max-width: 900px)").matches;
  root.innerHTML = `<div class="wiki"><div class="wiki-links"><div class="uitnodig-plek" id="wikiInvites"></div><div class="wiki-koplinks"></div><input type="search" class="wiki-zoek" autocomplete="off"><div class="wiki-lijst"></div></div><div class="wiki-rechts"><div class="wiki-blad" hidden></div><div class="wiki-anders-plek"></div></div></div>`;
  const $ = (s) => root.querySelector(s), doos = $(".wiki"), kopL = $(".wiki-koplinks"), zoek = $(".wiki-zoek"), lijst = $(".wiki-lijst"), rechts = $(".wiki-anders-plek"), bladEl = $(".wiki-blad");
  /** thuis = ruimtes en wat er net veranderde; ruimte = de open ruimte met zijn pagina's; plek = wat er rechts staat. */
  const st = { thuis: null, ruimte: null, boom: maakBoom([]), plek: "thuis", label: "", soort: "ruimtes", blad: 0, gevonden: null, overal: false, fout: "", weg: null }; let open = false, beurt = 0, straks, zoekt;
  const ga = (sub = "") => { const naar = `#deel/wiki${sub ? `/${sub}` : ""}`; if (location.hash === naar) void toon(sub); else location.hash = naar; };
  const vensters = maakVensters(kit, { ga, ververs: () => ververs(true), ruimtes: () => st.thuis?.ruimtes ?? [] });
  const blad = maakBlad(kit, bladEl, { vensters, ga, terug: () => (history.length > 1 && smal() ? history.back() : ga(st.ruimte ? `r${st.ruimte.id}` : "")), boom: (p) => (st.ruimte?.id === p.ruimte.id ? st.boom : null), labels: (p) => (st.ruimte?.id === p.ruimte.id ? st.ruimte.labels : []),
    veranderd(p) { if (st.ruimte && p.ruimte?.id === st.ruimte.id) { const x = st.ruimte.paginas.find((y) => y.id === p.id); if (!x && p.boven) takken.wissel(p.boven, true); if (x && x.titel !== p.titel) { x.titel = p.titel; tekenLinks(); } } zo(); } });

  // ───────── Links ─────────

  const past = (hoog) => (smal() ? Math.max(4, Math.floor((schermHoogte() - NAAST) / hoog)) : 1e9);
  function perBlad(items, hoog, rij, leeg) {
    const n = past(hoog), max = Math.max(1, Math.ceil(items.length / n)); st.blad = Math.min(st.blad, max - 1); if (!items.length) return leeg;
    return `<ul>${items.slice(st.blad * n, (st.blad + 1) * n).map(rij).join("")}</ul>${max > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${st.blad ? "" : "disabled"}>Vorige</button><span class="muted">${st.blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${st.blad < max - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  const niets = (ic, t, knop = "") => `<div class="files-empty">${icoon(ic)}<span>${t}</span>${knop}</div>`, stip = (r) => kit.delen.omgevingen.stipVan(r.omgeving);
  const ruimteRij = (r) => `<li><a class="wiki-rij" href="#deel/wiki/r${r.id}">${icoon("wiki")}<span class="grow"><b>${esc(r.naam)}</b><small>${esc([r.eigenaar ? `Van ${r.eigenaar}` : r.gedeeld ? "Gedeeld" : "", !r.aantal ? "Nog leeg" : r.aantal === 1 ? "1 pagina" : `${r.aantal} pagina's`].filter(Boolean).join(" · "))}</small></span>${stip(r)}</a></li>`;
  const ruimteNaam = (id) => st.thuis?.ruimtes.find((r) => r.id === id)?.naam ?? "";
  const paginaRij = (p) => `<li><a class="wiki-rij" href="#deel/wiki/${p.id}">${icoon("tekst")}<span class="grow"><b>${esc(titelVan(p))}</b><small>${esc(p.tekst || [p.ruimte ? ruimteNaam(p.ruimte) : p.sub, wanneer(p.gewijzigd ?? p.datum ?? p.op)].filter(Boolean).join(" · "))}</small></span></a></li>`;
  const SOORTEN = [["ruimtes", "Ruimtes"], ["net", "Net gewijzigd"], ["ster", "Met een ster"]];
  const nieuweKnop = (id, naam) => `<button type="button" class="primary" data-doe="${id}">${icoon("plus")}${naam}</button>`;
  function tekenLinks() {
    const r = st.ruimte, woord = zoek.value.trim(), t = st.thuis, stand = lijst.scrollTop;
    kopL.innerHTML = r ? `<div class="files-head"><a class="btn ghost wiki-naar" href="#deel/wiki" data-geen-icoon>${icoon("links")}Alle ruimtes</a><h2>${esc(r.naam)}</h2><button type="button" class="ghost icoonknop" data-doe="ruimte" aria-label="Meer over deze ruimte">${icoon("puntjes")}</button>${r.schrijven ? nieuweKnop("nieuw", "Nieuw") : ""}</div>` : `<div class="files-head"><h2>Wiki</h2>${t?.weg ? `<a class="btn ghost icoonknop" href="#deel/wiki/weg" aria-label="Prullenbak">${icoon("prullenbak")}</a>` : ""}${t?.ruimtes.length ? nieuweKnop("nieuwe-ruimte", "Ruimte") : ""}</div>`;
    zoek.hidden = !t?.ruimtes.length; const hint = r ? "Zoeken in deze ruimte" : "Zoeken in de wiki"; if (zoek.placeholder !== hint) { zoek.placeholder = hint; zoek.setAttribute("aria-label", hint); }
    if (!t) { lijst.innerHTML = `<p class="muted">${esc(st.fout || "Laden…")}</p>`; return; }
    if (woord.length > 1 || st.label) return tekenGevonden();
    if (!r && !t.ruimtes.length) { lijst.innerHTML = begin(); return; }
    if (r) {
      const rijen = st.boom.rijen(takken.open), nu = blad.id();
      lijst.innerHTML = perBlad(rijen, REGEL, ({ p, diep, heeft, open: is }) => `<li class="wiki-tak" style="--diep:${Math.min(6, diep)}" data-id="${p.id}" ${r.schrijven && !smal() ? 'draggable="true"' : ""}>${heeft ? `<button type="button" class="ghost icoonknop" data-tak="${p.id}" aria-expanded="${is}" aria-label="${esc(`Wat onder ${titelVan(p)} staat`)}">${icoon(is ? "omlaag" : "rechts", "klein")}</button>` : '<i class="wiki-punt" aria-hidden="true"></i>'}<a href="#deel/wiki/${p.id}" ${p.id === nu ? 'aria-current="page"' : ""}>${esc(titelVan(p))}</a></li>`, niets("tekst", r.schrijven ? "Hier staat nog niets. Maak de eerste pagina." : "Hier staat nog niets."));
    } else {
      const s = smal() ? st.soort : "ruimtes"; lijst.innerHTML = `${smal() ? `<div class="wiki-chips" role="group" aria-label="Wat je ziet" data-geen-icoon>${SOORTEN.map(([w, n]) => `<button type="button" data-soort="${w}" aria-pressed="${s === w}">${n}</button>`).join("")}</div>` : ""}${s === "ruimtes" ? perBlad(t.ruimtes, RIJ, ruimteRij, "") : perBlad(t[s], RIJ, paginaRij, niets(s === "ster" ? "ster" : "klok", s === "ster" ? "Geef een pagina een ster, dan staat hij hier." : "Er veranderde nog niets."))}`;
    }
    lijst.scrollTop = stand;
  }
  const begin = () => `<div class="wiki-begin">${icoon("wiki")}<h3>Schrijf op wat je wilt bewaren</h3><p class="muted">Zo werkt de verwarming, afspraken van je team, recepten of een verslag. Je schrijft er samen in, en alles is zo terug te vinden.</p><p>Waar gaat je eerste ruimte over?</p><div class="wiki-chips" data-geen-icoon>${["Huis en thuis", "Handleidingen", "Team", "Projecten"].map((n) => `<button type="button" data-begin="${esc(n)}">${n}</button>`).join("")}<button type="button" data-doe="nieuwe-ruimte">Iets anders</button></div></div>`;
  function tekenGevonden() {
    const g = st.gevonden, r = st.ruimte; if (!g) { lijst.innerHTML = '<p class="muted">Zoeken…</p>'; return; }
    lijst.innerHTML = `${st.label ? `<div class="wiki-chips" data-geen-icoon><a class="btn ghost" href="#deel/wiki/r${r.id}" aria-label="${esc(`Niet meer op ${st.label}`)}">${esc(st.label)}${icoon("sluit", "klein")}</a></div>` : ""}${g.fout ? `<p class="error" role="alert">${esc(g.fout)}</p>` : perBlad(g.items, RIJ + 18, paginaRij, niets("zoek", "Niets gevonden."))}${r && !st.label && !st.overal ? '<button type="button" class="link" data-doe="overal">Zoeken in alle ruimtes</button>' : ""}`;
  }
  async function haalGevonden() {
    const mijn = ++zoekt.beurt, q = zoek.value.trim(), p = new URLSearchParams(); if (q.length > 1) p.set("q", q); if (st.label) p.set("label", st.label); if (st.ruimte && !st.overal) p.set("ruimte", st.ruimte.id); if (![...p.keys()].some((k) => k !== "ruimte")) return tekenLinks();
    let g; try { g = await api(`/api/wiki/zoek?${p}`); } catch (err) { g = { items: [], fout: zin(err) }; } if (mijn !== zoekt.beurt) return; st.gevonden = g; tekenLinks();
  }
  zoekt = { beurt: 0, timer: 0 }; zoek.oninput = () => { clearTimeout(zoekt.timer); st.blad = 0; st.overal = false; if (zoek.value.trim().length < 2 && !st.label) { st.gevonden = null; zoekt.beurt++; return tekenLinks(); } zoekt.timer = setTimeout(haalGevonden, 250); };

  // ───────── Rechts, als er geen pagina open is ─────────

  function tekenRechts() {
    const opBlad = st.plek === "blad"; bladEl.hidden = !opBlad; rechts.hidden = opBlad; doos.classList.toggle("open", opBlad || st.plek === "weg"); if (opBlad) return; const t = st.thuis, r = st.ruimte;
    if (st.plek === "weg") return tekenWeg(); if (!t || smal()) { rechts.innerHTML = ""; return; }
    const blok = (naam, items, leeg) => `<section><h3>${naam}</h3>${items.length ? `<ul>${items.slice(0, 8).map(paginaRij).join("")}</ul>` : `<p class="muted">${leeg}</p>`}</section>`;
    rechts.innerHTML = r ? `<div class="wiki-over"><h2>${esc(r.naam)}</h2>${r.uitleg ? `<p>${esc(r.uitleg)}</p>` : ""}<p class="muted">${esc(r.eigenaar ? (r.schrijven ? `Van ${r.eigenaar}. Jij mag meeschrijven.` : `Van ${r.eigenaar}. Jij mag lezen en reageren.`) : r.gedeeld ? "Deze ruimte is gedeeld." : "Alleen jij ziet deze ruimte.")}</p>
        ${r.labels.length ? `<div class="wiki-chips" role="group" aria-label="Labels" data-geen-icoon>${r.labels.slice(0, 30).map((l) => `<a class="btn ghost" href="#deel/wiki/r${r.id}/${encodeURIComponent(l.label)}">${esc(l.label)} <small>${l.aantal}</small></a>`).join("")}</div>` : ""}<div class="wiki-twee">${blok("Net gewijzigd", [...r.paginas].sort((a, b) => b.op - a.op), "Er staat nog niets in deze ruimte.")}</div></div>`
      : t.ruimtes.length ? `<div class="wiki-over"><div class="wiki-twee">${blok("Net gewijzigd", t.net, "Er veranderde nog niets.")}${blok("Met een ster", t.ster, "Geef een pagina een ster, dan staat hij hier.")}</div></div>` : "";
  }
  function tekenWeg() {
    const w = st.weg, n = past(RIJ); rechts.innerHTML = `<div class="wiki-over"><div class="files-head"><button type="button" class="ghost icoonknop" data-doe="terug" aria-label="Terug">${icoon("links")}</button><h2>Prullenbak</h2></div>${!w ? '<p class="muted">Laden…</p>' : w.items.length ? `<p class="muted">Na ${w.dagen} dagen gaat het vanzelf definitief weg.</p><ul>${w.items.slice(0, Math.max(n - 1, 4)).map((x) => `<li class="wiki-rij">${icoon(x.soort === "ruimte" ? "wiki" : "tekst")}<span class="grow"><b>${esc(x.naam || "Zonder titel")}</b><small>${esc([x.soort === "ruimte" ? "Ruimte" : x.in, wanneer(x.op), x.aantal ? (x.aantal === 1 ? "met 1 pagina eronder" : `met ${x.aantal} pagina's eronder`) : ""].filter(Boolean).join(" · "))}</small></span><button type="button" class="ghost" data-zet="${x.soort}/${x.id}">Terugzetten</button><button type="button" class="ghost icoonknop" data-wis="${x.soort}/${x.id}" aria-label="Definitief verwijderen">${icoon("prullenbak")}</button></li>`).join("")}</ul>` : niets("prullenbak", "De prullenbak is leeg.")}</div>`;
  }

  // ───────── Ophalen ─────────

  async function haal() { const mijn = ++beurt; try { const t = await api("/api/wiki"); if (mijn !== beurt) return; st.thuis = t; st.fout = ""; } catch (err) { if (mijn !== beurt) return; st.fout = zin(err); if (!st.thuis) tekenLinks(); throw err; } }
  async function haalRuimte(id) { const r = await api(`/api/wiki/ruimtes/${id}`); if (st.gevraagd !== id) return; st.ruimte = r; st.boom = maakBoom(r.paginas); }
  const kies = (id) => { if (st.gevraagd === id) return; st.gevraagd = id; if (st.ruimte?.id !== id) { st.ruimte = null; st.boom = maakBoom([]); st.blad = 0; zoek.value = ""; st.gevonden = null; } };
  /** Alles opnieuw, behalve waar je net in schrijft. */
  async function ververs(alles = false) { await Promise.all([haal(), st.gevraagd ? haalRuimte(st.gevraagd).catch((err) => { if (err.status !== 404) throw err; st.gevraagd = null; st.ruimte = null; if (st.plek === "ruimte") ga(); }) : null, st.plek === "weg" ? haalWeg() : null, alles || st.plek === "blad" ? blad.ververs() : null]); teken(); }
  async function haalWeg() { st.weg = await api("/api/wiki/weg"); }
  const zo = () => { clearTimeout(straks); straks = setTimeout(() => ververs().catch(() => {}), 400); }, teken = () => { tekenLinks(); tekenRechts(); };

  async function toon(sub) {
    const [een = "", twee = ""] = sub.split("/"), ruimteNr = /^r(\d+)$/.exec(een), nr = /^\d+$/.test(een) ? Number(een) : null; open = true;
    if (nr) {
      st.plek = "blad"; st.label = ""; tekenRechts(); const p = await blad.open(nr, { schrijven: twee === "schrijf" }).catch((err) => { if (err.status !== 404) throw err; melding("Deze pagina is er niet meer, of je mag er niet bij."); ga(); }); if (twee) history.replaceState(null, "", `#deel/wiki/${nr}`); if (!p || blad.id() !== nr) return;
      kies(p.ruimte.id); if (!st.ruimte || !st.boom.heeft(nr) && !p.sjabloon) await haalRuimte(p.ruimte.id).catch(() => {}); for (const x of st.boom.pad(nr)) takken.wissel(x.id, true); if (!st.thuis) await haal().catch(() => {}); teken(); lijst.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); return;
    }
    await blad.dicht(); st.plek = een === "weg" ? "weg" : ruimteNr ? "ruimte" : "thuis"; const label = ruimteNr ? decodeURIComponent(twee) : ""; if (label !== st.label) { st.label = label; st.blad = 0; st.gevonden = null; }
    if (ruimteNr) kies(Number(ruimteNr[1])); else { kies(null); st.ruimte = null; } teken(); void blad.stuurKladden(); kit.delen.gezin.refresh();
    await ververs().catch((err) => { if (err.status) melding(err.message); }); if (st.label) await haalGevonden();
  }

  // ───────── Knoppen ─────────

  const doe = async (werk) => { try { await werk(); } catch (err) { melding(zin(err)); } };
  const eerste = async (r) => { if (!r) return; await ververs(); ga(`r${r.id}`); };
  const KNOP = {
    nieuw: async () => { const nu = blad.pagina(), p = await vensters.nieuw({ ruimte: st.ruimte.id, boven: nu && !nu.sjabloon ? nu.id : null }); if (p) { if (p.boven) takken.wissel(p.boven, true); ga(`${p.id}/schrijf`); } }, "nieuwe-ruimte": async () => eerste(await vensters.nieuweRuimte()),
    ruimte: () => vensters.ruimte(st.ruimte), overal: () => { st.overal = true; return haalGevonden(); }, terug: () => (history.length > 1 ? history.back() : ga()),
  };
  doos.addEventListener("click", (e) => {
    if (bladEl.contains(e.target)) return; const k = e.target.closest("button"), d = k?.dataset; if (!d) return;
    if (d.tak) { takken.wissel(Number(d.tak)); tekenLinks(); lijst.querySelector(`[data-tak="${d.tak}"]`)?.focus(); } else if (d.blad) { st.blad += Number(d.blad); tekenLinks(); } else if (d.soort) { st.soort = d.soort; st.blad = 0; tekenLinks(); lijst.querySelector(`[data-soort="${d.soort}"]`)?.focus(); }
    else if (d.begin) void doe(async () => { k.disabled = true; await eerste(await api("/api/wiki/ruimtes", { method: "POST", body: { naam: d.begin } })); }); else if (d.zet) void doe(async () => { await api(`/api/wiki/weg/${d.zet}/terug`, { method: "POST", body: {} }); await ververs(); melding("Het staat weer waar het stond."); });
    else if (d.wis) { if (confirm("Dit is daarna echt weg. Doorgaan?")) void doe(async () => { await api(`/api/wiki/weg/${d.wis}`, { method: "DELETE" }); await ververs(); }); } else if (KNOP[d.doe]) void doe(KNOP[d.doe]);
  });
  // Op de computer: een pagina naar een andere plek slepen. Zonder muis gaat dat met Verplaatsen in het menu van de pagina.
  let sleep = null; const takBij = (e) => e.target.closest?.(".wiki-tak"), hoe = (li, e) => { const v = li.getBoundingClientRect(), y = (e.clientY - v.top) / v.height; return y < .3 ? "voor" : "in"; }, wis = () => { for (const x of lijst.querySelectorAll(".voor, .in")) x.classList.remove("voor", "in"); };
  lijst.addEventListener("dragstart", (e) => { const li = takBij(e); if (!li) return; sleep = Number(li.dataset.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", titelVan(st.boom.pagina(sleep))); }); lijst.addEventListener("dragend", () => { sleep = null; wis(); });
  lijst.addEventListener("dragover", (e) => { const li = takBij(e); if (!sleep) return; wis(); const id = Number(li?.dataset.id); if (li && (id === sleep || st.boom.pad(id).some((x) => x.id === sleep))) return; e.preventDefault(); li?.classList.add(hoe(li, e)); });
  lijst.addEventListener("drop", (e) => { const li = takBij(e), id = sleep; if (!id) return; e.preventDefault(); wis(); sleep = null; const naar = li && st.boom.pagina(Number(li.dataset.id)), body = !naar ? { boven: null } : hoe(li, e) === "voor" ? { boven: naar.boven ?? null, voor: naar.id } : { boven: naar.id }; if (body.boven && body.boven === naar?.id) takken.wissel(naar.id, true); void doe(async () => { await api(`/api/wiki/paginas/${id}/plek`, { method: "POST", body }); await ververs(true); }); });
  addEventListener("online", () => { if (open) void blad.stuurKladden().then(() => ververs(true)).catch(() => {}); }); addEventListener("resize", () => { if (open && !blad.schrijft() && !root.contains(document.activeElement)) teken(); });

  return {
    show: (sub = "") => toon(sub), leave() { open = false; void blad.weg(); }, ververs: () => ververs(true),
    /** Een ander onderdeel wil iets als pagina bewaren: gewone tekst, geen opmaak. Geeft { id, titel, naar }, of null als iemand het laat. */
    async nieuw({ titel = "", tekst = "" } = {}) { if (!st.thuis) await haal(); const p = await vensters.nieuw({ titel, tekst: uitGewoon(tekst) }); return p && { id: String(p.id), titel: titelVan(p), naar: `#deel/wiki/${p.id}` }; },
  };
}

/** Hoe dit onderdeel in de app komt: zie web/features/uitbreidingen.js. */
export const onderdeel = { maak, stijl: true };
