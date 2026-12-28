import { icoon } from "/shared/iconen.js";
import { plat } from "/shared/plat.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { maakGesprek } from "./chat/gesprek.js";
import { maakVensters } from "./chat/vensters.js";
import { laatsteRegel, naamVan, rondje, wanneer } from "./chat/woorden.js";

/**
 * Chat (src/chat): links je gesprekken, rechts het gesprek dat open is; op de telefoon één van de twee.
 *
 *   chat/gesprek.js    de berichten en het tekstveld
 *   chat/vensters.js   een nieuw gesprek, wie er meedoet, en wat je met een bericht kunt
 *   chat/meesturen.js  foto's en bestanden
 *   chat/woorden.js    namen, dagen en zinnen
 *
 * Het adres is #deel/chat/<gesprek>/<bericht>. Hoeveel er nieuw is en wat nog weg moet staat in features/chat.js, want dat loopt altijd door. Een
 * gast ziet alleen het gesprek zelf (features/gasten.js): die geeft `gast` en `terug` mee.
 */
const REGEL = 65, NAAST = 260;

function maak(kit) {
  const { api, esc, root, me, delen, gast } = kit, ik = () => me().id;
  root.innerHTML = `<div class="chat"><div class="chat-links"><div class="files-head"><h2>Chat</h2><button type="button" class="primary" data-nieuw>${icoon("plus")}Nieuw</button></div>
      <input type="search" class="chat-zoek" placeholder="Zoeken in je gesprekken" aria-label="Zoeken in je gesprekken" autocomplete="off"><div class="chat-lijst"></div></div>
    <div class="chat-rechts"><div class="chat-open"></div><div class="files-empty chat-kies">${icoon("gesprek")}<span>Kies een gesprek, of begin een nieuw.</span></div></div></div>`;
  const $ = (s) => root.querySelector(s), doos = $(".chat"), lijst = $(".chat-lijst"), zoek = $(".chat-zoek"), smal = () => matchMedia("(max-width: 900px)").matches;
  let items = null, gevonden = null, blad = 0, open = false, fout = "", straks, beurt = 0;
  const ga = (sub = "") => { location.hash = `#deel/chat${sub ? `/${sub}` : ""}`; };

  // ───────── De lijst ─────────

  function rij(g) {
    const l = g.laatst, nu = gesprek.id() === g.id;
    return `<li class="${g.nieuw ? "nieuw" : ""}"><a class="chat-rij" href="#deel/chat/${g.id}" ${nu ? 'aria-current="true"' : ""}>${rondje(g, ik(), esc)}<span class="grow"><b>${esc(naamVan(g, ik()))}</b><small>${esc(laatsteRegel(g, ik()))}</small></span>
      <span class="chat-eind"><time>${l ? esc(wanneer(l.op)) : ""}</time>${g.nieuw ? `<i class="bel-aantal ${g.stil ? "stil" : ""}">${g.nieuw > 99 ? "99+" : g.nieuw}</i>` : g.stil ? icoon("maan", "klein") : ""}</span></a></li>`;
  }
  const hit = (h) => `<li><a class="chat-rij" href="${esc(h.naar)}"><span class="ava chat-ding" aria-hidden="true">${icoon("zoek")}</span><span class="grow"><b>${esc(h.titel)}</b><small>${esc(h.sub)}</small></span><span class="chat-eind"><time>${esc(wanneer(h.datum))}</time></span></a></li>`;
  function teken() {
    const woord = plat(zoek.value.trim());
    if (!items) { lijst.innerHTML = `<p class="muted">${esc(fout || "Laden…")}</p>`; return; }
    zoek.hidden = !items.length;
    if (woord) {
      const hier = items.filter((g) => plat(`${naamVan(g, ik())} ${g.mensen.map((m) => m.naam).join(" ")}`).includes(woord)).slice(0, 5);
      lijst.innerHTML = `${hier.length ? `<ul>${hier.map(rij).join("")}</ul>` : ""}${gevonden?.items.length ? `<h3>Berichten</h3><ul>${gevonden.items.slice(0, smal() ? 6 : 30).map(hit).join("")}</ul>` : ""}${!hier.length && gevonden && !gevonden.items.length ? `<div class="files-empty">${icoon("zoek")}<span>Niets gevonden.</span></div>` : ""}`;
      return;
    }
    if (!items.length) { lijst.innerHTML = `<div class="files-empty chat-begin">${icoon("gesprek")}<span>Praat met wie er in je cloud zit, of met een gast die je uitnodigt. Berichten blijven in je eigen cloud.</span><button type="button" class="primary" data-nieuw>Een gesprek beginnen</button></div>`; return; }
    const n = smal() ? Math.max(4, Math.floor((schermHoogte() - NAAST) / REGEL)) : items.length, max = Math.ceil(items.length / n); blad = Math.min(blad, max - 1);
    lijst.innerHTML = `<ul>${items.slice(blad * n, (blad + 1) * n).map(rij).join("")}</ul>${max > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${blad < max - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  async function haal() {
    if (gast) return; const mijn = ++beurt;
    try { const r = await api("/api/chat"); if (mijn !== beurt) return; items = r.items; fout = ""; delen.chat.toon(items.reduce((n, g) => n + (g.stil ? 0 : g.nieuw), 0)); }
    catch (err) { if (mijn !== beurt) return; fout = err.status && err.status !== 503 ? err.message : "Geen verbinding met je cloud. Zodra die er is, staan je gesprekken hier."; }
    teken();
  }
  /** Meer berichten achter elkaar: één keer ophalen. */
  const zo = () => { clearTimeout(straks); straks = setTimeout(haal, 300); };
  let zoekt; zoek.oninput = () => {
    clearTimeout(zoekt); const q = zoek.value.trim(); gevonden = null; blad = 0; teken(); if (q.length < 2) return;
    zoekt = setTimeout(async () => { try { const r = await api(`/api/chat/zoek?q=${encodeURIComponent(q)}`); if (zoek.value.trim() === q) { gevonden = r; teken(); } } catch { /* dan alleen de namen */ } }, 250);
  };

  // ───────── Het gesprek ─────────

  const naarLijst = () => (gast ? kit.terug() : history.length > 1 ? history.back() : ga());
  const vensters = maakVensters(kit, { ga, ververs: () => Promise.all([gesprek.ververs(), haal()]), weg: () => { gesprek.dicht(); ga(); }, gesprek: () => gesprek });
  const gesprek = maakGesprek(kit, $(".chat-open"), { terug: naarLijst, veranderd: zo, menu: vensters.gesprek, bericht: vensters.bericht, geenVideo: vensters.geenVideo });

  root.addEventListener("click", (e) => {
    const k = e.target.closest("[data-nieuw], [data-blad]"); if (!k) return;
    if (k.dataset.blad) { blad += Number(k.dataset.blad); teken(); } else vensters.nieuw();
  });
  delen.lijn.bij("chat", (o) => { gesprek.hoor(o); if (!o.typt && open) zo(); });
  addEventListener("online", () => { if (open) ververs().catch(() => {}); }); addEventListener("resize", () => { if (open && !gast && document.activeElement?.closest?.(".chat-links, .chat-invoer") === null) teken(); });
  /** Lukt het niet, dan hoort wie erom vroeg dat (features/verversen.js en gasten.js): die probeert het later nog eens. */
  const ververs = () => Promise.all([gesprek.ververs(), haal()]);

  return {
    async show(sub = "") {
      const [id, nr] = sub.split("/").map(Number); open = true; doos.classList.toggle("open", !!id); doos.classList.toggle("voorgast", !!gast);
      if (id) { await Promise.all([gesprek.open(id, nr || 0), items && smal() ? null : haal()]); if (items) teken(); }
      else { gesprek.dicht(); teken(); await haal(); }
    },
    leave() { open = false; gesprek.dicht(); }, ververs,
  };
}

/** Hoe dit onderdeel in de app komt: zie web/features/uitbreidingen.js. */
export const onderdeel = { maak, stijl: true };
