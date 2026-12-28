import { icoon } from "/shared/iconen.js";
import { datumTijd, tijd } from "/shared/weergave.js";
import { phoneScreen } from "./fold.js";
import { createLijstje } from "./lijstjes.js";
import { melding } from "./melding.js";
import { notitieRij, WEERGAVEN } from "./notitierijen.js";
import { createNotitieversies } from "./notitieversies.js";
import { maakMeetypen, wieErZijn } from "/shared/meetypen.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { eenStuk, voegSamen } from "/shared/tekstverschil.js";
import { maakWeergavekiezer } from "/shared/weergavekiezer.js";
import { weergaveVan } from "/shared/weergavevan.js";

/**
 * Notities (src/taken). Wat je typt wordt vanzelf bewaard. De open notitie staat in het adres: #notities/12. Heeft een ander hem ook open, dan zie je
 * elkaar typen (samen.js); kan dat niet, dan bewaart dit scherm zelf de hele tekst.
 */
export function createNotities({ api, esc, gezin, vandaag, samenvatten, omgevingen, verplaatsen, gedrag, samen }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-notities"), list = $("#noteList"), pager = $("#notePager"), zoek = $("#noteSearch"), volgorde = $("#noteSort"), state = $("#noteState"), titel = $("#noteTitle"), tekst = $("#noteText");
  const st = { items: [], total: 0, page: 0, trash: false, days: 30, sort: "" };
  const beeld = weergaveVan({ id: "notities", weergaven: WEERGAVEN, standaard: "lijst", vast: () => gedrag().weergave() });
  const kiezer = maakWeergavekiezer({ knop: $("#noteWeergave"), id: "noteWeergaveDlg", weergaven: WEERGAVEN, meer: { href: "#instellingen/notitiegedrag", tekst: "Instellingen van Notities" } });
  /** De open notitie. basis = het moment van de versie waar je op verder schrijft; id null = nog niet bewaard. */
  let cur = null, turn = 0, wait, busy = null;
  /** Samen typen in de open notitie. Zolang dat loopt gaat elke wijziging vanzelf weg. */
  let sessie = null; const actief = () => !!sessie?.actief();

  /** Op de telefoon zoveel als er op één scherm passen; een kaartje staat met zijn tweeën op een rij. */
  const perPage = () => {
    if (!phoneScreen()) return 100;
    const vorm = beeld.nu(), hoogte = schermHoogte() - 280, rijen = (hoog, min, max) => Math.min(max, Math.max(min, Math.floor(hoogte / hoog)));
    return vorm === "tegels" ? rijen(178, 2, 5) * Math.max(2, Math.floor((innerWidth - 18) / 158)) : vorm === "compact" ? rijen(45, 5, 16) : rijen(58, 4, 12);
  };
  const go = (sub) => { location.hash = "#notities" + (sub ? "/" + sub : ""); };
  const day = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

  /** In de lijst: van vandaag de tijd, anders de dag. */
  const kort = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? tijd(ms) : day(ms));

  async function load() {
    const mine = ++turn, p = new URLSearchParams({ aantal: perPage(), vanaf: st.page * perPage() });
    if (!st.trash && st.sort !== "gewijzigd") p.set("sorteer", st.sort);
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
    const vorm = beeld.nu(), g = gedrag(); kiezer.toon(vorm); list.dataset.aanzicht = vorm; volgorde.value = st.sort; volgorde.hidden = st.trash;
    list.innerHTML = st.items.map((n) => notitieRij(n, esc, { vorm, begin: g.is("begin", "ja"), wanneer: kort(st.trash ? n.weg : st.sort === "gemaakt" ? n.gemaakt ?? n.gewijzigd : n.gewijzigd), open: cur?.id === n.id, weg: st.trash, stip: omgevingen().stipVan(n.omgeving) })).join("")
      || `<li class="files-empty">${icoon(st.trash ? "prullenbak" : zoek.value ? "zoek" : "notitie")}${st.trash ? "De prullenbak is leeg." : zoek.value ? "Niets gevonden." : "Nog geen notities."}</li>`;
    const pages = Math.ceil(st.total / perPage());
    pager.hidden = pages < 2; $("span", pager).textContent = `${st.page + 1} van ${pages}`;
    $('[data-blad="-1"]', pager).disabled = !st.page; $('[data-blad="1"]', pager).disabled = st.page >= pages - 1;
  }

  // ───────── Schrijven ─────────

  /** Een notitie van een ander die je alleen mag bekijken. */
  const kijken = () => cur?.schrijven === false;
  const dirty = () => !!cur && !cur.weg && !kijken() && (actief() ? !sessie.klaar() : titel.value !== cur.titel || tekst.value !== cur.tekst);
  function paint(opnieuw = false) {
    tab.classList.toggle("reading", !!cur); $("#noteEditor").hidden = !cur; $("#noteNone").hidden = !!cur;
    if (!cur) return;
    titel.readOnly = tekst.readOnly = !!cur.weg || kijken();
    $("#noteSum").hidden = !cur.id || !!cur.weg;
    $("#noteShare").hidden = !cur.id || !!cur.weg || !!cur.eigenaar;
    $("#notePin").hidden = !cur.id || !!cur.weg || !!cur.eigenaar; $("#notePin").setAttribute("aria-pressed", String(!!cur.vast)); $("#notePin").setAttribute("aria-label", cur.vast ? "Niet meer bovenaan zetten" : "Bovenaan zetten");
    naar.innerHTML = cur.id && !cur.weg ? verplaatsen().knop() : "";
    lijstje.toon(cur, !cur.weg && !kijken(), opnieuw);
    $("#noteBack").hidden = !cur.weg; $("#noteDelete").hidden = !cur.id; $("#noteDelete").setAttribute("aria-label", cur.eigenaar ? "Niet meer met mij delen" : cur.weg ? "Definitief verwijderen" : "Naar de prullenbak");
  }
  // Naast Delen. Je eigen notitie of een van een ander: bij een ander verandert er niets.
  const naar = document.createElement("span"); $("#noteShare").before(naar);
  naar.onclick = (e) => { if (e.target.closest("[data-naar]")) void act(async () => verplaatsen().kies("notitie", cur.id, { naam: cur.titel || "Notitie zonder titel", nu: cur.omgeving ?? null, klaar: async (o) => { cur.omgeving = o?.id; paint(); await load(); } }))(); };
  const say = (text) => { state.textContent = text; };
  const lijstje = createLijstje({
    esc, tekstvak: tekst,
    schrijf(t) { if (t === tekst.value) return; tekst.value = t; typed("tekst", false); },
    versies() { const n = cur; void act(() => versies(n.id, kijken() ? null : (v) => { if (cur !== n) return; titel.value = v.titel; tekst.value = v.tekst; typed("titel", false); typed("tekst", false); paint(true); say("De eerdere versie staat er weer."); }))(); },
    async herhaal(elke) {
      try { const r = await api(`/api/notities/${cur.id}/herhaal`, { method: "PUT", body: { elke, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } }); cur.herhaal = r.herhaal; say(elke ? "Dit lijstje gaat vanzelf weer open." : "Het lijstje blijft zoals het is."); return true; }
      catch (err) { say(err.message); return false; }
    },
    async herinner() { await save(); vandaag().aanpassen({ soort: "taak", titel: (titel.value.trim() || tekst.value.trim().split("\n")[0].replace(/^[☐☑]\s*/, "") || "Notitie").slice(0, 200) }, () => say("De herinnering staat bij je taken.")); },
  });

  const versies = createNotitieversies({ api, esc }), aan = maakMeetypen(tekst), mensen = $("#noteMensen");
  /** Alleen wat er anders is in het veld zetten: je cursor blijft staan waar hij stond. */
  const vul = (el, wil) => { if (el.value === wil) return; const s = eenStuk(el.value, wil); el.setRangeText(s.erin, s.van, s.tot, "preserve"); if (el.value !== wil) el.value = wil; };

  /** Elders gewijzigd: beide wijzigingen erin. false = jullie wijzigden dezelfde woorden. */
  async function voegErbij(n, mijn) {
    for (let keer = 0; keer < 3; keer++) {
      const hun = await api(`/api/notities/${n.id}`), t = voegSamen(n.titel, mijn.titel, hun.titel), b = voegSamen(n.tekst, mijn.tekst, hun.tekst); if (hun.weg || hun.schrijven === false || t === null || b === null) return false;
      const nu = { titel: t, tekst: b };
      try { return { r: t === hun.titel && b === hun.tekst ? hun : await api(`/api/notities/${n.id}`, { method: "PATCH", body: { ...nu, basis: hun.gewijzigd } }), nu }; }
      catch (err) { if (err.status !== 409) throw err; }
    }
    return false;
  }

  /** Bewaren wat er nu staat. Steeds één tegelijk; typte je intussen door, dan volgt er vanzelf nog een. */
  async function save() {
    clearTimeout(wait);
    if (!dirty()) return busy ?? undefined;
    await sessie?.rustig();
    if (actief()) { if (!sessie.klaar()) say("Opslaan…"); if (await sessie.bewaar()) return; return save(); }
    if (busy) { await busy; return save(); }
    if (!dirty() || (!cur.id && !titel.value.trim() && !tekst.value.trim())) return;
    const n = cur, stuur = { titel: titel.value, tekst: tekst.value }, first = !n.id; let now = { ...stuur };
    say("Opslaan…");
    busy = (async () => {
      let r, copy = false;
      try {
        try { r = await (n.id ? api(`/api/notities/${n.id}`, { method: "PATCH", body: { ...now, basis: n.gewijzigd } }) : api("/api/notities", { method: "POST", body: now })); }
        catch (err) {
          // Elders gewijzigd, weggegooid of niet meer met je gedeeld: jouw tekst nooit kwijtraken en de andere versie niet overschrijven.
          if (!n.id || ![403, 404, 409].includes(err.status) || err.uncertain) throw err;
          const erbij = err.status === 409 && await voegErbij(n, now);
          if (erbij) ({ r, nu: now } = erbij);
          else { now.titel = `${now.titel || "Notitie"} (kopie)`; r = await api("/api/notities", { method: "POST", body: now }); copy = true; }
        }
      } catch (err) {
        if (cur === n) { say(err.status ? err.message : "Nog niet opgeslagen: geen verbinding. Ik probeer het zo opnieuw."); if (!err.status || err.status >= 500) wait = setTimeout(save, 8000); }
        return;
      }
      if (cur === n) for (const [v, el] of [["titel", titel], ["tekst", tekst]]) {
        const samen = voegSamen(stuur[v], el.value, now[v]); // typte je intussen door, dan komt dat erbovenop
        if (samen !== null) vul(el, samen); else if (!copy) { wait = setTimeout(save, 1200); return; }
      }
      Object.assign(n, r, now, { queued: !!r.queued });
      if (cur !== n) return;
      if (first || copy) { history.replaceState(null, "", `#notities/${r.id}`); begin(); }
      // Typte je intussen door, dan is dat nog niet bewaard: "Opgeslagen" komt dan pas na de volgende keer.
      say(copy ? "Deze notitie was ook ergens anders gewijzigd. Jouw versie is als kopie bewaard." : dirty() ? "" : "Opgeslagen"); paint();
    })();
    try { await busy; } finally { busy = null; }
    load();
  }
  /** Je veranderde iets in een veld. `getypt` = op één plek, waar je cursor staat. */
  const typed = (veld, getypt = true) => { clearTimeout(wait); say(""); if (!sessie?.lokaal(veld, getypt)) wait = setTimeout(save, 1200); };
  titel.oninput = () => typed("titel"); tekst.oninput = () => typed("tekst");

  /** Meedoen met wie deze notitie ook open heeft. Alleen als hij in je cloud staat en er niets van op dit toestel wacht. */
  function begin() {
    sessie?.dicht(); sessie = null; const n = cur; toonMensen([]); if (!(n?.id > 0) || n.weg || n.queued) return;
    const s = sessie = samen().koppel({
      ding: `notitie:${n.id}`, velden: { titel, tekst }, basis: () => ({ titel: n.titel, tekst: n.tekst }),
      vooraf: async () => { while (busy) await busy; return !n.queued; },
      bijTekst(veld) { if (veld === "tekst") lijstje.bij(); }, bijMensen: (lijst) => { if (cur === n) toonMensen(lijst); },
      bijBewaard({ velden, gewijzigd, mijn }) { Object.assign(n, velden, { gewijzigd }); if (mijn) { say("Opgeslagen"); void load(); } },
      bijSchrijven(mag) { if (mag === (n.schrijven !== false)) return; n.schrijven = mag; say(vanWie(n)); paint(); },
      bijWeg(mijn) { if (sessie !== s) return; sessie = null; if (mijn) { n.schrijven = true; void save(); } else void open(n.id, true); },
      bijLos: () => void save(),
    });
  }
  function toonMensen(lijst) {
    const wie = wieErZijn(lijst); if (mensen.textContent !== wie) mensen.textContent = wie; mensen.hidden = !wie;
    aan.toon(lijst.filter((m) => m.plek?.veld === "tekst").map((m) => ({ naam: m.zelf ? "Jij" : m.naam, van: m.plek.van, tot: m.plek.tot, vers: m.typt })));
  }
  titel.onblur = tekst.onblur = () => save();
  titel.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); tekst.focus(); } };
  document.addEventListener("visibilitychange", () => { if (tab.hidden) return; if (document.hidden) save(); });

  const vanWie = (n) => (n.schrijven === false ? `Van ${n.eigenaar}, alleen kijken` : `Van ${n.eigenaar}`);
  /** `zelfde` = de notitie die al open stond: je cursor en wat je in het lijstje typte blijven dan staan. */
  function edit(n, zelfde = false) {
    cur = n; if (zelfde) { vul(titel, n.titel); vul(tekst, n.tekst); } else { titel.value = n?.titel ?? ""; tekst.value = n?.tekst ?? ""; }
    say(!n?.id ? "" : n.weg ? "Deze notitie ligt in de prullenbak." : n.eigenaar ? vanWie(n) : `Gewijzigd: ${phoneScreen() ? day(n.gewijzigd) : datumTijd(n.gewijzigd)}`);
    paint(!zelfde); begin();
  }
  async function open(id, again = false) {
    if (id === "nieuw") { edit({ id: null, titel: "", tekst: "" }); titel.focus(); return; }
    const was = cur;
    try {
      const n = await api(`/api/notities/${id}`);
      if (again && (cur !== was || actief() || dirty())) return;
      // Zonder verbinding gemaakt en nu in je cloud: dan heeft hij een echt nummer.
      if (again && was.id < 0 && n.id > 0) history.replaceState(null, "", `#notities/${n.id}`);
      else if (again && n.gewijzigd === was.gewijzigd && n.schrijven === was.schrijven && n.weg === was.weg && !!n.queued === !!was.queued) return;
      edit(n, again);
    } catch (err) { if (again && (cur !== was || !(err.status === 404 && was?.eigenaar))) return; edit(null); if (err.status === 404) go(); else { list.innerHTML = `<li class="files-empty">${esc(err.message)}</li>`; } }
  }

  /** De lijst, en de open notitie als je er niet net in schrijft. */
  async function ververs() { gezin().refresh(); await load(); if (cur?.id && !actief() && !dirty()) await open(cur.id, true); }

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
  $("#noteWeergave").onclick = () => kiezer.kies(beeld.nu(), (w) => { beeld.kies(w); st.page = 0; load(); });
  volgorde.onchange = () => { st.sort = volgorde.value; st.page = 0; load(); };
  let typing; zoek.oninput = () => { clearTimeout(typing); typing = setTimeout(() => { st.page = 0; load(); }, 250); };

  return {
    async show(sub) {
      st.sort ||= gedrag().alles().sorteer;
      await save(); // eerst bewaren waar je mee bezig was
      if (!sub) edit(null); else if (sub === "nieuw" ? cur?.id !== null || !cur : String(cur?.id) !== sub) await open(sub);
      else if (cur.id) { if (!actief()) await open(cur.id, true); if (cur && !sessie) begin(); } // hij stond nog open van daarnet; intussen kan er iets aan veranderd zijn
      gezin().refresh(); await load();
    },
    /** Je gaat naar een ander scherm: dan lees je ook niet meer mee. */
    async leave() { await save(); if (!tab.hidden) return; sessie?.dicht(); sessie = null; toonMensen([]); },
    /** Na een wijziging bij Hoe Notities werkt. */
    keuze(w) { if ("sorteer" in w) st.sort = w.sorteer ?? "gewijzigd"; if ("weergave" in w) beeld.opnieuw(); st.page = 0; },
    ververs,
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createNotities({ ...c, gezin: () => delen.gezin, vandaag: () => delen.vandaag, samenvatten: () => delen.samenvatten, omgevingen: () => delen.omgevingen, verplaatsen: () => delen.verplaatsen, gedrag: () => delen.notitiegedrag, samen: () => delen.samen }) };
