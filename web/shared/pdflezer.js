import { icoon } from "./iconen.js";
import { vergroten } from "./vergroten.js";
import { voorlezer } from "./voorlezen.js";

/**
 * Een pdf lezen op een toestel dat dat zelf niet kan (de app en de meeste telefoons), met PDF.js: doorscrollen, vergroten, zoeken, tekst
 * kopiëren, voorlezen, donker lezen, afdrukken en een pdf met een wachtwoord. Over elke bladzijde ligt de echte tekst, onzichtbaar:
 * daardoor werken selecteren en links zoals op een webpagina. Alleen de bladzijden rond wat je ziet zijn getekend, dus een boek past ook.
 */
const DONKER = "pdf-donker", MAX_AFDRUK = 60, MAX_RAAK = 1000, MAX_PUNTEN = 12e6;
const kanKleuren = typeof Highlight === "function" && !!CSS.highlights;
const plat = (s) => s.replace(/[A-Z\u00c0-\u024f]/g, (c) => { const l = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return l.length === 1 ? l : c; }).replace(/\s/g, " ");

/**
 * `bron` is { url } of { data }. `afdrukken(titel, html)` drukt af. Geeft { doc, dicht }; tot het document open is staat er "Laden…", of een vraag
 * om het wachtwoord. Lukt het niet, dan is er een fout. `weg()` zegt of je intussen iets anders bekijkt.
 */
