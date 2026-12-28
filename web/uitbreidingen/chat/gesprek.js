import { icoon } from "/shared/iconen.js";
import { haal, zet } from "/shared/lade.js";
import { bytes, tijd } from "/shared/weergave.js";
import { maakMeesturen } from "./meesturen.js";
import { ava, bewaarTekst, dagKop, gebeurtenis, naamVan, rondje, tekstMetLinks, zelfdeDag } from "./woorden.js";

/**
 * Een open gesprek: de berichten, het tekstveld en wie er typt. Van de server komt steeds een blad (src/chat/berichten.ts); wat nog weg moet staat
 * er onderaan bij (features/chat.js). Alleen wat veranderde wordt opnieuw getekend, zodat je selectie en de plek waar je leest blijven staan.
 */
const PER_BLAD = 40, BIJ_ELKAAR = 5 * 60_000, TYPT = 6_000, TYPT_ELKE = 3_000, KLAD = "chat-klad", ONDERAAN = 60;

/** `op`: wat het scherm eromheen doet: { terug, menu(gesprek), bericht(bericht, gesprek), veranderd() }. */
export function maakGesprek(kit, vak, op) {
  const { api, esc, me, delen, melding, gast } = kit, ik = () => me().id, $ = (s) => vak.querySelector(s);
  let st = null, beurt = 0, klad = null, typtKlok, typtLaatst = 0;
  const typers = new Map(), meesturen = maakMeesturen(kit);

  const naam = (id) => (id === ik() ? null : st.namen.get(id) || "Iemand");
  const volgorde = () => [...st.berichten.values()].sort((a, b) => a.nr - b.nr), laatste = () => Math.max(0, ...st.berichten.keys());
  const inBeeld = () => st && !document.hidden && !!vak.offsetParent;

  // ───────── Tekenen ─────────

  const beeldje = (b) => (b.weg ? `<span class="chat-bestand weg">${icoon("bestand")}<span class="grow">${esc(b.naam)}<small>Staat niet meer in de cloud</small></span></span>`
    : b.kijk ? `<button type="button" class="chat-foto" data-bijlage="${b.id}" aria-label="${esc(b.naam)}"><img src="/api/chat/bijlage/${b.id}/klein" alt="" loading="lazy">${b.kijk === "film" ? `<i>${icoon("speel")}</i>` : ""}</button>`
      : `<button type="button" class="chat-bestand" data-bijlage="${b.id}">${icoon("bestand")}<span class="grow">${esc(b.naam)}<small>${bytes(b.grootte)}</small></span></button>`);
  const bijlagenHtml = (l) => (l?.length ? `<div class="chat-bijlagen">${l.map(beeldje).join("")}</div>` : "");
  const citaat = (a) => (a.nr ? `<button type="button" class="chat-citaat" data-naar="${a.nr}"><b>${esc(naam(a.van) ?? "Jij")}</b><span>${esc(a.tekst || "Dit bericht is weggehaald.")}</span></button>` : `<span class="chat-citaat"><span>Een bericht dat er niet meer staat</span></span>`);

  /** Alle regels, van boven naar beneden: { k: kenmerk, klas, html, nr }. */
  function regels() {
    const uit = [], met = st.gesprek.soort !== "mens"; let vorig = null, dag = 0;
    for (const b of volgorde()) {
      if (!dag || !zelfdeDag(dag, b.op)) { uit.push({ k: `dag${new Date(b.op).toDateString()}`, klas: "chat-dag", html: `<span>${esc(dagKop(b.op))}</span>` }); vorig = null; dag = b.op; }
      if (b.nr === st.grens) { uit.push({ k: "grens", klas: "chat-grens", html: "<span>Nieuw</span>" }); vorig = null; }
      if (b.wat) { uit.push({ k: `b${b.nr}`, klas: "chat-gebeurd", html: `<span>${esc(gebeurtenis(b, naam))}</span>`, nr: b.nr }); vorig = null; continue; }
      const eigen = b.van === ik(), door = vorig?.van === b.van && b.op - vorig.op < BIJ_ELKAAR;
      uit.push({ k: `b${b.nr}`, nr: b.nr, klas: `chat-b${eigen ? " ik" : ""}${door ? " door" : ""}${b.weg ? " weg" : ""}`, html: `${met && !eigen ? (door ? '<span class="chat-ruim"></span>' : ava(naam(b.van), esc)) : ""}<div class="chat-wolk">${met && !eigen && !door ? `<b class="chat-van">${esc(naam(b.van))}</b>` : ""}${b.antwoord ? citaat(b.antwoord) : ""}${bijlagenHtml(b.bijlagen)}${
        b.weg ? "<p>Dit bericht is weggehaald.</p>" : b.tekst ? `<p>${tekstMetLinks(b.tekst, esc)}</p>` : ""}<small>${b.gewijzigd ? `Gewijzigd, ${tijd(b.op)}` : tijd(b.op)}</small></div>${b.weg ? "" : `<button type="button" class="ghost icoonknop chat-puntjes" data-bericht="${b.nr}" aria-label="Wat wil je met dit bericht doen?">${icoon("puntjes")}</button>`}` });
      vorig = b;
    }
    for (const w of delen.chat.wacht(st.id)) uit.push({ k: `w${w.sleutel}`, klas: ["chat-b", "ik", "wacht", w.fout ? "fout" : ""].join(" "), html: `<div class="chat-wolk">${w.antwoord ? citaat(w.antwoord) : ""}${w.bijlagen?.length ? `<div class="chat-bijlagen">${w.bijlagen.map((b) => `<span class="chat-bestand">${icoon(b.soort === "foto" ? "foto" : "bestand")}<span class="grow">${esc(b.naam)}</span></span>`).join("")}</div>` : ""}${w.tekst ? `<p>${tekstMetLinks(w.tekst, esc)}</p>` : ""}${
      w.fout ? `<small class="error">${esc(w.fout)}</small><div class="chat-mis"><button type="button" class="link" data-opnieuw="${w.sleutel}">Opnieuw versturen</button><button type="button" class="link" data-vergeet="${w.sleutel}">Weghalen</button></div>` : `<small>${icoon("klok", "klein")} ${w.wacht ? "Gaat weg zodra er verbinding is" : "Wordt verstuurd"}</small>`}</div>` });
    return uit;
  }
  function teken() {
    const log = $(".chat-log"), er = new Map([...log.children].map((e) => [e.dataset.k, e])), l = regels(); let plek = log.firstElementChild;
    for (const r of l) {
      let li = er.get(r.k); er.delete(r.k);
      if (!li) { li = document.createElement("li"); li.dataset.k = r.k; }
      if (li.klas !== r.klas) { li.klas = r.klas; li.className = r.klas; }
      if (li.stond !== r.html) { li.stond = r.html; li.innerHTML = r.html; }
      if (li === plek) plek = plek.nextElementSibling; else log.insertBefore(li, plek);
    }
    for (const li of er.values()) li.remove();
    $(".chat-leeg").hidden = !!l.length || st.laadt; $("[data-eerder]").hidden = !st.eerder; toonNieuwer(); if (st.onder && !st.later) onderaan();
  }
  const rol = () => $(".chat-rol");
  function onderaan() { const r = rol(); r.scrollTop = r.scrollHeight; }
  function toonNieuwer() {
    const k = $("[data-nieuwste]"), n = [...st.berichten.values()].filter((b) => b.nr > st.gelezen && b.van !== ik() && !b.wat && !b.weg).length;
    k.hidden = st.onder && !st.later; k.querySelector("span").textContent = n === 1 ? "1 nieuw bericht" : n ? `${n} nieuwe berichten` : "Naar het nieuwste";
  }
  function tekenKop() {
    const g = st.gesprek, anderen = g.mensen.filter((m) => m.id !== ik());
    $(".chat-naam").innerHTML = `${rondje(g, ik(), esc)}<span class="grow"><b>${esc(naamVan(g, ik()))}</b><small></small></span>`; toonTypers();
    $("[data-video]").hidden = !!gast || g.zelf || g.weg;
    $(".chat-invoer").hidden = g.weg; $(".chat-dicht").hidden = !g.weg;
    $(".chat-leeg").innerHTML = `${icoon("gesprek")}<span>${g.zelf ? "Hier schrijf je dingen aan jezelf: een linkje, een foto, iets om te onthouden." : !anderen.length && g.ding ? "Je bent hier nog alleen. Zodra er iemand bij mag, praat die vanzelf mee." : `Zeg hallo tegen ${esc(naamVan(g, ik()))}.`}</span><small>${bewaarTekst(st.bewaren)}</small>`;
  }
  function toonTypers() {
    const el = $(".chat-naam small"); if (!el) return; const g = st.gesprek, wie = [...typers.values()].map((t) => t.naam);
    el.classList.toggle("typt", !!wie.length);
    el.textContent = wie.length ? (wie.length === 1 ? `${wie[0]} typt…` : `${wie.slice(0, -1).join(", ")} en ${wie.at(-1)} typen…`) : g.zelf ? "Alleen jij ziet dit"
      : g.soort === "mens" ? (g.mensen.some((m) => m.gast) ? "Gast van buiten je cloud" : "") : g.aantal === 1 ? "Alleen jij" : [`${g.aantal} mensen`, g.stil ? "stil" : ""].filter(Boolean).join(" · ");
  }

  // ───────── Ophalen ─────────

  function neem(r, heel = false) {
    if (heel) st.berichten.clear();
    Object.assign(st, { gesprek: r.gesprek, bewaren: r.bewaren }); st.gelezen = Math.max(st.gelezen ?? 0, r.gelezen);
    for (const m of [...r.namen, ...r.gesprek.mensen]) st.namen.set(m.id, m.naam); for (const b of r.berichten) st.berichten.set(b.nr, b);
  }
  const vraag = (id, q) => api(`/api/chat/${id}?${new URLSearchParams(q)}`);
  /** `zelf`: iemand drukte op de knop. Bij het schuiven proberen we het na een mislukking pas even later weer, en zeggen we niets. */
  async function blad(q, wat, zelf) {
    if (st.haalt || !zelf && Date.now() < (st.straks ?? 0)) return; const mijn = beurt; st.haalt = true;
    try {
      const r = await vraag(st.id, { aantal: PER_BLAD, ...q }); if (mijn !== beurt) return;
      const el = rol(), hoog = el.scrollHeight - el.scrollTop; neem(r); st[wat] = r[wat]; teken(); if (wat === "eerder") el.scrollTop = el.scrollHeight - hoog;
    } catch (err) { if (mijn === beurt) { st.straks = Date.now() + 5000; if (zelf) melding(err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw."); } } finally { if (mijn === beurt) st.haalt = false; }
  }
  const eerder = (zelf) => blad({ voor: Math.min(...st.berichten.keys()) }, "eerder", zelf), later = () => blad({ na: laatste() }, "later");

  /** Er kwam iets bij, of er veranderde iets. `nr`: alleen dat bericht. */
  async function bij(nr) {
    if (!st || st.laadt) return; const mijn = beurt;
    if (nr) { if (!st.berichten.has(nr)) return; const r = await vraag(st.id, { rond: nr, aantal: 2 }); if (mijn === beurt) { neem(r); teken(); } return; }
    if (st.later) { st.erIsMeer = true; return toonNieuwer(); }
    const r = await vraag(st.id, { na: laatste(), aantal: 100 }); if (mijn !== beurt) return;
    neem(r); st.later = r.later; tekenKop(); teken(); void gelezen(); if (r.later) await later();
  }
  /** Zonder open lijn, of na een tijd weg: het laatste blad opnieuw, want er kan ook iets gewijzigd of weggehaald zijn. */
  async function ververs() {
    if (!st || st.laadt || st.haalt) return; const mijn = beurt; if (st.later) return;
    const r = await vraag(st.id, { aantal: PER_BLAD }); if (mijn !== beurt || r.gesprek.nr < st.gesprek.nr) return; // ouder dan wat er staat: van dit toestel, zonder verbinding
    // Was er meer nieuws dan op een blad past, dan zit er een gat: begin dan bij dit blad.
    const eerste = r.berichten[0]?.nr ?? 0, gat = r.eerder && st.berichten.size > 0 && laatste() < eerste;
    if (!gat) for (const n of [...st.berichten.keys()]) if (n >= eerste) st.berichten.delete(n);
    neem(r, gat || !r.berichten.length); if (gat || !r.eerder) st.eerder = r.eerder; if (!r.eerder) for (const n of [...st.berichten.keys()]) if (n < eerste) st.berichten.delete(n);
    tekenKop(); teken(); void gelezen();
  }
  /** Gelezen is wat je echt voor je hebt gehad: de app open, dit gesprek in beeld, en onderaan. */
  async function gelezen() {
    if (!inBeeld() || !st.onder || st.later || laatste() <= st.gelezen) return;
    const nr = laatste(), id = st.id; st.gelezen = nr; toonNieuwer();
    try { const r = await api(`/api/chat/${id}/gelezen`, { method: "POST", body: { nr } }); delen.chat.toon(r.nieuw); op.veranderd(); } catch { if (st?.id === id) st.gelezen = Math.min(st.gelezen, nr - 1); }
  }

  // ───────── Openen ─────────

  /** `rond`: bij dat bericht. `eind`: meteen onderaan, ook als er veel nieuw is. */
  async function open(id, rond = 0, eind = false) {
    if (st?.id === id && !st.laadt && !st.fout && !rond) { $("textarea")?.focus({ preventScroll: true }); return ververs(); }
    dicht(); const mijn = ++beurt; st = { id, berichten: new Map(), namen: new Map(), onder: true, laadt: true, eerder: false, later: false, grens: 0, bijlagen: [], gemist: [] };
    vak.innerHTML = `<div class="chat-kop"><button type="button" class="ghost icoonknop chat-terug" data-terug aria-label="Terug">${icoon("links")}</button><button type="button" class="chat-naam" data-menu><b>Chat</b></button>
        <button type="button" class="ghost icoonknop" data-video aria-label="Videogesprek" hidden>${icoon("camera")}</button><button type="button" class="ghost icoonknop" data-menu aria-label="Over dit gesprek">${icoon("puntjes")}</button></div>
      <div class="chat-rol" tabindex="0" aria-label="Berichten"><button type="button" class="ghost" data-eerder hidden>Eerdere berichten</button><div class="chat-verloop" role="log"><ol class="chat-log"></ol></div><div class="files-empty chat-leeg" hidden></div></div>
      <button type="button" class="chat-nieuwste" data-nieuwste data-geen-icoon hidden>${icoon("download")}<span></span></button>
      <div class="chat-dicht muted" hidden>Diegene gebruikt Chat hier niet meer. Je kunt alles nog wel nalezen.</div>
      <form class="chat-invoer"><div class="chat-bij" hidden></div><ul class="chat-mee" hidden></ul>
        ${gast ? "" : `<button type="button" class="ghost icoonknop" data-erbij aria-label="Foto of bestand meesturen">${icoon("plus")}</button>`}<textarea name="tekst" rows="1" maxlength="10000" placeholder="Bericht" aria-label="Bericht"></textarea><button class="primary icoonknop" aria-label="Versturen">${icoon("verzonden")}</button></form>`;
    koppel();
    try {
      let r = await vraag(id, rond ? { rond, aantal: PER_BLAD } : { aantal: PER_BLAD }); if (mijn !== beurt) return;
      // Meer nieuws dan op een blad past: begin bij het eerste dat je nog niet las.
      if (!rond && !eind && r.eerder && r.gesprek.nieuw && r.berichten[0].nr > r.gelezen + 1) { r = await vraag(id, { rond: r.gelezen + 1, aantal: 2 * PER_BLAD }).catch(() => r); if (mijn !== beurt) return; }
      st.laadt = false; neem(r); Object.assign(st, { eerder: r.eerder, later: r.later });
      if (r.gesprek.nieuw && !eind) st.grens = volgorde().find((b) => b.nr > r.gelezen && b.van !== ik() && !b.wat && !b.weg)?.nr ?? 0;
      const doel = rond || (!eind && (r.later || r.gesprek.nieuw > 5) ? st.grens : 0); st.onder = !doel;
      tekenKop(); teken();
      if (doel) naarNr(doel, !!rond); meetOnder(); void gelezen(); for (const o of st.gemist.splice(0)) hoor(o);
      // Op een trage telefoon duurt het klad even. Typte je intussen al, dan blijft dat staan. Typ je ergens anders, zoals in het zoekveld, dan blijft de cursor daar.
      klad ??= await haal(KLAD, {}); if (mijn === beurt) { const t = veld(); if (t.value || st.wijzigt) bewaarKlad(); else t.value = klad[id] ?? ""; groei(); if (!matchMedia("(max-width: 900px)").matches && !document.activeElement?.matches("input, textarea, select")) $("textarea").focus({ preventScroll: true }); }
    } catch (err) {
      if (mijn !== beurt) return; st.fout = true; st.laadt = false;
      $(".chat-naam").innerHTML = "<b>Chat</b>"; $(".chat-invoer").hidden = true; $(".chat-leeg").hidden = false;
      $(".chat-leeg").innerHTML = `${icoon("fout")}<span>${esc(err.status && err.status !== 503 ? err.message : "Geen verbinding met je cloud. Zodra die er is, staan je berichten hier.")}</span>`;
    }
  }
  function dicht() { if (!st) return; clearTimeout(typtKlok); for (const t of typers.values()) clearTimeout(t.klok); typers.clear(); beurt++; st = null; vak.innerHTML = ""; }

  async function naarNr(nr, licht = true) {
    if (!st.berichten.has(nr)) { const id = st.id; return open(id, nr); }
    const li = $(`[data-k="b${nr}"]`); li?.scrollIntoView({ block: "center" });
    if (li && licht) { li.classList.add("licht"); setTimeout(() => li.classList.remove("licht"), 2_000); }
  }
  function meetOnder() { const r = rol(); if (!r) return; st.onder = r.scrollHeight - r.scrollTop - r.clientHeight < ONDERAAN; toonNieuwer(); }

  // ───────── Schrijven ─────────

  const veld = () => $("textarea");
  function groei() { const t = veld(); t.style.height = "auto"; t.style.height = `${Math.min(t.scrollHeight + 2, 140)}px`; }
  function bewaarKlad() { if (!klad || st.wijzigt) return; const t = veld().value; if (t.trim()) klad[st.id] = t; else delete klad[st.id]; void zet(KLAD, klad); }
  /** De regel boven het tekstveld: waar je op antwoordt, of dat je iets wijzigt. */
  function tekenBij() {
    const el = $(".chat-bij"), b = st.wijzigt ?? st.antwoord; el.hidden = !b;
    el.innerHTML = b ? `${icoon(st.wijzigt ? "schrijf" : "antwoord")}<span class="grow"><b>${st.wijzigt ? "Bericht wijzigen" : esc(naam(b.van) ?? "Jij")}</b><span>${esc(b.tekst || b.bijlagen.map((x) => x.naam).join(", "))}</span></span><button type="button" class="ghost icoonknop" data-geenbij aria-label="Annuleren">${icoon("sluit")}</button>` : "";
    const mee = $(".chat-mee"); mee.hidden = !st.bijlagen.length;
    mee.innerHTML = st.bijlagen.map((x, i) => `<li>${icoon(x.soort === "foto" ? "foto" : "bestand")}<span>${esc(x.naam)}</span><button type="button" class="ghost icoonknop" data-uitmee="${i}" aria-label="${esc(x.naam)}: niet meesturen">${icoon("sluit")}</button></li>`).join("");
  }
  function antwoord(b) { if (st.wijzigt) stopWijzig(); st.antwoord = b; tekenBij(); veld().focus(); }
  function wijzig(b) { st.antwoord = null; st.wijzigt = b; tekenBij(); veld().value = b.tekst; groei(); veld().focus(); }
  function stopWijzig() { st.wijzigt = null; veld().value = klad?.[st.id] ?? ""; tekenBij(); groei(); }
  function voegToe(lijst) { st.bijlagen = [...st.bijlagen, ...lijst].slice(0, 20); tekenBij(); veld().focus(); }
  /** Zet iets klaar in het tekstveld; jij stuurt het zelf weg. */
  function zetKlaar(tekst) { const t = veld(); t.value = [t.value.trim(), tekst].filter(Boolean).join("\n"); groei(); bewaarKlad(); t.focus(); }

  async function verstuur() {
    const t = veld(), tekst = t.value.trim();
    if (st.wijzigt) {
      const b = st.wijzigt; if (!tekst && !b.bijlagen.length) return t.focus();
      try { const n = await api(`/api/chat/${st.id}/berichten/${b.nr}`, { method: "PATCH", body: { tekst } }); st.berichten.set(n.nr, n); stopWijzig(); teken(); op.veranderd(); } catch (err) { melding(err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw."); }
      return;
    }
    if (!tekst && !st.bijlagen.length) return t.focus();
    const { antwoord: a, bijlagen, id } = st; st.antwoord = null; st.bijlagen = []; st.grens = 0; t.value = ""; typtLaatst = 0; groei(); bewaarKlad(); tekenBij();
    if (st.later) await open(id); if (st?.id !== id) return; st.onder = true;
    delen.chat.stuur(id, { tekst, ...(a ? { antwoord: { nr: a.nr, van: a.van, tekst: a.tekst.slice(0, 160) } } : {}), ...(bijlagen.length ? { bijlagen } : {}) });
  }
  function typ() {
    groei(); bewaarKlad();
    if (!veld().value.trim() || st.wijzigt || st.gesprek?.aantal < 2 || !delen.lijn.id() || Date.now() - typtLaatst < TYPT_ELKE) return;
    typtLaatst = Date.now(); api(`/api/chat/${st.id}/typt`, { method: "POST", body: {} }).catch(() => {});
  }
  async function vanToestel(bestanden) {
    if (!bestanden?.length || gast) return; const mijn = beurt;
    try { const l = await meesturen.haalOp([...bestanden]); if (mijn === beurt) voegToe(l); } catch (err) { melding(err.status || err.eigen ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw."); }
  }

  function koppel() {
    const el = rol(), form = $(".chat-invoer"), t = veld(), mijn = beurt; let scrolt = false;
    el.addEventListener("scroll", () => {
      if (scrolt) return; scrolt = true;
      requestAnimationFrame(() => { scrolt = false; if (mijn !== beurt || st.laadt || st.fout) return; meetOnder(); if (el.scrollTop < 120 && st.eerder) void eerder(); if (st.onder && st.later) void later(); else if (st.onder) void gelezen(); });
    }, { passive: true });
    // Gaat het toetsenbord open of wordt het tekstveld hoger, dan blijft het laatste bericht in beeld.
    new ResizeObserver(() => { if (mijn === beurt && st.onder && !st.later) onderaan(); }).observe(el);
    form.onsubmit = (e) => { e.preventDefault(); void verstuur(); };
    t.oninput = typ;
    // Op een telefoon is Enter een nieuwe regel; daar staat de knop naast je duim.
    t.onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); form.requestSubmit(); }
      else if (e.key === "Escape" && (st.wijzigt || st.antwoord)) { e.preventDefault(); st.antwoord = null; st.wijzigt ? stopWijzig() : tekenBij(); }
      else if (e.key === "ArrowUp" && !t.value && !st.wijzigt) { const b = volgorde().findLast((x) => x.van === ik() && !x.wat && !x.weg); if (b && !st.later) { e.preventDefault(); wijzig(b); } }
    };
    t.onpaste = (e) => { if (e.clipboardData?.files.length && !gast) { e.preventDefault(); void vanToestel(e.clipboardData.files); } };
    vak.ondragover = (e) => { if (!gast && e.dataTransfer?.types.includes("Files")) { e.preventDefault(); vak.classList.add("sleept"); } }; vak.ondragleave = (e) => { if (!vak.contains(e.relatedTarget)) vak.classList.remove("sleept"); };
    vak.ondrop = (e) => { vak.classList.remove("sleept"); if (!gast && e.dataTransfer?.files.length) { e.preventDefault(); void vanToestel(e.dataTransfer.files); } };
  }
  vak.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k || !st) return; const d = k.dataset;
    if ("terug" in d) return op.terug(); if (st.laadt) return;
    if ("menu" in d) return st.fout || op.menu(st.gesprek, st.bewaren);
    if ("eerder" in d) return eerder(true);
    if ("nieuwste" in d) { if (st.later) { const id = st.id; dicht(); return open(id, 0, true); } st.onder = true; onderaan(); return gelezen(); }
    if (d.naar) return naarNr(Number(d.naar));
    if (d.bericht) return op.bericht(st.berichten.get(Number(d.bericht)), st.gesprek);
    if (d.bijlage) { const b = volgorde().flatMap((x) => x.bijlagen ?? []).find((x) => x.id === Number(d.bijlage)); return b && meesturen.bekijk(b); }
    if (d.opnieuw) return delen.chat.opnieuw(d.opnieuw);
    if (d.vergeet) { const b = delen.chat.vergeet(d.vergeet); if (b?.tekst && !veld().value.trim()) { veld().value = b.tekst; groei(); bewaarKlad(); } return; }
    if ("geenbij" in d) { st.antwoord = null; return st.wijzigt ? stopWijzig() : tekenBij(); }
    if (d.uitmee) { st.bijlagen.splice(Number(d.uitmee), 1); return tekenBij(); }
    if ("erbij" in d) return meesturen.kies(voegToe, vanToestel);
    if ("video" in d) {
      k.disabled = true;
      try { zetKlaar(`Videogesprek: ${(await api("/api/koppelingen/vergaderlink", { method: "POST", body: {} })).link}`); melding("De link staat klaar. Druk op versturen, dan kan iedereen hier meedoen."); }
      catch (err) { op.geenVideo(err); } finally { k.disabled = false; }
    }
  });
  document.addEventListener("visibilitychange", () => { if (inBeeld() && !st.laadt && !st.fout) void gelezen(); });

  // Een bericht van jezelf ging weg, of er wacht er een.
  delen.chat.bij((id, bericht) => { if (st?.id !== id || st.laadt || st.fout) return; if (bericht && !st.later) { st.berichten.set(bericht.nr, bericht); st.gelezen = Math.max(st.gelezen, bericht.nr); } teken(); if (bericht) op.veranderd(); });
  /** Lukt het ophalen even niet, dan een paar keer opnieuw: er komt misschien geen volgend bericht dat het goedmaakt. */
  function haalOp(nr, keer = 0) {
    const mijn = beurt;
    bij(nr).catch((e) => { if (mijn === beurt && keer < 4 && !(e.status >= 400 && e.status < 500 && e.status !== 429)) setTimeout(() => { if (mijn === beurt) haalOp(nr, keer + 1); }, 1_000 * 2 ** keer); });
  }
  /** Over de open lijn (src/lijn). Komt er iets terwijl het gesprek nog laadt, dan kan het net niet op dat blad staan: daarna alsnog ophalen. */
  function hoor(o) {
    if (st?.id !== o.id || st.fout) return; if (st.laadt) { if (!o.typt) st.gemist.push(o); return; }
    if (o.typt) {
      if (o.typt.id === ik()) return; clearTimeout(typers.get(o.typt.id)?.klok);
      typers.set(o.typt.id, { naam: o.typt.naam, klok: setTimeout(() => { typers.delete(o.typt.id); if (st) toonTypers(); }, TYPT) }); return toonTypers();
    }
    typers.clear(); toonTypers(); haalOp(o.anders ? o.nr : 0);
  }
  return { open, dicht, ververs, hoor, antwoord, wijzig, bij: () => bij(), id: () => st?.id ?? null, gelezen, gesprek: () => st?.gesprek,
    weg(b) { if (st) { st.berichten.set(b.nr, { nr: b.nr, van: b.van, op: b.op, weg: true }); teken(); } } };
}
