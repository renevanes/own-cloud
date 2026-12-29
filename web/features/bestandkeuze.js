import { icoon } from "/shared/iconen.js";

/** Zoveel gaan er hooguit tegelijk. */
const MAX = 500;
/** Hoe je noemt wat er gekozen was. */
const noem = (l) => { const n = l.length, mappen = l.filter((f) => f.isMap).length; return !mappen ? (n === 1 ? "1 bestand" : `${n} bestanden`) : mappen === n ? (n === 1 ? "1 map" : `${n} mappen`) : `${n} bestanden en mappen`; };

/**
 * Meer bestanden en mappen tegelijk kiezen in Bestanden: ingedrukt houden met je vinger, klikken met Ctrl of Shift, of "Meer tegelijk kiezen" in het menu.
 * Alleen in je eigen cloud: `mag()` zegt of dat hier kan, `kan(f)` of dit ding mee mag, `rijen()` geeft wat er nu op de bladzijde staat en `alle()` alles in deze map.
 */
export function createBestandkeuze({ api, list, melding, rijen, alle, mag, kan, kiesMap, archiveer, klaar }) {
  const balk = document.createElement("div"); balk.className = "selectie-balk foto-balk bestand-balk"; balk.hidden = true; balk.setAttribute("role", "toolbar"); balk.setAttribute("aria-label", "Wat je koos"); list.before(balk);
  const gekozen = new Map(); let actief = false, bezig = false, laatste = null;
  const stop = () => { if (!actief) return; actief = bezig = false; laatste = null; gekozen.clear(); teken(); };

  /** Na elke keer tekenen van de lijst. */
  function teken() {
    if (actief && !mag()) return stop();
    if (!actief && balk.hidden) return;
    const f = balk.contains(document.activeElement) && document.activeElement.dataset.doe;
    balk.hidden = !actief; list.classList.toggle("kiest", actief);
    const knop = (doe, beeld, naam) => `<button type="button" class="ghost" data-doe="${doe}" title="${naam}" aria-label="${naam}" ${!bezig && (gekozen.size || ["alles", "klaar"].includes(doe)) ? "" : "disabled"}>${icoon(beeld)}</button>`;
    balk.innerHTML = `<b role="status">${bezig ? "Bezig…" : gekozen.size || "Kies"}</b>${knop("alles", "taken", "Alles kiezen")}${knop("archief", "archief", "Archiveren")}${knop("map", "map-in", "Verplaatsen")}${knop("weg", "prullenbak", "Naar de prullenbak")}${knop("klaar", "sluit", "Klaar met kiezen")}`;
    if (f) balk.querySelector(`[data-doe="${f}"]`)?.focus();
    const op = rijen();
    for (const el of list.querySelectorAll("[data-open]")) {
      const f = op[el.dataset.open], ok = actief && f && kan(f), aan = ok && gekozen.has(f.id);
      el.classList.toggle("gekozen", !!aan); el.disabled = actief && !ok;
      if (ok) el.setAttribute("aria-pressed", String(!!aan)); else el.removeAttribute("aria-pressed");
    }
  }
  function wissel(i, reeks = false) {
    const op = rijen(), f = op[i]; if (!f || !kan(f) || bezig) return;
    actief = true; balk.hidden = false;
    const van = reeks && laatste !== null ? op.findIndex((x) => x.id === laatste) : -1;
    if (van >= 0) for (const x of op.slice(Math.min(van, i), Math.max(van, i) + 1)) { if (kan(x)) gekozen.set(x.id, x); }
    else if (!gekozen.delete(f.id)) gekozen.set(f.id, f);
    laatste = f.id; teken();
  }
  async function alles() {
    const er = (await alle(MAX)).filter(kan); if (!actief) return;
    const vol = er.every((f) => gekozen.has(f.id)); gekozen.clear(); if (!vol) for (const f of er) gekozen.set(f.id, f);
    teken(); if (!vol && er.length >= MAX) melding(`Je kunt er hooguit ${MAX} tegelijk kiezen.`);
  }

  /** Eén voor één; gaat er iets mis, dan blijft de rest gekozen en zie je waarom. */
  async function doe(per, zeg, terug) {
    if (bezig) return; bezig = true; teken(); const gedaan = []; let fout = null;
    for (const f of [...gekozen.values()]) { try { await per(f); gedaan.push(f); gekozen.delete(f.id); } catch (err) { fout = err; break; } }
    bezig = false; if (!fout) stop(); else teken();
    await klaar();
    if (fout) return melding(fout.message);
    melding(zeg(noem(gedaan)), async () => { for (const f of gedaan) await terug(f); await klaar(); });
  }
  const weg = () => doe((f) => api(`/api/bestanden/${f.id}`, { method: "DELETE" }), (wat) => `${wat} naar de prullenbak.`, (f) => api(`/api/bestanden/${f.id}/terugzetten`, { method: "POST", body: {} }));
  const zet = (f, map) => api(`/api/bestanden/${f.id}`, { method: "PATCH", body: { map } });
  const verplaats = () => kiesMap({ titel: "Verplaatsen", knop: "Hierheen", klaar: async (map, naam) => {
    if (map && gekozen.has(Number(map))) throw new Error("Een map kan niet in zichzelf.");
    setTimeout(() => void doe((f) => zet(f, map), (wat) => `${wat} verplaatst naar ${naam}.`, (f) => zet(f, f.map ?? null)));
  } });
  balk.onclick = (e) => {
    const wat = e.target.closest("[data-doe]")?.dataset.doe; if (!wat) return;
    Promise.resolve({ klaar: stop, alles, weg, map: verplaats, archief: () => archiveer([...gekozen.values()], stop) }[wat]()).catch((err) => melding(err.message));
  };

  // Lang indrukken met je vinger.
  let ingedrukt = false, wacht = null, van = null;
  const los = () => { clearTimeout(wacht); wacht = null; };
  list.addEventListener("pointerdown", (e) => {
    los(); ingedrukt = false; const el = e.target.closest("[data-open]");
    if (!el || e.pointerType === "mouse" || !e.isPrimary || actief || !mag()) return;
    van = [e.clientX, e.clientY]; wacht = setTimeout(() => { wacht = null; if (!el.isConnected || !kan(rijen()[el.dataset.open] ?? {})) return; ingedrukt = true; navigator.vibrate?.(15); wissel(Number(el.dataset.open)); }, 450);
  });
  list.addEventListener("pointermove", (e) => { if (wacht && Math.hypot(e.clientX - van[0], e.clientY - van[1]) > 10) los(); });
  for (const s of ["pointerup", "pointercancel"]) list.addEventListener(s, los);
  list.addEventListener("contextmenu", (e) => { if (wacht || ingedrukt) e.preventDefault(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && actief && !list.closest(".tab").hidden && !document.querySelector("dialog[open]")) stop(); });

  return {
    teken, stop, wissel,
    /** Een tik in de lijst; false = gewoon openen. */
    tik(e) {
      if (ingedrukt) { ingedrukt = false; return true; } // het loslaten na lang indrukken
      const el = e.target.closest("[data-open]"); if (!el || !(actief || (e.ctrlKey || e.metaKey || e.shiftKey) && mag())) return false;
      wissel(Number(el.dataset.open), e.shiftKey); return true;
    },
  };
}