export async function pdfLezer({ venster, box, bron, titel, afdrukken, weg }) {
  box.textContent = "Laden…"; await import("/pdf/aanvulling.js"); const lib = await import("/pdf/pdf.min.mjs"); lib.GlobalWorkerOptions.workerSrc = "/pdf/worker.js";
  const taak = lib.getDocument({ ...(bron.data ? { data: bron.data.slice() } : bron), useWasm: false, wasmUrl: "/pdf/" });
  taak.onPassword = (geef, reden) => {
    if (weg()) return taak.destroy();
    box.innerHTML = `<form class="pdf-slot">${icoon("slot")}<p>Deze pdf heeft een wachtwoord.</p><input type="password" aria-label="Wachtwoord van deze pdf" autocomplete="off" required><p class="error" role="alert">${reden === lib.PasswordResponses.INCORRECT_PASSWORD ? "Dit wachtwoord klopt niet." : ""}</p><button class="primary">Openen</button></form>`;
    box.querySelector("input").focus(); box.querySelector("form").onsubmit = (e) => { e.preventDefault(); const w = box.querySelector("input").value; box.textContent = "Laden…"; geef(w); };
  };
  const doc = await taak.promise; if (weg()) { taak.destroy(); return null; }

  // ───────── De bladzijden ─────────

  box.className = "viewer-media pdf"; box.innerHTML = `<div class="pdf-om" tabindex="0"><div class="pdf-kolom"></div></div>`; const om = box.firstChild, kolom = om.firstChild;
  const eerste = (await doc.getPage(1)).getViewport({ scale: 1 }), dpr = Math.min(devicePixelRatio || 1, 3), vellen = [], tekst = new Map(); let open = true, nu = 1, breed = 0;
  for (let n = 1; n <= doc.numPages; n++) { const el = document.createElement("div"); el.className = "pdf-blad"; el.dataset.n = n; el.style.aspectRatio = `${eerste.width} / ${eerste.height}`; vellen.push({ el, n, w: eerste.width }); kolom.append(el); }
  function maat(k = verg.k) { breed = Math.max(120, Math.min(om.clientWidth - 16, 900)) * k; kolom.style.width = `${breed}px`; for (const v of vellen) v.el.style.setProperty("--total-scale-factor", breed / v.w); }

  /** De tekst van een bladzijde als één string, met waar elk stukje begint. De volgorde is die van de TextLayer. */
  const haalTekst = (n) => tekst.get(n) ?? tekst.set(n, (async () => { const p = await doc.getPage(n), inhoud = await p.getTextContent(), van = []; let t = ""; for (const i of inhoud.items) if (i.str !== undefined) { van.push(t.length); t += i.str + (i.hasEOL ? "\n" : ""); } return { inhoud, van, t, p: plat(t) }; })()).get(n);
  async function teken(v) {
    if (v.voor === breed || !open) return; const voor = v.voor = breed; v.werk?.cancel();
    try {
      const p = await doc.getPage(v.n), vp1 = p.getViewport({ scale: 1 }); if (v.voor !== voor) return; v.w = vp1.width; v.el.style.aspectRatio = `${vp1.width} / ${vp1.height}`; v.el.style.setProperty("--total-scale-factor", breed / v.w);
      const vp = p.getViewport({ scale: Math.min(breed / vp1.width * dpr, Math.sqrt(MAX_PUNTEN / (vp1.width * vp1.height))) }), c = document.createElement("canvas"); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      v.werk = p.render({ canvas: c, viewport: vp }); await v.werk.promise; if (v.voor !== voor || !open) return;
      const oud = v.el.querySelector("canvas"); if (oud) return oud.replaceWith(c); v.el.prepend(c);
      const { inhoud } = await haalTekst(v.n); if (!v.voor || !open || v.laag) return; const vak = document.createElement("div"); vak.className = "pdf-tekst"; const laag = new lib.TextLayer({ textContentSource: inhoud, container: vak, viewport: p.getViewport({ scale: 1 }) }); v.laag = laag; await laag.render(); v.el.append(vak); await links(v, p, vp1); kleur();
    } catch (e) { if (e?.name !== "RenderingCancelledException" && open && !v.el.firstChild) v.el.textContent = "Deze bladzijde kan hier niet worden getoond."; }
  }
  function wis(v) { v.werk?.cancel(); v.laag?.cancel(); v.voor = v.laag = v.werk = null; v.el.replaceChildren(); }
  async function links(v, p, vp) {
    for (const a of await p.getAnnotations()) {
      if (a.subtype !== "Link" || !(a.url || a.dest)) continue; const [x0, y0, x1, y1] = [...vp.convertToViewportPoint(a.rect[0], a.rect[1]), ...vp.convertToViewportPoint(a.rect[2], a.rect[3])], l = document.createElement("a"); l.className = "pdf-link";
      Object.assign(l.style, { left: `${Math.min(x0, x1) / vp.width * 100}%`, top: `${Math.min(y0, y1) / vp.height * 100}%`, width: `${Math.abs(x1 - x0) / vp.width * 100}%`, height: `${Math.abs(y1 - y0) / vp.height * 100}%` });
      if (a.url) { l.href = a.url; l.target = "_blank"; l.rel = "noopener noreferrer"; l.title = a.url; l.setAttribute("aria-label", a.url); } else { l.href = "#"; l.setAttribute("aria-label", "Naar een andere bladzijde"); l.onclick = async (e) => { e.preventDefault(); try { const d = typeof a.dest === "string" ? await doc.getDestination(a.dest) : a.dest; naar(await doc.getPageIndex(d[0]) + 1); } catch { /* wijst nergens naar */ } }; }
      v.el.append(l);
    }
  }
  const zicht = new IntersectionObserver((l) => { for (const { target, isIntersecting } of l) { const v = vellen[target.dataset.n - 1]; v.dichtbij = isIntersecting; if (isIntersecting) teken(v); else wis(v); } }, { root: om, rootMargin: "80% 0px" });
  let wacht; const opnieuw = () => { clearTimeout(wacht); wacht = setTimeout(() => { for (const v of vellen) if (v.dichtbij) teken(v); }, 180); };
  const verg = vergroten(om, { inhoud: () => kolom, max: 5, zet(k) { maat(k); opnieuw(); } });
  om.addEventListener("dblclick", (e) => { if (!e.target.closest("a")) verg.naar(verg.k > 1 ? 1 : 2.2, e.clientX, e.clientY); });
  maat(); for (const v of vellen) zicht.observe(v.el);
  const past = new ResizeObserver(() => { maat(); opnieuw(); }); past.observe(om);
  const waar = () => { const midden = om.scrollTop + om.clientHeight / 3; let a = 0, b = vellen.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (vellen[m].el.offsetTop <= midden) a = m; else b = m - 1; } if (a + 1 !== nu) { nu = a + 1; stand(); } };
  om.addEventListener("scroll", () => requestAnimationFrame(waar), { passive: true });
  /** Naar een bladzijde; `r` geeft het stukje tekst waar het om gaat. */
  async function naar(n, r) {
    const v = vellen[n - 1]; if (!v) return; if (!r) { om.scrollTop = v.el.offsetTop - 6; nu = n; return stand(); }
    if (!v.laag) { om.scrollTop = v.el.offsetTop - 6; v.dichtbij = true; await teken(v); } const s = r(); if (!s) return;
    const a = s.getBoundingClientRect(), b = om.getBoundingClientRect(); if (a.top < b.top + 10 || a.bottom > b.bottom - 30) om.scrollTop += a.top - b.top - b.height / 3; if (a.left < b.left || a.right > b.right) om.scrollLeft += a.left - b.left - 20;
  }

  // ───────── De knoppen ─────────

  const balk = document.createElement("div"), stem = voorlezer(), knop = (d, i, n, x = "") => `<button type="button" data-lees="${d}" aria-label="${n}" title="${n}" ${x}>${icoon(i)}</button>`; balk.className = "lees-balk pdf-balk"; balk.setAttribute("role", "toolbar"); balk.setAttribute("aria-label", "Lezen");
  balk.innerHTML = `<form class="lees-zoek" data-rij="zoek" hidden><input type="search" aria-label="Zoeken in dit document" placeholder="Zoeken in dit document" autocomplete="off"><span role="status"></span>${knop("vorige", "links", "Vorige")}${knop("volgende", "rechts", "Volgende")}</form>
    <form class="lees-zoek" data-rij="ga" hidden><input type="number" inputmode="numeric" min="1" max="${doc.numPages}" aria-label="Naar bladzijde" placeholder="Naar bladzijde"><button data-geen-icoon>Ga</button></form>
    <div class="lees-knoppen"><button type="button" data-lees="ga" class="pdf-stand" data-geen-icoon aria-label="Naar een bladzijde"></button><span class="grow"></span>${knop("zoek", "zoek", "Zoeken", 'aria-pressed="false"')}${stem.kan ? knop("voor", "voorlezen", "Voorlezen", 'aria-pressed="false"') : ""}${knop("kopieer", "kopieer", "Tekst van deze bladzijde kopiëren")}${knop("donker", "maan", "Donker lezen", 'aria-pressed="false"')}${knop("druk", "print", "Afdrukken")}</div>`;
  venster.append(balk); box.append(verg.balk); const $ = (s) => balk.querySelector(s), veld = $("input[type=search]"), melding = $("[role=status]"); let raak = [], bij = -1, beurt = 0, leest = null;
  function stand() { $(".pdf-stand").textContent = `${nu} van ${doc.numPages}`; }
  function zeg(t) { let p = $(".lees-bericht"); if (!p) { p = document.createElement("p"); p.className = "lees-bericht"; p.setAttribute("role", "status"); balk.prepend(p); } p.textContent = t; }

  /** Van een plek in de tekst naar een stukje van de bladzijde; null als die bladzijde nu niet getekend is. */
  function stuk({ n, van, tot }, t) {
    const divs = vellen[n - 1].laag?.textDivs; if (!divs || divs.length !== t.van.length) return null; const zoek = (plek) => { let a = 0, b = t.van.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (t.van[m] <= plek) a = m; else b = m - 1; } return a; };
    const zet = (doe, plek, i) => { const kind = divs[i]?.firstChild; if (kind) r[doe](kind, Math.min(kind.length, plek - t.van[i])); return !!kind; }, r = new Range(), a = zoek(van), b = zoek(tot - 1); return zet("setStart", van, a) && zet("setEnd", tot, b) ? r : null;
  }
  const klaar = new Map(); // de tekst die al binnen is, om zonder wachten te kleuren
  function kleur() {
    if (!kanKleuren || !open) return; const doe = (naam, lijst) => { const l = lijst.map((x) => klaar.has(x.n) && stuk(x, klaar.get(x.n))).filter(Boolean); if (l.length) CSS.highlights.set(naam, new Highlight(...l)); else CSS.highlights.delete(naam); };
    doe("lees-raak", raak.filter((x) => vellen[x.n - 1].laag)); doe("lees-nu", raak[bij] ? [raak[bij]] : []); doe("lees-zin", leest?.zin ? [leest.zin] : []);
  }
  const lees = async (n) => { const t = await haalTekst(n); klaar.set(n, t); return t; };
  async function zoek() {
    const mijn = ++beurt, q = plat(veld.value.trim()); raak = []; bij = -1; kleur(); melding.textContent = q ? "Zoeken…" : ""; if (!q) return; let letters = 0; const vanaf = nu;
    for (let n = 1; n <= doc.numPages && raak.length < MAX_RAAK; n++) { const { p, t } = await lees(n); if (mijn !== beurt || !open) return; letters += t.trim().length; for (let i = 0; (i = p.indexOf(q, i)) >= 0; i += q.length) raak.push({ n, van: i, tot: i + q.length }); }
    if (raak.length) { bij = Math.max(0, raak.findIndex((x) => x.n >= vanaf)) - 1; return ga(1); }
    melding.textContent = "Niet gevonden"; if (!letters) zeg("Dit is een scan: er staan alleen plaatjes in. Bij Pdf bewerken, onder Meer, kun je de tekst laten herkennen.");
  }
  async function ga(d) { if (!raak.length) return; bij = (bij + d + raak.length) % raak.length; const x = raak[bij]; melding.textContent = `${bij + 1} van ${raak.length}`; kleur(); await naar(x.n, () => stuk(x, klaar.get(x.n))); kleur(); }
  function rij(naam) { for (const r of balk.querySelectorAll("[data-rij]")) r.hidden = r.dataset.rij !== naam || !r.hidden; const zoekt = !$("[data-rij=zoek]").hidden; $("[data-lees=zoek]").setAttribute("aria-pressed", String(zoekt)); if (!zoekt) { beurt++; raak = []; bij = -1; veld.value = ""; melding.textContent = ""; kleur(); } balk.querySelector("[data-rij]:not([hidden]) input")?.focus(); }

  // ───────── Voorlezen, kopiëren, afdrukken ─────────

  function stil() { leest = null; const k = $("[data-lees=voor]"); if (k) { k.setAttribute("aria-pressed", "false"); k.setAttribute("aria-label", "Voorlezen"); } kleur(); }
  async function leesBlad(n) {
    const mijn = leest; let zinnen = [];
    for (; n <= doc.numPages; n++) { const { t } = await lees(n); if (leest !== mijn || !open) return; zinnen = []; for (const { segment, index } of new Intl.Segmenter("nl", { granularity: "sentence" }).segment(t.replace(/\n/g, " "))) if (/[\p{L}\p{N}]/u.test(segment)) for (let a = 0; a < segment.length; a += 3000) zinnen.push({ t: segment.slice(a, a + 3000), n, van: index + a, tot: index + Math.min(segment.trimEnd().length, a + 3000) }); if (zinnen.length) break; }
    if (!zinnen.length) { if (!mijn.iets) zeg("Er is geen tekst om voor te lezen."); return stil(); } mijn.iets = true;
    stem.start({ zinnen, titel, taal: "nl", door: () => leest === mijn && n < doc.numPages, bij(i, bezig) { if (leest !== mijn) return; const z = mijn.zin = zinnen[i]; if (bezig) naar(z.n, () => stuk(z, klaar.get(z.n))).then(kleur); }, klaar: () => { if (leest === mijn && n < doc.numPages) leesBlad(n + 1); else stil(); }, gestopt: () => { if (leest === mijn) stil(); }, fout(t) { stil(); zeg(t); } });
  }
  async function druk() {
    const aantal = Math.min(doc.numPages, MAX_AFDRUK), delen = []; $("[data-lees=druk]").disabled = true;
    try {
      for (let n = 1; n <= aantal; n++) { zeg(`Klaarmaken om af te drukken… ${n} van ${aantal}`); const p = await doc.getPage(n), vp1 = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: 1500 / Math.max(vp1.width, vp1.height) }), c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height; await p.render({ canvas: c, viewport: vp, intent: "print" }).promise; if (!open) return; delen.push(`<img alt="" src="${c.toDataURL("image/jpeg", .85)}">`); }
      if (aantal < doc.numPages) zeg(`Alleen de eerste ${aantal} bladzijden. Download de pdf om alles af te drukken.`); else $(".lees-bericht")?.remove();
      afdrukken(titel, `<style>@page{margin:0}body{margin:0}img{display:block;width:100%;max-height:100vh;object-fit:contain;break-after:page}img:last-child{break-after:auto}</style>${delen.join("")}`);
    } catch { zeg("Afdrukken lukt nu niet."); } finally { $("[data-lees=druk]").disabled = false; }
  }
  const donker = (aan) => { kolom.classList.toggle("donker", aan); $("[data-lees=donker]").setAttribute("aria-pressed", String(aan)); };
  const DOE = {
    vorige: () => ga(-1), volgende: () => ga(1), ga: () => rij("ga"), zoek: () => rij("zoek"), druk,
    donker() { const aan = !kolom.classList.contains("donker"); localStorage.setItem(DONKER, aan ? "1" : ""); donker(aan); },
    voor() { if (leest) { stil(); return stem.stop(); } leest = {}; const k = $("[data-lees=voor]"); k.setAttribute("aria-pressed", "true"); k.setAttribute("aria-label", "Stoppen met voorlezen"); leesBlad(nu); },
    async kopieer() { const { t } = await lees(nu); if (!t.trim()) return zeg("Op deze bladzijde staat geen tekst om te kopiëren."); try { await navigator.clipboard.writeText(t.trim()); zeg(`De tekst van bladzijde ${nu} is gekopieerd.`); } catch { zeg("Kopiëren lukt hier niet. Houd je vinger op de tekst om hem te selecteren."); } },
  };
  balk.onclick = (e) => { const d = e.target.closest("[data-lees]")?.dataset.lees; if (d) { $(".lees-bericht")?.remove(); DOE[d](); } };
  $("[data-rij=ga]").onsubmit = (e) => { e.preventDefault(); const n = Number(e.target.querySelector("input").value); rij(""); if (n >= 1) naar(Math.min(doc.numPages, n)); }; $("[data-rij=zoek]").onsubmit = (e) => { e.preventDefault(); clearTimeout(typt); if (bij < 0) zoek(); else ga(1); };
  let typt; veld.oninput = () => { clearTimeout(typt); $(".lees-bericht")?.remove(); typt = setTimeout(zoek, 300); }; donker(localStorage.getItem(DONKER) === "1"); stand();
  return { doc, dicht() { if (!open) return; open = false; beurt++; clearTimeout(wacht); clearTimeout(typt); if (leest) stem.stop(); past.disconnect(); zicht.disconnect(); if (kanKleuren) for (const k of ["lees-raak", "lees-nu", "lees-zin"]) CSS.highlights.delete(k); balk.remove(); taak.destroy(); } };
}
