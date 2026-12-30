import { vak } from "/shared/vak.js";
import { icoon } from "/shared/iconen.js";
import { beeldVraag, bladVraag, invoegVraag, tabelVraag } from "/shared/bewerkvragen.js";

/**
 * Word, Excel en tekst bekijken en bewerken in het venster van Bestanden. Bewaren gebeurt pas als je op Opslaan tikt; heeft iemand
 * anders het bestand intussen gewijzigd, dan kun je jouw versie als kopie bewaren (src/bestanden/bewerken.ts).
 */
const DIAS = /\.pptx$/i, WORD = /\.docx$/i, BLAD = /\.xls[xm]$/i, TEKST = /\.(txt|md|csv|log|ini|json|ya?ml)$/i, SOORT = { document: ".docx", rekenblad: ".xlsx", tekst: ".txt" };

export function createBewerken({ api, esc, me, viewer, sluit, klaar }) {
  const $ = (s, el = viewer) => el.querySelector(s), knop = $("[data-bewerk]");
  let nu = null; // { f, box, basis, bezig (aan het bewerken), vuil, blob(), begin() }

  const kan = (f) => WORD.test(f.naam) || BLAD.test(f.naam) || DIAS.test(f.naam) || (TEKST.test(f.naam) && f.grootte < 1e6);
  const vuil = () => { if (!nu) return; nu.vuil = true; nu.telt = (nu.telt ?? 0) + 1; knop.disabled = false; knop.textContent = "Opslaan"; };
  function stop() { nu?.weg?.(); nu = null; knop.hidden = true; knop.disabled = false; knop.className = "ghost"; }
  function bericht(tekst, fout = false) {
    if (!nu) return; nu.box.querySelector(".bewerk-bericht")?.remove(); if (!tekst) return;
    const p = document.createElement("p"); p.className = `bewerk-bericht${fout ? " error" : ""}`; p.setAttribute("role", fout ? "alert" : "status"); p.textContent = tekst; nu.box.prepend(p);
  }

  // Een versie op dit apparaat blijft aan de originele serverversie gekoppeld. Ook na
  // opnieuw openen blijft de bestaande controle op gelijktijdige wijzigingen gelden.
  const LADE = "eigen-private-concepten";
  const adres = (m) => `/concept/${me()?.id}/${m.f.id}`;
  async function wisConcept(m) {
    if (!m.concept) return;
    try {
      const v = await vak(LADE), r = await v.match(adres(m));
      if (r?.headers.get("X-Concept") === m.concept) await v.delete(adres(m));
      m.concept = null;
    } catch { /* De cloudversie is al veilig opgeslagen. */ }
  }
  async function herstel(m) {
    if (!globalThis.caches || !await caches.has(LADE)) return;
    const v = await vak(LADE), r = await v.match(adres(m));
    if (!r || !r.headers.get("X-Basis") || nu !== m) return;
    const keuze = await vraag("Concept op dit apparaat", "Dit bestand is op dit apparaat bewerkt. Je kunt het concept openen en opnieuw proberen op te slaan.", [["wis", "Concept verwijderen", "ghost danger"], ["", "Cloudversie bekijken", "ghost"], ["open", "Concept openen", "primary"]]);
    if (nu !== m) return;
    if (keuze === "wis") { m.concept = r.headers.get("X-Concept"); await wisConcept(m); }
    if (keuze !== "open") return;
    const bytes = await r.arrayBuffer();
    m.basis = r.headers.get("X-Basis"); m.concept = r.headers.get("X-Concept");
    return bytes;
  }
  async function lokaal(m) {
    const stand = m.telt;
    try {
      const b = await m.blob(), v = await vak(LADE), id = crypto.randomUUID();
      if (nu !== m) return;
      const oud = await v.match(adres(m));
      if (oud && oud.headers.get("X-Concept") !== m.concept) throw new Error("Er staat al een ander concept op dit apparaat.");
      await v.put(adres(m), new Response(b, { headers: { "X-Basis": m.basis, "X-Concept": id } }));
      m.concept = id;
      if (nu !== m) return;
      if (m.telt === stand) { m.vuil = false; sluit(); }
      else bericht("Je hebt intussen verder getypt. Bewaar ook je laatste wijzigingen.");
    } catch (e) { if (nu === m) bericht(e.message, true); }
  }

  /** Geeft false als het beter zoals vroeger getoond kan worden. */
  async function toon(f, box, { meteen = false, lezen, alleenKijken = false }) {
    const mijn = (nu = { f, box, vuil: false }), nog = () => nu === mijn;
    box.className = "viewer-media papier bewerk"; box.innerHTML = `<p class="bewerk-laden">Laden…</p>`;
    try {
      let r = alleenKijken ? null : await fetch(`/api/bestanden/${f.id}/bewerken`, { cache: "no-store" }).catch(() => null);
      if (r && !r.ok && r.status !== 404) throw new Error((await r.json().catch(() => ({}))).error || "Dit bestand kon niet worden opgehaald.");
      const schrijven = r?.ok && r.headers.get("X-Schrijven") === "1"; if (!r?.ok) r = f.data ? new Response(f.data) : await fetch(lezen);
      if (!r.ok) throw new Error("Dit bestand kon niet worden opgehaald.");
      mijn.basis = r.headers.get("X-Versie");
      const concept = schrijven && mijn.basis ? await herstel(mijn).catch(() => null) : null;
      const inhoud = concept ?? await r.arrayBuffer(); if (!nog()) return true;
      await (WORD.test(f.naam) ? word : BLAD.test(f.naam) ? blad : DIAS.test(f.naam) ? dias : tekst)(mijn, inhoud); if (!nog()) { mijn.weg?.(); return true; }
      if (schrijven && mijn.begin) { knop.hidden = false; knop.textContent = "Bewerken"; knop.onclick = tik; if (concept) { begin(); vuil(); } else if (meteen) begin(); }
    } catch (e) {
      if (!nog()) return true;
      mijn.weg?.(); mijn.weg = null;
      box.className = "viewer-media"; box.innerHTML = `<div class="files-geen">${icoon("tekst")}<p>${esc(e.message)}</p></div>`;
    }
    return true;
  }
  const begin = () => { nu.bezig = true; knop.className = "primary"; knop.textContent = "Opslaan"; knop.disabled = true; nu.box.classList.add("bezig"); nu.begin(); };
  const tik = () => (nu.bezig ? bewaar() : begin());

  async function dias(mijn, inhoud) {
    const { presentatie } = await import("/shared/presentatie.js");
    await presentatie(mijn, inhoud, vuil);
  }

  async function bewaar() {
    const mijn = nu; if (!mijn || mijn.loopt) return false; const stand = mijn.telt;
    mijn.loopt = true; knop.disabled = true; knop.textContent = "Bewaren…"; bericht("");
    try {
      const b = await mijn.blob(), fd = new FormData(); fd.append("file", b, mijn.f.naam);
      let r; try { r = await api(`/api/bestanden/${mijn.f.id}/bewerken?basis=${mijn.basis}`, { method: "POST", body: fd }); }
      catch (e) {
        if (e.status === 409) { if (await kopie(mijn, b)) return true; throw new Error("Nog niet opgeslagen."); }
        // Het staat er, alleen loopt de tweede kopie nog. Nog eens opslaan geeft dan dezelfde inhoud, en dat mag.
        if ((!e.status || e.status === 503) && nu === mijn && mijn.basis && await vraag("Geen verbinding met je cloud", "Bewaar een concept op dit apparaat. Open het bestand opnieuw zodra je verbinding hebt en kies dan Opslaan. Bij uitloggen verdwijnt het concept.", [["", "Verder bewerken", "ghost"], ["lokaal", "Concept bewaren", "primary"]]) === "lokaal") {
          await lokaal(mijn); return false;
        }
        throw e.status ? e : new Error("Geen verbinding met je cloud. Je wijzigingen staan nog hier; probeer het zo weer.");
      }
      mijn.basis = r.versie; Object.assign(mijn.f, { grootte: r.grootte, gewijzigd: r.gewijzigd });
      if (mijn.telt === stand) { mijn.vuil = false; await wisConcept(mijn); }
      if (nu === mijn) knop.textContent = mijn.vuil ? "Opslaan" : "Opgeslagen"; klaar(); return true;
    } catch (e) { if (nu === mijn) { bericht(e.message, true); knop.textContent = "Opslaan"; } return false; }
    finally { mijn.loopt = false; if (nu === mijn) knop.disabled = !mijn.vuil; }
  }

  /** Een vraag met knoppen; geeft de waarde van de gekozen knop, of null. */
  function vraag(kop, uitleg, knoppen) {
    return new Promise((ok) => {
      const d = document.createElement("dialog"); d.className = "dlg bewerk-vraag"; d.innerHTML = `<h3>${esc(kop)}</h3><p>${esc(uitleg)}</p><div class="bewerk-knoppen">${knoppen.map(([v, t, k]) => `<button type="button" class="${k}" data-v="${v}">${esc(t)}</button>`).join("")}</div>`;
      document.body.append(d); d.showModal(); d.onclick = (e) => { const v = e.target.dataset?.v; if (v === undefined) return; ok(v || null); d.close(); }; d.addEventListener("close", () => { d.remove(); ok(null); });
    });
  }
  async function kopie(mijn, b) {
    if (await vraag("Intussen gewijzigd", "Iemand anders, of jij op een ander apparaat, heeft dit bestand gewijzigd sinds je het opende. Bewaar jouw versie als kopie, dan raakt er niets kwijt.", [["", "Verder bewerken", "ghost"], ["ja", "Bewaar als kopie", "primary"]]) !== "ja") return false;
    const punt = mijn.f.naam.lastIndexOf("."), naam = `${mijn.f.naam.slice(0, punt)} (mijn versie)${mijn.f.naam.slice(punt)}`, fd = new FormData(); fd.append("file", b, naam);
    const [r] = await api(`/api/bestanden/upload${mijn.f.map ? `?map=${mijn.f.map}` : ""}`, { method: "POST", body: fd }); if (r?.fout) throw new Error(r.fout);
    mijn.vuil = false; await wisConcept(mijn); klaar(); if (nu === mijn) sluit(); return true;
  }
  /** Terug of sluiten terwijl er iets niet bewaard is: eerst vragen. */
  function houTegen() {
    if (!nu?.vuil) return false;
    history.pushState({ bestand: nu.f.id }, ""); const mijn = nu; if (mijn.vraagt) return true; mijn.vraagt = true;
    vraag("Wijzigingen opslaan?", `Je hebt ${mijn.f.naam} gewijzigd en nog niet opgeslagen.`, [["weg", "Niet opslaan", "ghost danger"], ["", "Verder bewerken", "ghost"], ["ja", "Opslaan", "primary"]]).then(async (v) => {
      mijn.vraagt = false; if (nu !== mijn) return;
      if (v === "weg") mijn.vuil = false; if (v === "weg" || (v === "ja" && await bewaar() && !mijn.vuil && nu === mijn)) sluit();
    });
    return true;
  }
  addEventListener("beforeunload", (e) => { if (nu?.vuil) e.preventDefault(); });
  viewer.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && nu) { e.preventDefault(); if (nu.vuil) bewaar(); } });

  // ───────── Tekst ─────────
  async function tekst(m, inhoud) {
    const heel = new TextDecoder().decode(inhoud), bom = new Uint8Array(inhoud)[0] === 0xef, crlf = heel.includes("\r\n"), pre = document.createElement("pre"); pre.textContent = heel; m.box.replaceChildren(pre);
    // Een oude tekencodering of een gewoon bestand met een verkeerde naam: tonen mag, opslaan zou het kapotmaken.
    if (heel.includes("\ufffd") || heel.includes("\0")) return;
    m.begin = () => { const t = document.createElement("textarea"); t.value = pre.textContent; t.setAttribute("aria-label", "Tekst"); t.oninput = vuil; m.box.replaceChildren(t); t.focus(); t.setSelectionRange(0, 0); m.blob = async () => new Blob([(bom ? "\ufeff" : "") + (crlf ? t.value.replace(/\n/g, "\r\n") : t.value)], { type: "text/plain" }); };
  }

  // ───────── Word ─────────
  async function word(m, inhoud) {
    const [{ Word }, vorm, { maakStappen }] = await Promise.all([import("/shared/word.js"), import("/shared/wordvorm.js"), import("/shared/stappen.js")]), w = await Word.lees(inhoud); m.weg = () => w.sluit(); m.blob = () => w.blob();
    m.box.innerHTML = `<div class="bewerk-balk" role="toolbar" aria-label="Opmaak"><select data-kop aria-label="Soort alinea"><option value="">Gewone tekst</option><option value="titel" hidden>Titel</option><option value="1">Kop 1</option><option value="2">Kop 2</option><option value="3">Kop 3</option></select>
      <button type="button" data-doe="bold" aria-label="Vet">${icoon("vet")}</button><button type="button" data-doe="italic" aria-label="Cursief">${icoon("cursief")}</button><button type="button" data-doe="underline" aria-label="Onderstrepen"><u>U</u></button>
      <button type="button" data-lijst="punt" aria-label="Opsomming">${icoon("opsomming")}</button><button type="button" data-lijst="nummer" aria-label="Genummerde lijst"><span>1.</span></button>
      <button type="button" data-invoegen aria-label="Foto of tabel invoegen">${icoon("plus")}</button><button type="button" data-tabel aria-label="Tabel aanpassen" hidden>${icoon("tabel")}</button>
      <button type="button" data-terug aria-label="Ongedaan maken" disabled>${icoon("terugdraai")}</button></div><input type="file" accept="image/*" hidden><div class="vel-om"><div class="vel" lang=""></div></div>`;
    const vel = $(".vel", m.box), balk = $(".bewerk-balk", m.box), keuze = $("[data-kop]", balk); w.teken(vel);
    const stappen = maakStappen(vel), doe = (c, v) => document.execCommand(c, false, v), inTabel = () => { const n = getSelection().anchorNode; return n && vel.contains(n) ? (n.nodeType === 1 ? n : n.parentElement).closest("td") : null; };
    const gewijzigd = () => { vuil(); stand(); };
    const alineas = () => { const s = getSelection(); if (!s.rangeCount || !vel.contains(s.anchorNode)) return []; const r = s.getRangeAt(0), p = [...vel.querySelectorAll("p")].filter((x) => r.intersectsNode(x) && x.isContentEditable); return p.length > 1 && r.endOffset === 0 && p.at(-1).contains(r.endContainer) && !p.at(-1).textContent.startsWith(r.endContainer.textContent + "\0") && r.endContainer === p.at(-1) ? p.slice(0, -1) : p; };
    const stand = () => {
      if (!m.bezig) return; $("[data-terug]", balk).disabled = !stappen.kan; $("[data-tabel]", balk).hidden = !inTabel(); const p = alineas()[0]; if (!p) return;
      keuze.value = p.dataset.kop ?? ""; for (const b of balk.querySelectorAll("[data-lijst]")) b.setAttribute("aria-pressed", String(p.dataset.lijst === b.dataset.lijst));
      for (const c of ["bold", "italic", "underline"]) $(`[data-doe=${c}]`, balk).setAttribute("aria-pressed", String(document.queryCommandState(c)));
    };
    m.begin = () => {
      vel.contentEditable = "true"; vel.spellcheck = true; vel.setAttribute("role", "textbox"); vel.setAttribute("aria-multiline", "true"); vel.setAttribute("aria-label", "Document"); for (const c of vel.querySelectorAll("[data-vak]")) c.contentEditable = "true";
      doe("defaultParagraphSeparator", "p"); doe("styleWithCSS", false); const eerste = vel.querySelector("p"); if (eerste) { const r = document.createRange(); r.setStart(eerste, 0); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); } vel.focus({ preventScroll: true }); stand();
    };
    document.addEventListener("selectionchange", stand); m.weg = () => { document.removeEventListener("selectionchange", stand); w.sluit(); };
    vel.addEventListener("input", (e) => {
      if (!vel.querySelector("p,table,div")) { const p = document.createElement("p"); p.append(...(vel.childNodes.length ? vel.childNodes : [document.createElement("br")])); vel.replaceChildren(p); getSelection().selectAllChildren(p); getSelection().collapseToEnd(); }
      // Na een kop begint gewone tekst.
      if (e.inputType === "insertParagraph") { const p = alineas()[0]; if (p?.dataset.kop && !p.textContent) delete p.dataset.kop; }
      vuil(); stand();
    });
    const terug = (weer) => { if (weer ? stappen.vooruit() : stappen.terug()) { vel.focus({ preventScroll: true }); gewijzigd(); } };
    vel.addEventListener("keydown", (e) => { const t = e.key.toLowerCase(); if ((e.ctrlKey || e.metaKey) && !e.altKey && (t === "z" || t === "y")) { e.preventDefault(); terug(t === "y" || e.shiftKey); } });
    vel.addEventListener("beforeinput", (e) => {
      if (/^history/.test(e.inputType)) { e.preventDefault(); return terug(e.inputType === "historyRedo"); }
      if (/^format(?!Bold|Italic|Underline)/.test(e.inputType)) return e.preventDefault();
      stappen.onthoud(/^(insertText|insertCompositionText|insertReplacementText|delete(Content|Word)\w*)$/.test(e.inputType) ? e.inputType.slice(0, 6) : "");
      // Enter of terug op een lege regel van een lijst: de lijst is klaar.
      const p = ["insertParagraph", "deleteContentBackward"].includes(e.inputType) && alineas()[0];
      if (p && p.dataset.lijst && !p.textContent) { e.preventDefault(); delete p.dataset.lijst; delete p.dataset.niveau; vuil(); stand(); }
    });
    vel.addEventListener("drop", (e) => e.preventDefault());
    vel.addEventListener("paste", (e) => { e.preventDefault(); if (!m.bezig) return; const beeld = [...e.clipboardData.files].find((f) => /^image\//.test(f.type)); if (beeld && !e.clipboardData.getData("text/plain")) { zetPlaatje(beeld, plek()); return; } stappen.onthoud(); e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").split("\n").forEach((t, i) => { if (i) doe("insertParagraph"); if (t) doe("insertText", t); }); });
    balk.onpointerdown = (e) => { if (e.target.closest("button")) e.preventDefault(); }; // de cursor blijft in de tekst
    balk.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return; if (b.dataset.terug !== undefined) return terug(false); if (b.dataset.invoegen !== undefined) return invoegen(); if (b.dataset.tabel !== undefined) return tabel(); stappen.onthoud(); if (b.dataset.doe) { doe(b.dataset.doe); return stand(); }
      const p = alineas(), uit = p.every((x) => x.dataset.lijst === b.dataset.lijst); for (const x of p) { if (uit) { delete x.dataset.lijst; delete x.dataset.niveau; } else { x.dataset.lijst = b.dataset.lijst; delete x.dataset.kop; } } if (p.length) vuil(); stand();
    };
    keuze.onchange = () => { stappen.onthoud(); const p = alineas(); for (const x of p) if (keuze.value) { x.dataset.kop = keuze.value; delete x.dataset.lijst; delete x.dataset.niveau; } else delete x.dataset.kop; if (p.length) gewijzigd(); vel.focus({ preventScroll: true }); };

    // Een venster of bestandskeuze haalt de cursor uit de tekst: eerst onthouden waar hij stond.
    const plek = () => { const s = getSelection(); return s.rangeCount && vel.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null; };
    const zetCursor = (el, voor) => { const g = document.createRange(); if (voor) g.selectNodeContents(el); else g.setStartAfter(el); g.collapse(!!voor); vel.focus({ preventScroll: true }); getSelection().removeAllRanges(); getSelection().addRange(g); (el.nodeType === 1 ? el : vel).scrollIntoView({ block: "nearest" }); };
    const legeRegel = () => { const p = document.createElement("p"); p.append(document.createElement("br")); return p; };
    /** De alinea waar iets in kan; staat de cursor nergens, dan een nieuwe onderaan. */
    const alineaBij = (g) => { const n = g?.endContainer, p = n && vel.contains(n) ? (n.nodeType === 1 ? n : n.parentElement).closest("p") : null; if (p?.isContentEditable && vel.contains(p)) return p; const nieuw = legeRegel(); vel.append(nieuw); return nieuw; };
    async function zetPlaatje(bestand, g) {
      bericht("Plaatje klaarzetten…");
      try {
        const cel = g && (g.endContainer.nodeType === 1 ? g.endContainer : g.endContainer.parentElement).closest("td"), el = await vorm.nieuwPlaatje(w, bestand, cel ? Math.min(1, cel.offsetWidth / cel.closest("table").offsetWidth) : 1); if (nu !== m) return;
        stappen.onthoud(); const p = alineaBij(g), vast = g?.endContainer.isConnected && p.contains(g.endContainer) && !(g.endContainer.nodeType === 1 ? g.endContainer : g.endContainer.parentElement).closest("[data-a]"); if (vast) { g.collapse(false); g.insertNode(el); } else p.append(el);
        bericht(""); zetCursor(el); gewijzigd();
      } catch (e) { if (nu === m) bericht(e.message, true); }
    }
    const kiezer = $("input[type=file]", m.box); let bij = null; kiezer.onchange = () => { const [f] = kiezer.files; kiezer.value = ""; if (f) zetPlaatje(f, bij); };
    async function invoegen() {
      bij = plek(); const v = await invoegVraag({ icoon }); if (nu !== m || !v) return; if (v === "foto") return kiezer.click();
      stappen.onthoud(); const t = vorm.nieuweTabel(w, ...v); let p = alineaBij(bij); while (p.parentElement !== vel) p = p.parentElement;
      // Op een lege regel komt de tabel ervoor, anders erachter. Er blijft altijd een regel onder om verder te typen.
      if (p.matches("p") && !p.textContent && !p.querySelector("[data-a]")) p.before(t); else { p.after(t); if (!t.nextElementSibling?.matches("p")) t.after(legeRegel()); }
      if (t.previousElementSibling?.matches("table")) t.before(legeRegel()); zetCursor(t.querySelector("td p"), true); gewijzigd();
    }
    async function tabel() {
      const td = inTabel(), g = plek(); if (!td) return; const v = await tabelVraag({ icoon }); if (nu !== m || !v || !td.isConnected) return;
      const na = td.closest("table").nextElementSibling; stappen.onthoud(); bericht("");
      try { const naar = vorm.vormTabel(w, td, v); if (!naar && !vel.querySelector("p")) vel.append(legeRegel()); const p = naar?.querySelector("p") ?? (na?.isConnected && na.matches("p") ? na : vel.querySelector("p")); if (p) zetCursor(p, true); gewijzigd(); }
      catch (e) { stappen.vergeet(); bericht(e.message, true); if (g) { getSelection().removeAllRanges(); getSelection().addRange(g); } }
    }
    vel.addEventListener("click", async (e) => {
      const el = m.bezig && e.target.closest("img")?.closest("[data-a]"); if (!el || !vorm.isPlaatje(w, el)) return;
      const v = await beeldVraag({ icoon }); if (nu !== m || !v || !el.isConnected) return; stappen.onthoud();
      if (v === "weg") { const p = el.closest("p"); el.remove(); if (p && !p.childNodes.length) p.append(document.createElement("br")); if (p) zetCursor(p, true); } else zetCursor(vorm.maatPlaatje(w, el, Number(v))); gewijzigd();
    });
  }

  // ───────── Excel ─────────
  async function blad(m, inhoud) {
    const { Boek, toon } = await import("/shared/blad.js"), { kolomNaam } = await import("/shared/formules.js"), { verplaats, terug: terugBoek } = await import("/shared/bladschuif.js"), boek = await Boek.lees(inhoud, { taal: "nl-NL" }); m.blob = () => boek.blob();
    const open = boek.bladen.filter((b) => !b.verborgen); let b = open[0] ?? boek.bladen[0], rijen, kols, r = 0, k = 0; const terug = [];
    m.box.innerHTML = `<div class="bewerk-balk cel-balk"><b class="cel-naam"></b><input class="cel-in" autocomplete="off" autocapitalize="off" spellcheck="false" readonly aria-label="Inhoud van de cel"><button type="button" data-vorm aria-label="Rijen en kolommen">${icoon("tabel")}</button><button type="button" data-terug aria-label="Ongedaan maken" disabled>${icoon("terugdraai")}</button></div><div class="blad-om" tabindex="0"><table class="blad"></table></div><div class="blad-tabs" role="tablist"></div>`;
    const inv = $(".cel-in", m.box), tab = $(".blad", m.box), om = $(".blad-om", m.box), tabs = $(".blad-tabs", m.box), naam = $(".cel-naam", m.box);
    const td = (y, x) => tab.querySelector(`[data-p="${y}:${x}"]`), dicht = () => b.samen.find((s) => r >= s.r0 && r <= s.r1 && k >= s.k0 && k <= s.k1);
    const vulCel = (el, y, x) => { const c = b.cel(y, x), o = b.stijl(y, x), t = b.toon(y, x); el.textContent = t; el.className = [typeof c?.v === "number" ? "num" : "", o.vet ? "vet" : "", o.schuin ? "schuin" : "", o.afbreken ? "breek" : "", o.kant === "center" ? "midden" : o.kant === "right" ? "num" : o.kant === "left" ? "links" : ""].filter(Boolean).join(" "); };
    function teken() {
      const weg = new Set(), kop = new Map(); for (const s of b.samen) if (s.r0 < rijen && s.k0 < kols && (s.r1 - s.r0 + 1) * (s.k1 - s.k0 + 1) < 1e5) { kop.set(`${s.r0}:${s.k0}`, s); for (let y = s.r0; y <= Math.min(s.r1, rijen); y++) for (let x = s.k0; x <= Math.min(s.k1, kols); x++) if (y !== s.r0 || x !== s.k0) weg.add(`${y}:${x}`); }
      const breed = Array.from({ length: kols }, (_, x) => { const c = b.breedtes.find((q) => x >= q.van && x <= q.tot); if (c?.weg) return 0;
        // Een half getal leest verkeerd: een kolom is altijd breed genoeg voor zijn getallen en datums.
        let w = Math.min(320, Math.max(36, Math.round((c?.b || 10) * 7.5))); for (let y = 0; y < Math.min(rijen, 100); y++) if (typeof b.cel(y, x)?.v === "number") w = Math.max(w, Math.min(200, b.toon(y, x).length * 7.8 + 16)); return Math.round(w); });
      const colgroup = document.createElement("colgroup"), c0 = document.createElement("col"); c0.style.width = "44px"; colgroup.append(c0, ...breed.map((w) => { const c = document.createElement("col"); c.style.width = `${w}px`; return c; }));
      const lijf = document.createElement("tbody"), eerste = document.createElement("tr"); eerste.append(document.createElement("th"), ...breed.map((w, x) => { const th = document.createElement("th"); th.textContent = w ? kolomNaam(x) : ""; return th; })); lijf.append(eerste);
      for (let y = 0; y < rijen; y++) {
        const tr = document.createElement("tr"), th = document.createElement("th"); th.textContent = y + 1; tr.append(th); if (b.rijen.get(y)?.getAttribute("hidden") === "1") tr.hidden = true;
        for (let x = 0; x < kols; x++) { const p = `${y}:${x}`; if (weg.has(p)) continue; const el = document.createElement("td"); el.dataset.p = p; const s = kop.get(p); if (s) { el.rowSpan = Math.min(s.r1, rijen - 1) - s.r0 + 1; el.colSpan = Math.min(s.k1, kols - 1) - s.k0 + 1; } if (b.cel(y, x)) vulCel(el, y, x); tr.append(el); }
        lijf.append(tr);
      }
      tab.style.width = `${44 + breed.reduce((a, w) => a + w, 0)}px`; tab.replaceChildren(colgroup, lijf);
      tabs.innerHTML = open.map((x, i) => `<button type="button" role="tab" data-geen-icoon data-blad="${i}" aria-selected="${x === b}">${esc(x.naam)}</button>`).join("") + (b.laatste + 1 > rijen || m.bezig ? `<button type="button" data-rijen>Meer rijen</button>` : "");
      kies(r, k, false); $("[data-vorm]", m.box).hidden = !m.bezig || b.vast || boek.alleenLezen;
    }
    const maat = () => { rijen = Math.min(Math.max(b.laatste + 4, 24), 400); kols = Math.min(Math.max(b.kols + 2, 9), 200); };
    function kies(y, x, kijk = true) {
      r = Math.max(0, Math.min(rijen - 1, y)); k = Math.max(0, Math.min(kols - 1, x)); const s = dicht(); if (s) { r = s.r0; k = s.k0; }
      tab.querySelector(".kies")?.classList.remove("kies"); const el = td(r, k); el?.classList.add("kies"); if (kijk) el?.scrollIntoView({ block: "nearest", inline: "nearest" });
      naam.textContent = `${kolomNaam(k)}${r + 1}`; inv.value = b.invoer(r, k); inv.dataset.was = inv.value; inv.readOnly = !m.bezig || b.vast || boek.alleenLezen || !!b.cel(r, k)?.vast;
    }
    const ververs = () => { for (const el of tab.querySelectorAll("td[data-p]")) { const [y, x] = el.dataset.p.split(":").map(Number); const c = b.cel(y, x); if (c || el.textContent) { const g = el.classList.contains("kies"); vulCel(el, y, x); if (g) el.classList.add("kies"); } } };
    /** Zet één of meer cellen; bij een fout blijft alles zoals het was. */
    function zet(lijst) {
      const oud = lijst.map(([y, x]) => [y, x, b.stand(y, x)]), gedaan = [];
      try { for (const [i, [y, x, t]] of lijst.entries()) { b.zet(y, x, t); gedaan.push(oud[i]); } } catch (e) { for (const g of gedaan.reverse()) b.herstel(...g); boek.herreken(); bericht(e.message, true); return false; }
      boek.herreken(); terug.push([b, oud]); if (terug.length > 100) terug.shift(); $("[data-terug]", m.box).disabled = false; bericht(boek.onbekend ? "Een paar formules rekent alleen Excel of LibreOffice uit. Die houden tot dan hun oude uitkomst." : ""); vuil(); ververs(); return true;
    }
    const vast = () => inv.value === inv.dataset.was || (zet([[r, k, inv.value]]) && (inv.dataset.was = inv.value, true));
    m.begin = () => { if (boek.alleenLezen) bericht("Dit rekenblad telt datums op een oude manier. Je kunt het hier alleen bekijken."); teken(); if (matchMedia("(hover: hover)").matches) inv.focus(); };
    tab.onclick = (e) => { const p = e.target.closest("td")?.dataset.p; if (!p) return; if (!vast()) return; const [y, x] = p.split(":").map(Number), zelfde = y === r && x === k; kies(y, x, false); if (m.bezig && (zelfde || matchMedia("(hover: hover)").matches)) { inv.focus({ preventScroll: true }); inv.select(); } };
    inv.onkeydown = (e) => {
      const rust = inv.value === inv.dataset.was, alles = rust && inv.selectionStart === 0 && inv.selectionEnd === inv.value.length, stap = { Enter: [e.shiftKey ? -1 : 1, 0], Tab: [0, e.shiftKey ? -1 : 1], ArrowDown: [1, 0], ArrowUp: [-1, 0], ...(alles ? { ArrowLeft: [0, -1], ArrowRight: [0, 1] } : {}) }[e.key];
      if (e.key === "Escape" && !rust) { e.preventDefault(); e.stopPropagation(); inv.value = inv.dataset.was; return inv.select(); }
      if (!stap) return; e.preventDefault(); if (vast()) { kies(r + stap[0], k + stap[1]); inv.select(); }
    };
    inv.onblur = () => { if (nu === m) vast(); };
    inv.onpaste = (e) => { const t = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n$/, ""); if (inv.readOnly || !/[\t\n]/.test(t)) return; e.preventDefault(); const cellen = t.split("\n").flatMap((rij, y) => rij.split("\t").map((v, x) => [r + y, k + x, v])); if (cellen.length > 5000) return bericht("Plak hooguit 5000 cellen tegelijk.", true); if (zet(cellen)) { maat(); teken(); } };
    /** Rijen of kolommen weg of erbij. Terugdraaien zet het hele boek terug, dus daar bewaren we er weinig van. */
    async function vorm(as, op, n) {
      m.schuift = true; inv.readOnly = true;
      try { const was = await verplaats(boek, b, as, op, n); terug.push({ was, b, r, k }); } catch (e) { bericht(e.message, true); kies(r, k); return; } finally { m.schuift = false; }
      const eerder = terug.map((t, i) => (t.was ? i : -1)).filter((i) => i >= 0), hooguit = boek.aantal > 50_000 ? 1 : 10; if (eerder.length > hooguit) terug.splice(0, eerder.at(-hooguit - 1) + 1);
      bericht(""); vuil(); $("[data-terug]", m.box).disabled = false; maat(); if (n > 0) { if (as === "r") r = op; else k = op; } teken(); td(r, k)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    $("[data-vorm]", m.box).onclick = async () => {
      if (!vast() || m.schuift) return; const s = dicht(), rijTot = s?.r1 ?? r, kolTot = s?.k1 ?? k;
      const keus = await bladVraag({ icoon, kolomNaam, r, k }); if (nu !== m || !keus) return; const [wat, n] = keus;
      await vorm(...{ "rij-weg": ["r", r, -n], "kolom-weg": ["k", k, -n], boven: ["r", r, n], onder: ["r", rijTot + 1, n], links: ["k", k, n], rechts: ["k", kolTot + 1, n] }[wat]);
    };
    $("[data-terug]", m.box).onclick = () => { if (m.schuift) return; const t = terug.pop(); if (!t) return; if (t.was) { terugBoek(boek, t.was); b = t.b; r = t.r; k = t.k; maat(); teken(); vuil(); bericht(""); $("[data-terug]", m.box).disabled = !terug.length; return; } if (t[0] !== b) { b = t[0]; maat(); teken(); } for (const o of t[1].reverse()) b.herstel(...o); boek.herreken(); vuil(); ververs(); kies(t[1][0][0], t[1][0][1]); $("[data-terug]", m.box).disabled = !terug.length; };
    tabs.onclick = (e) => { const d = e.target.dataset; if (!vast()) return; if (d.rijen !== undefined) { rijen += 200; teken(); return; } if (d.blad) { b = open[d.blad]; r = k = 0; maat(); teken(); om.scrollTo(0, 0); } };
    // Wat nog in het invoerveld staat, hoort er ook bij.
    m.blob = async () => { if (m.schuift) throw new Error("Even geduld, het blad wordt nog aangepast."); if (!vast()) throw new Error("Deze formule klopt niet, of kennen we hier niet."); return boek.blob(); };
    inv.oninput = vuil; maat(); teken();
  }

  // ───────── Nieuw ─────────
  function kies(dialog) {
    const f = $("form", dialog), rij = document.createElement("div"); rij.className = "files-soort"; rij.setAttribute("role", "group"); rij.setAttribute("aria-label", "Wat wil je maken?");
    rij.innerHTML = [["", "Map"], ["document", "Document"], ["rekenblad", "Rekenblad"], ["tekst", "Tekst"]].map(([v, t], i) => `<button type="button" class="ghost" data-soort="${v}" aria-pressed="${!i}">${t}</button>`).join("");
    rij.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; for (const x of rij.children) x.setAttribute("aria-pressed", String(x === b)); toon(b.dataset.soort); f.elements.v.focus(); }; $("label", f).before(rij);
    // Waarmee begin je: leeg, een van onze sjablonen, of een bestand uit je eigen map Sjablonen.
    const keuze = document.createElement("label"); keuze.hidden = true; keuze.innerHTML = `Beginnen met<select name="sjabloon"></select>`; rij.after(keuze); const lijst = $("select", keuze); let eigen = [], vast = () => [], soortNu = "", vorige = "";
    function toon(soort) {
      soortNu = soort; const mijn = eigen.filter((x) => x.naam.toLowerCase().endsWith(SOORT[soort] ?? "/")), ons = vast(soort); keuze.hidden = !soort || (!mijn.length && !ons.length);
      lijst.innerHTML = `<option value="">Leeg</option>${ons.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join("")}${mijn.length ? `<optgroup label="Eigen sjablonen">${mijn.map((x) => `<option value="${x.id}">${esc(kaal(x.naam))}</option>`).join("")}</optgroup>` : ""}`;
    }
    // De naam vullen we alvast in, zolang je zelf nog niets typte.
    lijst.onchange = () => { const v = f.elements.v, n = lijst.value ? lijst.selectedOptions[0].textContent : ""; if (!v.value.trim() || v.value === vorige) v.value = vorige = n; };
    import("/shared/documentsjablonen.js").then((s) => { vast = s.vasteSjablonen; if (!lijst.value) toon(soortNu); }).catch(() => {});
    sjabloonMap().then(async (id) => { if (id) { eigen = (await api(`/api/bestanden?map=${id}&aantal=200`)).items.filter((x) => !x.isMap); if (!lijst.value) toon(soortNu); } }).catch(() => {});
  }
  const kaal = (naam) => naam.replace(/\.[^.]+$/, "");
  /** De map met eigen sjablonen. In het Engels gemaakt heet hij anders. */
  const sjabloonMap = async () => (await api("/api/bestanden?mappen=1&aantal=200&omgeving=0")).items.find((x) => x.isMap && /^(sjablonen|templates)$/i.test(x.naam))?.id;
  const kanSjabloon = (f) => !f.isMap && Object.values(SOORT).some((e) => f.naam.toLowerCase().endsWith(e));
  /** Een kopie van dit bestand als sjabloon bewaren. */
  async function alsSjabloon(f, adres) {
    const map = await sjabloonMap() ?? (await api("/api/bestanden/map", { method: "POST", body: { naam: "Sjablonen", map: null, hergebruik: true } })).id; if (f.map === map) throw new Error("Dit is al een sjabloon.");
    const r = await fetch(adres), fd = new FormData(); if (!r.ok) throw new Error("Dit bestand kon niet worden opgehaald."); fd.append("file", await r.blob(), f.naam);
    const [uit] = await api(`/api/bestanden/upload?map=${map}`, { method: "POST", body: fd }); if (uit?.fout) throw new Error(uit.fout);
  }
  async function maak(dialog, naam, map) {
    const soort = $('.files-soort [aria-pressed="true"]', dialog)?.dataset.soort;
    if (!soort) { await api("/api/bestanden/map", { method: "POST", body: { naam, map } }); return null; }
    const eind = SOORT[soort], vol = naam.trim().toLowerCase().endsWith(eind) ? naam.trim() : naam.trim() + eind;
    const sjabloon = $("[name=sjabloon]", dialog).value; let klaarVan = null;
    if (/^\d+$/.test(sjabloon)) { const r = await fetch(`/api/bestanden/${sjabloon}/inhoud/x`); if (!r.ok) throw new Error("Dit sjabloon kon niet worden opgehaald."); klaarVan = await r.blob(); }
    else if (sjabloon) klaarVan = await (await import("/shared/documentsjablonen.js")).uitSjabloon(soort, sjabloon, { naam: me()?.name, mail: me()?.address });
    const inhoud = klaarVan ?? (soort === "document" ? await (await import("/shared/word.js")).leegWord() : soort === "rekenblad" ? await (await import("/shared/blad.js")).leegBlad() : new Blob([""], { type: "text/plain" }));
    const fd = new FormData(); fd.append("file", inhoud, vol); const [r] = await api(`/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", body: fd }); if (r?.fout) throw new Error(r.fout);
    return api(`/api/bestanden/${r.id}`);
  }
  return { kan, toon, stop, houTegen, kies, maak, kanSjabloon, alsSjabloon };
}
