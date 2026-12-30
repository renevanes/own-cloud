import { icoon } from "/shared/iconen.js";
import { deelScherm, leeg } from "/shared/deelscherm.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { maakBuiten } from "./tickets/buiten.js";
import { maakCijfers } from "./tickets/cijfers.js";
import { maakDienst } from "./tickets/dienst.js";
import { maakDetail } from "./tickets/detail.js";
import { hoeWerktHet, maakInstellen } from "./tickets/instellen.js";
import { maakMelden } from "./tickets/melden.js";
import { dag, nog, SOORT, STAND, TEKEN, VOORMIJ, VOORRANG } from "./tickets/woorden.js";

export const onderdeel = { maak: createTickets, stijl: true };
const NUMMER = /^\d{1,15}$/;

/** Tickets (src/tickets). Adressen: #deel/tickets (van mij), /werk, /gepland, /cijfers, /nieuw, /dienst, /instellen en #deel/tickets/<nummer>. */
export function createTickets(kit) {
  const { root, api, esc, melding, delen, me } = kit, TABS = [["", "Van mij"], ["werk", "Te doen"], ["gepland", "Gepland"], ["cijfers", "Cijfers"]];
  const st = { sub: "", stand: null, deze: null, filter: "loket", loket: 0, q: "", klaar: false, zichtbaar: false }; let beurt = 0;
  const ds = deelScherm(kit, { id: "tickets", titel: "Tickets", delen: TABS, tandwiel: () => (st.stand?.eigenaar ? ds.ga("instellen") : hoeWerktHet(ctx)) }), { $, vak, dlg, ga } = ds;
  const zet = (url, method, body) => api(`/api/tickets${url}`, { method, body });
  $(".ds-tandwiel").insertAdjacentHTML("beforebegin", `<button type="button" class="ghost icoonknop tk-erbij" aria-label="Iets melden">${icoon("plus")}</button>`);
  const probeer = async (doe) => { try { return await doe(); } catch (e) { melding(e.message); } };
  const knop = (doe, ic, tekst, klas = "ghost") => `<button type="button" class="${klas}" data-doe="${doe}">${icoon(ic)}${tekst}</button>`;
  /** Een mens, of de cloud zelf. */
  const heet = (w) => (w === null || w.naam === null ? "Iemand die weg is" : w.id === 0 ? "Je cloud" : esc(w.naam));
  const ctx = { ds, zet, api, esc, me, melding, delen, dlg, ga, vak, $, st, knop, heet, probeer, dag, teken: (o) => teken(o), vervang: (sub) => { history.replaceState(history.state, "", `#deel/tickets/${sub}`); return show(sub); } };
  ctx.buiten = maakBuiten(ctx); const dienst = ctx.dienst = maakDienst(ctx), melden = maakMelden(ctx), detail = maakDetail(ctx), cijfers = maakCijfers(ctx), instellen = maakInstellen(ctx);
  $(".tk-erbij").onclick = () => ga("nieuw");

  // ───────── De lijsten ─────────
  const merk = (t) => (t.akkoord === "gevraagd" ? "Wacht op akkoord" : STAND[t.stand]);
  /** Eén regel. `mijn`: gezien door wie het meldde; anders door wie het oplost, met de tijd die er nog is. */
  function regel(t, mijn) {
    const sub = mijn ? [t.akkoord === "gevraagd" ? "Wacht op akkoord" : VOORMIJ[t.stand], dag(t.gewijzigd)] : [t.verdacht ? `<span class="tk-merk">Lijkt op spam</span>` : "", t.voorrang === 1 ? `<span class="tk-merk">${VOORRANG[1]}</span>` : "", heet(t.melder), t.stand === "nieuw" ? "" : merk(t), t.wie && t.wie.id !== me().id ? esc(t.wie.naam) : ""];
    const rechts = mijn ? "" : t.klaarVoor && !["opgelost", "dicht"].includes(t.stand) ? `<span class="tk-tijd" ${t.laat ? "data-laat" : ""}>${nog(t.klaarVoor)}</span>` : "";
    const nu = mijn && ["wacht", "opgelost"].includes(t.stand);
    return `<li><a class="file-row" href="#deel/tickets/${t.id}" ${t.nieuw ? "data-nieuw" : ""}><span class="tegel" ${!mijn && t.voorrang < 3 ? `data-voorrang="${t.voorrang}"` : ""}>${icoon(TEKEN[t.soort])}</span><span class="grow"><b>${esc(t.titel)}</b><small>${nu ? `<span class="tk-nu">${sub[0]}</span> · ${sub[1]}` : sub.filter(Boolean).join(" · ")}</small></span>${t.nieuw ? `<i class="tk-stip" role="img" aria-label="Er is iets nieuws"></i>` : ""}${rechts}</a></li>`;
  }
  const haal = (o, n) => zet(`?${new URLSearchParams({ ...o, aantal: n, vanaf: ds.blad * n })}`, "GET");
  const lijst = (r, n, mijn) => { const max = Math.max(1, Math.ceil(r.totaal / n)); return `<ul class="file-list tk-lijst">${r.items.map((t) => regel(t, mijn)).join("")}</ul>${max < 2 ? "" : `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${ds.blad ? "" : "disabled"}>Vorige</button><span class="muted">${ds.blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${ds.blad < max - 1 ? "" : "disabled"}>Volgende</button></div>`}`; };
  /** Terug naar de laatste bladzijde als er intussen minder is. */
  async function metBlad(o, n) { let r = await haal(o, n); if (!r.items.length && ds.blad) { ds.blad = Math.max(0, Math.ceil(r.totaal / n) - 1); r = await haal(o, n); } return r; }
  const opAkkoord = () => { const n = st.stand.tel.akkoord; return n ? `<button type="button" class="tk-kaart" data-doe="akkoord">${icoon("recht")}<span class="grow">${n === 1 ? "1 ticket wacht op jouw akkoord" : `${n} tickets wachten op jouw akkoord`}</span>${icoon("rechts", "chev")}</button>` : ""; };

  async function mijn() {
    const n = ds.past(66, 330), r = await metBlad({ van: "mij", stand: st.klaar ? "klaar" : "open" }, n), eerder = `<button type="button" class="link" data-doe="klaar" aria-pressed="${st.klaar}">${st.klaar ? "Wat nog openstaat" : "Eerder gemeld"}</button>`;
    if (!r.totaal && !st.klaar) return `${opAkkoord()}${leeg("hulp", "Doet er iets niet, of heb je iets nodig? Meld het hier. Je ziet daarna steeds hoe het ervoor staat.", `${knop("nieuw", "plus", "Iets melden", "primary")}<span class="tk-links"><button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button>${eerder}</span>`)}`;
    return `${opAkkoord()}${r.items.length ? lijst(r, n, true) : leeg("goed", "Hier staat nog niets.")}<p class="tk-links">${eerder}</p>`;
  }
  async function werk() {
    const s = st.stand, mijnL = s.loketten.filter((l) => l.mijn), n = ds.past(66, 390 + (s.tel.akkoord ? 60 : 0) + (s.dienst.length ? 60 : 0));
    const keus = [["loket", "Alles"], ["vrij", s.tel.vrij ? `Nog van niemand (${s.tel.vrij})` : "Nog van niemand"], ["opmij", s.tel.vanMij ? `Van mij (${s.tel.vanMij})` : "Van mij"], ["volg", "Volg ik"], ["klaar", "Klaar"]];
    const r = await metBlad({ van: st.filter === "klaar" ? "loket" : st.filter, stand: st.filter === "klaar" ? "klaar" : "open", ...(st.loket ? { loket: st.loket } : {}), ...(st.q ? { q: st.q } : {}) }, n);
    return `${dienst.kaart()}${opAkkoord()}<div class="tk-zeef"><input type="search" name="q" value="${esc(st.q)}" placeholder="Zoeken in tickets" aria-label="Zoeken in tickets" autocomplete="off">${mijnL.length > 1 ? `<select name="loket" aria-label="Loket"><option value="0">Elk loket</option>${mijnL.map((l) => `<option value="${l.id}" ${l.id === st.loket ? "selected" : ""}>${esc(l.naam)}</option>`).join("")}</select>` : ""}</div>
      <div class="ds-chips" data-geen-icoon>${keus.map(([w, naam]) => `<button type="button" data-zeef="${w}" aria-pressed="${w === st.filter}">${naam}</button>`).join("")}</div><div class="tk-rest">${rest(r, n)}</div>`;
  }
  const rest = (r, n) => (r.items.length ? lijst(r, n, false) : leeg(st.q ? "zoek" : "goed", st.q ? "Niets gevonden." : { loket: "Er staat niets open.", vrij: "Alles is verdeeld.", opmij: "Er staat niets op jouw naam.", volg: "Je volgt nu niets.", klaar: "Er is nog niets opgelost." }[st.filter]));
  async function gepland() {
    const n = ds.past(66, 330), r = await metBlad({ stand: "gepland" }, n), moment = (p) => new Date(p.van).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    if (!r.items.length) return leeg("agenda", "Hier staan wijzigingen met een datum, zoals onderhoud in de avond. Maak een ticket van de soort Wijziging en kies een moment.", st.stand.helpt ? knop("wijziging", "plus", "Wijziging maken", "primary") : "");
    return `<ul class="file-list">${r.items.map((t) => `<li><a class="file-row" href="#deel/tickets/${t.id}"><span class="tegel">${icoon("agenda")}</span><span class="grow"><b>${esc(t.titel)}</b><small>${moment(t.plan)} · ${merk(t)}</small></span></a></li>`).join("")}</ul>`;
  }

  // ───────── Tekenen ─────────
  function tabs() {
    const s = st.stand, ziet = { "": true, werk: s.helpt, gepland: s.helpt, cijfers: s.helpt || s.eigenaar }, telt = { "": s.tel.antwoord, werk: s.tel.vrij + s.tel.vanMij };
    for (const a of root.querySelectorAll(".ds-delen a")) { const id = a.dataset.deel, n = telt[id] ?? 0; a.hidden = !ziet[id]; a.innerHTML = `${TABS.find((t) => t[0] === id)[1]}${n ? `<b class="tk-tel" data-geen-icoon>${n}</b>` : ""}`; } if (!s.helpt && !s.eigenaar) $(".ds-delen").hidden = true;
  }
  /** `stil`: er veranderde iets in de cloud; wie aan het typen is houdt zijn tekst. */
  async function teken({ stil = false } = {}) {
    const mij = ++beurt, deel = st.sub.split("/")[0], id = NUMMER.test(deel) ? Number(deel) : null, diep = id !== null || ["nieuw", "instellen", "dienst"].includes(deel); let html, titel = "Tickets", mis = false, r = null;
    if (stil && (dlg.open || (deel === "nieuw" && $("form")))) return false;
    if (!stil) clearTimeout(klok); // wie net iets zocht en meteen verder tikt: anders houdt dat zoeken het nieuwe scherm tegen, en blijft het leeg
    try {
      const [s, t] = await Promise.all([zet("/stand", "GET"), id === null ? null : zet(`/${id}`, "GET")]); if (mij !== beurt) return; st.stand = s; if (stil && t && detail.zelfde(t)) return; r = t; st.deze = t;
      html = id !== null ? detail.html(t) : deel === "nieuw" ? melden.html(st.sub.split("/")[1]) : deel === "instellen" ? await instellen.html(st.sub.split("/")[1]) : deel === "dienst" ? await dienst.html() : deel === "werk" ? await werk() : deel === "gepland" ? await gepland() : deel === "cijfers" ? await cijfers.html() : await mijn();
      titel = id !== null ? `${SOORT[t.soort]} ${t.id}` : { nieuw: "Iets melden", instellen: "Instellen", dienst: "Storingsdienst" }[deel] ?? titel;
    } catch (e) { mis = true; html = leeg("fout", esc(navigator.onLine ? e.message : "Geen verbinding. Probeer het straks opnieuw.")); }
    if (mij !== beurt) return;
    ds.kop(diep ? "" : deel, titel, diep); if (!diep && !mis) tabs(); $(".tk-erbij").hidden = diep || deel === "cijfers"; root.classList.toggle("tk-diep", diep);
    const plek = stil && deel === "werk" && document.activeElement?.name === "q" ? document.activeElement.selectionStart : null; vak.innerHTML = html;
    if (plek !== null) { const q = $("[name=q]"); q.focus({ preventScroll: true }); q.setSelectionRange(plek, plek); }
    if (r) detail.klaar(r); if (deel === "nieuw" && !mis) melden.klaar(); if (deel === "dienst" && !mis) dienst.klaar();
  }
  const doe = {
    nieuw: () => ga("nieuw"), hoe: () => hoeWerktHet(ctx), klaar: () => { st.klaar = !st.klaar; ds.blad = 0; return teken(); }, wijziging: () => { melden.vooraf({ soort: "wijziging" }); ga("nieuw/anders"); },
    akkoord: async () => { const { items } = await zet("?van=akkoord&aantal=1", "GET"); if (items[0]) ga(items[0].id); else await teken(); },
  };
  let klok;
  vak.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-doe],[data-blad],[data-zeef]"); if (!b || b.closest("[data-eigen]")) return; const d = b.dataset;
    if (d.blad) { ds.blad += Number(d.blad); return teken(); } if (d.zeef) { st.filter = d.zeef; ds.blad = 0; return teken(); }
    b.disabled = true; await probeer(() => (doe[d.doe] ?? detail.doe[d.doe] ?? melden.doe[d.doe] ?? cijfers.doe[d.doe] ?? instellen.doe[d.doe] ?? ctx.buiten.doe[d.doe] ?? dienst.doe[d.doe])?.(d, b)); if (b.isConnected) b.disabled = false;
  });
  vak.addEventListener("input", (e) => { if (e.target.name === "q" && e.target.closest(".tk-zeef")) { st.q = e.target.value.trim(); clearTimeout(klok); klok = setTimeout(async () => { const mij = ++beurt; ds.blad = 0; const n = ds.past(66, 390 + (st.stand.tel.akkoord ? 60 : 0) + (st.stand.dienst.length ? 60 : 0)), r = await probeer(() => haal({ van: st.filter === "klaar" ? "loket" : st.filter, stand: st.filter === "klaar" ? "klaar" : "open", ...(st.loket ? { loket: st.loket } : {}), ...(st.q ? { q: st.q } : {}) }, n)), el = $(".tk-rest"); if (mij === beurt && r && el) el.innerHTML = rest(r, n); }, 250); } });
  vak.addEventListener("change", (e) => { if (e.target.name === "loket" && e.target.closest(".tk-zeef")) { st.loket = Number(e.target.value); ds.blad = 0; teken(); } });
  async function show(sub = "") { if (sub !== st.sub) { ds.blad = 0; st.deze = null; vak.innerHTML = ""; detail.leeg(); } st.sub = sub; await teken(); if (NUMMER.test(sub) || sub.startsWith("nieuw")) document.querySelector("#tab-deel").scrollTop = 0; }
  let hoog = schermHoogte(); addEventListener("resize", () => { if (st.zichtbaar && ["", "werk", "gepland"].includes(st.sub) && Math.abs(schermHoogte() - hoog) > 40) { hoog = schermHoogte(); teken({ stil: true }); } });
  return {
    show: (sub) => { st.zichtbaar = true; return show(sub); }, leave: () => { st.zichtbaar = false; }, ververs: () => teken({ stil: true }),
    /** Een nieuw ticket, al deels ingevuld, vanuit een ander onderdeel: { titel, tekst, dingen: [{ soort, id }], bron, bijlagen, soort }. */
    nieuw: (wat = {}) => { melden.vooraf(wat); const naar = "#deel/tickets/nieuw/anders"; if (location.hash === naar) return show("nieuw/anders"); location.hash = naar; },
  };
}
