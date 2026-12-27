import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { phoneScreen } from "./fold.js";
import { createLijstje } from "./lijstjes.js";
import { melding } from "./melding.js";
import { schermHoogte } from "/shared/schermhoogte.js";

/** Notities (src/taken). Wat je typt wordt vanzelf bewaard. De open notitie staat in het adres: #notities/12. */
export function createNotities({ api, esc, gezin, vandaag, samenvatten, omgevingen }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-notities"), list = $("#noteList"), pager = $("#notePager"), zoek = $("#noteSearch"), state = $("#noteState"), titel = $("#noteTitle"), tekst = $("#noteText");
  const st = { items: [], total: 0, page: 0, trash: false, days: 30 };
  /** De open notitie. basis = het moment van de versie waar je op verder schrijft; id null = nog niet bewaard. */
  let cur = null, turn = 0, wait, busy = null;

  const perPage = () => (phoneScreen() ? Math.min(12, Math.max(4, Math.floor((schermHoogte() - 330) / 62))) : 100);
  const go = (sub) => { location.hash = "#notities" + (sub ? "/" + sub : ""); };
  const day = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

  async function load() {
    const mine = ++turn, p = new URLSearchParams({ aantal: perPage(), vanaf: st.page * perPage() });
    if (st.trash) p.set("prullenbak", "1"); if (zoek.value.trim()) p.set("q", zoek.value.trim());
    let r;
    try { r = await api("/api/notities?" + p); }
    catch (err) { if (mine === turn) { list.innerHTML = `<li class="files-empty">${esc(err.message)}</li>`; pager.hidden = true; } return; }
    if (mine !== turn) return;
    if (!r.items.length && st.page) { st.page--; return load(); }
    Object.assign(st, { items: r.items, total: r.totaal, days: r.bewaarDagen }); draw();
  }

  function draw() {
    $("#notesTitle").textContent = st.trash ? "Prullenbak" : "Notities";
    $("#notesUp").hidden = !st.trash; $("#notesTrash").hidden = $("#notesNew").hidden = st.trash;
    $("#notesNote").hidden = !st.trash || !st.total; $("#notesNote").textContent = `Na ${st.days} dagen gaat het vanzelf definitief weg.`;
    list.innerHTML = st.items.map((n) => `<li><button type="button" class="file-row${cur?.id === n.id ? " open" : ""}" data-id="${n.id}"><span class="grow"><b>${omgevingen().stipVan(n.omgeving)}${esc(n.titel || n.begin || "Lege notitie")}</b><small>${n.vast && !st.trash ? icoon("vast", "klein") : ""}${esc([day(st.trash ? n.weg : n.gewijzigd), n.eigenaar ? `Van ${n.eigenaar}` : n.gedeeld ? "Gedeeld" : "", n.titel ? n.begin : ""].filter(Boolean).join(" · "))}</small></span></button></li>`).join("")
      || `<li class="files-empty">${icoon(st.trash ? "prullenbak" : zoek.value ? "zoek" : "notitie")}${st.trash ? "De prullenbak is leeg." : zoek.value ? "Niets gevonden." : "Nog geen notities."}</li>`;
    const pages = Math.ceil(st.total / perPage());
    pager.hidden = pages < 2; $("span", pager).textContent = `${st.page + 1} van ${pages}`;
    $('[data-blad="-1"]', pager).disabled = !st.page; $('[data-blad="1"]', pager).disabled = st.page >= pages - 1;
  }

  // ───────── Schrijven ─────────

  /** Een notitie van een ander die je alleen mag bekijken. */
  const kijken = () => cur?.schrijven === false;
  const dirty = () => !!cur && !cur.weg && !kijken() && (titel.value !== cur.titel || tekst.value !== cur.tekst);
  function paint(opnieuw = false) {
    tab.classList.toggle("reading", !!cur); $("#noteEditor").hidden = !cur; $("#noteNone").hidden = !!cur;
    if (!cur) return;
    titel.readOnly = tekst.readOnly = !!cur.weg || kijken();
    $("#noteSum").hidden = !cur.id || !!cur.weg;
    $("#noteShare").hidden = !cur.id || !!cur.weg || !!cur.eigenaar;
    $("#notePin").hidden = !cur.id || !!cur.weg || !!cur.eigenaar; $("#notePin").setAttribute("aria-pressed", String(!!cur.vast)); $("#notePin").setAttribute("aria-label", cur.vast ? "Niet meer bovenaan zetten" : "Bovenaan zetten");
    lijstje.toon(cur, !cur.weg && !kijken(), opnieuw);
    $("#noteBack").hidden = !cur.weg; $("#noteDelete").hidden = !cur.id; $("#noteDelete").setAttribute("aria-label", cur.eigenaar ? "Niet meer met mij delen" : cur.weg ? "Definitief verwijderen" : "Naar de prullenbak");
  }
  const say = (text) => { state.textContent = text; };
  const lijstje = createLijstje({
    esc, tekstvak: tekst,
    schrijf(t) { if (t === tekst.value) return; tekst.value = t; typed(); },
    async herhaal(elke) {
      try { const r = await api(`/api/notities/${cur.id}/herhaal`, { method: "PUT", body: { elke, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } }); cur.herhaal = r.herhaal; say(elke ? "Dit lijstje gaat vanzelf weer open." : "Het lijstje blijft zoals het is."); return true; }
      catch (err) { say(err.message); return false; }
    },
    async herinner() { await save(); vandaag().aanpassen({ soort: "taak", titel: (titel.value.trim() || tekst.value.trim().split("\n")[0].replace(/^[☐☑]\s*/, "") || "Notitie").slice(0, 200) }, () => say("De herinnering staat bij je taken.")); },
  });

  /** Bewaren wat er nu staat. Steeds één tegelijk; typte je intussen door, dan volgt er vanzelf nog een. */
  async function save() {
    clearTimeout(wait);
    if (busy) { await busy; return save(); }
    if (!dirty() || (!cur.id && !titel.value.trim() && !tekst.value.trim())) return;
    const n = cur, now = { titel: titel.value, tekst: tekst.value }, first = !n.id;
    say("Opslaan…");
    busy = (async () => {
      let r, copy = false;
      try {
        try { r = await (n.id ? api(`/api/notities/${n.id}`, { method: "PATCH", body: { ...now, basis: n.gewijzigd } }) : api("/api/notities", { method: "POST", body: now })); }
        catch (err) {
          // Elders gewijzigd, weggegooid of niet meer met je gedeeld: jouw tekst nooit kwijtraken en de andere versie niet overschrijven.
          if (!n.id || ![403, 404, 409].includes(err.status) || err.uncertain) throw err;
          now.titel = `${now.titel || "Notitie"} (kopie)`; r = await api("/api/notities", { method: "POST", body: now }); copy = true;
        }
      } catch (err) {
        if (cur === n) { say(err.status ? err.message : "Nog niet opgeslagen: geen verbinding. Ik probeer het zo opnieuw."); if (!err.status || err.status >= 500) wait = setTimeout(save, 8000); }
        return;
      }
      Object.assign(n, r, now);
      if (cur !== n) return;
      if (copy) titel.value = now.titel;
      if (first || copy) history.replaceState(null, "", `#notities/${r.id}`);
      say(copy ? "Deze notitie was ook ergens anders gewijzigd. Jouw versie is als kopie bewaard." : "Opgeslagen"); paint();
    })();
    try { await busy; } finally { busy = null; }
    load();
  }
  const typed = () => { clearTimeout(wait); say(""); wait = setTimeout(save, 1200); };
  titel.oninput = tekst.oninput = typed;
  titel.onblur = tekst.onblur = () => save();
  titel.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); tekst.focus(); } };
  document.addEventListener("visibilitychange", () => { if (tab.hidden) return; if (document.hidden) save(); });

  function edit(n) { cur = n; titel.value = n?.titel ?? ""; tekst.value = n?.tekst ?? ""; say(!n?.id ? "" : n.weg ? "Deze notitie ligt in de prullenbak." : n.eigenaar ? (n.schrijven ? `Van ${n.eigenaar}` : `Van ${n.eigenaar}, alleen kijken`) : `Gewijzigd: ${phoneScreen() ? day(n.gewijzigd) : datumTijd(n.gewijzigd)}`); paint(true); }
  async function open(id, again = false) {
    if (id === "nieuw") { edit({ id: null, titel: "", tekst: "" }); titel.focus(); return; }
    try {
      const n = await api(`/api/notities/${id}`);
      if (again && (dirty() || cur?.id !== n.id || (n.gewijzigd === cur.gewijzigd && n.schrijven === cur.schrijven))) return;
      edit(n);
    } catch (err) { if (again && !(err.status === 404 && cur?.eigenaar)) return; edit(null); if (err.status === 404) go(); else { list.innerHTML = `<li class="files-empty">${esc(err.message)}</li>`; } }
  }

  /** De lijst, en de open notitie als je er niet net in schrijft. */
  async function ververs() { gezin().refresh(); await load(); if (cur?.id && !dirty()) await open(cur.id, true); }

  const act = (fn) => async () => { try { await save(); await fn(); load(); } catch (err) { say(err.message); } };
  $("#notePin").onclick = act(async () => { const r = await api(`/api/notities/${cur.id}`, { method: "PATCH", body: { vast: !cur.vast } }); cur.vast = r.vast; say(r.vast ? "Staat nu bovenaan" : ""); paint(); });
  $("#noteSum").onclick = act(async () => { await save(); await samenvatten().vat("notities", cur.id); });
  $("#noteShare").onclick = act(async () => gezin().deel({ kind: "note", id: cur.id, naam: cur.titel || "Notitie zonder titel" }));
  $("#noteDelete").onclick = act(async () => {
    if (cur.eigenaar) {
      if (!cur.deling) return say("Deze notitie komt uit een groep. Alleen wie hem deelt kan daarmee stoppen.");
      if (!confirm("Deze notitie verdwijnt bij jou. De eigenaar houdt hem. Doorgaan?")) return;
      await api(`/api/sharing/${cur.deling}`, { method: "DELETE" }); edit(null); return go();
    }
    if (cur.weg && !confirm("Deze notitie definitief verwijderen?")) return;
    const { id, weg } = cur;
    await api(`/api/notities/${id}`, { method: "DELETE" }); edit(null); go();
    if (!weg) melding("De notitie is verwijderd.", async () => { await api(`/api/notities/${id}/terugzetten`, { method: "POST", body: {} }); if (!tab.hidden) await load(); });
  });
  $("#noteBack").onclick = act(async () => { await api(`/api/notities/${cur.id}/terugzetten`, { method: "POST", body: {} }); st.trash = false; await open(cur.id); });
  $("#noteClose").onclick = () => go();
  $("#notesNew").onclick = () => go("nieuw");
  $("#notesTrash").onclick = () => { st.trash = true; st.page = 0; zoek.value = ""; if (cur) go(); load(); };
  $("#notesUp").onclick = () => { st.trash = false; st.page = 0; if (cur) go(); load(); };
  pager.onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { st.page += Number(b.dataset.blad); load(); } };
  list.onclick = (e) => { const b = e.target.closest("[data-id]"); if (b) go(b.dataset.id); };
  let typing; zoek.oninput = () => { clearTimeout(typing); typing = setTimeout(() => { st.page = 0; load(); }, 250); };

  return {
    async show(sub) {
      await save(); // eerst bewaren waar je mee bezig was
      if (!sub) edit(null); else if (sub === "nieuw" ? cur?.id !== null || !cur : String(cur?.id) !== sub) await open(sub);
      gezin().refresh(); await load();
    },
    leave: () => save(),
    ververs,
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createNotities({ ...c, gezin: () => delen.gezin, vandaag: () => delen.vandaag, samenvatten: () => delen.samenvatten, omgevingen: () => delen.omgevingen }) };
