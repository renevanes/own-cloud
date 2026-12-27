/**
 * Formulieren invullen met je stamgegevens. Alles gebeurt op dit apparaat; waar het resultaat heen gaat kies je zelf (waarheen.js).
 * Adressen: #formulieren, …/wie (voor wie), …/reis (reistoestemming), …/blad (invullen op de bladzijde) en …/12 (bestand 12 uit Bestanden).
 */
import { leesBron } from "../mappen.js";
import { ik, stam } from "../stam/scherm.js";
import { naamVan, relatieTussen } from "../stam/schema.js";
import { ingevuld, openPdf, veldenUit } from "./blad.js";
import { bewaard, teken } from "./handtekening.js";
import { BLAD, REIS_PDF, reisFout, reisVelden, reisVoorstel, ROLLEN, vulReis } from "./reis.js";
import { herken, passend, voorstellen, waarden } from "./velden.js";
import { kiesInBestanden, naarWaarHetStaat, waarheen } from "../waarheen.js";

const vandaag = () => new Date().toLocaleDateString("sv-SE");
const KINDEREN = ["kind", "zoon", "dochter", "stiefkind", "pleegkind"], OUDERS = ["ouder", "vader", "moeder"];

function maak(k) {
  const { main, $, esc, knop, icoon } = k, naar = (h = "") => k.naar(`formulieren${h ? `/${h}` : ""}`), naam = (i) => naamVan(i, k.item);
  /** Waar je mee bezig bent; blijft staan zolang de kluis open is. */
  let werk = null, vraagStop = null;
  const kop = (titel, rechts = "") => `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(titel)}</h1>${rechts}</div>`;
  const mensen = () => stam(k, "persoon").sort((a, b) => (b.velden.ik === "ja") - (a.velden.ik === "ja") || naam(a).localeCompare(naam(b), "nl"));
  const opties = (l, nu, leeg) => (leeg === undefined ? "" : `<option value="">${leeg}</option>`) + l.map(([w, n]) => `<option value="${esc(w)}" ${w === nu ? "selected" : ""}>${esc(n)}</option>`).join("");
  /** Het document dat nog het langst geldig is; een paspoort of ID-kaart gaat voor een rijbewijs. */
  const documentVan = (id) => stam(k, "identiteit").filter((d) => d.velden.persoon === id).sort((a, b) => (a.velden.documentsoort === "rijbewijs") - (b.velden.documentsoort === "rijbewijs") || (b.velden.geldig ?? "").localeCompare(a.velden.geldig ?? ""))[0] ?? null;
  const pdfs = () => k.items().filter((i) => i.soort === "bestand" && !i.bij && /\.pdf$/i.test(i.naam)).sort((a, b) => b.gewijzigd - a.gewijzigd);

  function begin(fout = "") {
    main.innerHTML = `${kop("Formulier invullen")}<ul class="lijst">
      ${werk?.velden ? `<li><button type="button" class="regel" id="verder"><span class="tegel">${icoon("schrijf")}</span><span><b>Verder met ${esc(werk.naam)}</b><small>Nog niet bewaard</small></span></button></li>` : ""}
      <li><button type="button" class="regel" id="reis"><span class="tegel">${icoon("wereld")}</span><span><b>Reistoestemming</b><small>Een kind dat zonder (een van) de ouders reist</small></span></button></li>
      <li><button type="button" class="regel" id="ander"><span class="tegel">${icoon("upload")}</span><span><b>Pdf van dit apparaat</b><small>Elk formulier met invulvelden</small></span></button></li>
      <li><button type="button" class="regel" id="cloudpdf"><span class="tegel">${icoon("map")}</span><span><b>Pdf uit Bestanden</b></span></button></li>
      ${pdfs().length ? `<li><button type="button" class="regel" id="kluispdf"><span class="tegel">${icoon("slot")}</span><span><b>Pdf uit je kluis</b><small>${pdfs().length} ${pdfs().length === 1 ? "bestand" : "bestanden"}</small></span></button></li>` : ""}
      <li><button type="button" class="regel" id="teken"><span class="tegel">${icoon("cursief")}</span><span><b>Je handtekening</b><small>${bewaard(k) ? "Bewaard in je kluis" : "Nog niet getekend"}</small></span></button></li></ul>
      <p class="fout" id="zeg" role="status">${esc(fout)}</p>${ik(k) ? "" : `<p class="muted">Zet eerst jezelf bij <a href="#stamgegevens">Stamgegevens</a>. Dan wordt bijna alles vanzelf ingevuld.</p>`}`;
    $("#terug").onclick = () => k.naar(""); if ($("#verder")) $("#verder").onclick = () => naar("blad"); $("#reis").onclick = () => naar("reis"); $("#teken").onclick = async () => { await teken(k); if (location.hash === "#formulieren") begin(); };
    $("#ander").onclick = async () => { const [f] = await k.kiesBestand({ soorten: "application/pdf,.pdf" }); if (f) open(f, f.name); };
    $("#cloudpdf").onclick = async () => { const f = await kiesInBestanden(k, { titel: "Welke pdf?", past: (x) => /\.pdf$/i.test(x.naam) }); if (f) uitBestanden(f); };
    if ($("#kluispdf")) $("#kluispdf").onclick = () => {
      k.venster(`<h2>Welke pdf?</h2><div class="keuzes">${pdfs().slice(0, 30).map((p) => `<button type="button" class="keuze" data-id="${p.id}">${icoon("tekst")}<span>${esc(p.naam)}</span></button>`).join("")}</div><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
      k.dialoog.querySelectorAll("[data-id]").forEach((b) => (b.onclick = async () => { const i = k.item(b.dataset.id); k.sluitVenster(); $("#zeg").textContent = "Openen…"; try { open(await k.haal(i), i.naam); } catch (err) { begin(err.message); } }));
    };
  }
  /** Een pdf uit Bestanden. Het ingevulde formulier kan straks naar dezelfde map. */
  async function uitBestanden(f) {
    begin(); $("#zeg").textContent = "Openen…";
    try { if (!f.naam) f = await k.cloud("GET", `/api/kluis/naast/bestand/${f.id}`); await open(await leesBron({ api: k.cloud }, f), f.naam, f.map); } catch (err) { if ($("#zeg")) begin(err.message); }
  }
  async function open(blob, bestand, map) {
    if (blob.size > 40e6) return begin("Deze pdf is te groot om hier in te vullen (meer dan 40 MB)");
    $("#zeg").textContent = "Openen…";
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer()), doc = await openPdf(bytes), velden = await veldenUit(doc); if (!velden.length) { doc.destroy?.(); return begin("Deze pdf heeft geen invulvelden. Met Pdf bewerken bij Bestanden kun je er wel tekst en een handtekening op zetten."); }
      werk = { bytes, doc, velden, plat: false, naam: bestand.replace(/\.pdf$/i, ""), nu: 0, wie: "", map }; naar("wie");
    } catch (err) { begin(err.message); }
  }

  // ───────── Een formulier met velden: voor wie? ─────────

  /** De mensen rond degene voor wie je invult: alleen als er precies één zo iemand is. */
  function rondom(id) {
    const rel = stam(k, "relatie"), een = (soorten) => { const l = mensen().filter((m) => soorten.includes(relatieTussen(rel, id, m.id))); return l.length === 1 ? waarden(l[0], documentVan(l[0].id), vandaag()) : null; };
    const p = k.item(id); return { "": p ? waarden(p, documentVan(id), vandaag()) : { tekendatum: vandaag() }, partner: een(["partner"]), kind: een(KINDEREN), ouder: een(OUDERS) };
  }
  function wie() {
    if (!werk?.velden || werk.plat) return naar(); const m = mensen(), leeg = werk.velden.filter((v) => !v.volgt && !v.vast);
    const tel = (id) => { const l = [...voorstellen(leeg, rondom(id)).values()]; return { gewoon: l.filter((x) => !x.gevoelig).length, gevoelig: l.filter((x) => x.gevoelig).length }; };
    main.innerHTML = `${kop(werk.naam)}<form class="invul" novalidate><label>Voor wie vul je dit in?<select name="wie">${opties(m.map((p) => [p.id, naam(p)]), werk.wie || ik(k)?.id, m.length ? undefined : "Nog niemand in Stamgegevens")}</select></label>
      <p class="bezig" id="telling" role="status"></p><label class="vink" id="gev"><input type="checkbox" name="gevoelig">Ook BSN, documentnummer en rekeningnummer</label><p class="muted">Je ziet daarna elk veld en kunt alles nog wijzigen.</p><p class="fout" role="alert"></p>
      <div class="onder"><button type="button" id="zelf">Zelf invullen</button><button class="primary">Vul in</button></div></form>`;
    const f = $("form"), toonTel = () => { const t = tel(f.elements.wie.value); $("#telling").textContent = `${leeg.length} velden. ${t.gewoon} ${t.gewoon === 1 ? "veld kan" : "velden kunnen"} vanzelf worden ingevuld.`; $("#gev").hidden = !t.gevoelig; }; toonTel(); f.elements.wie.onchange = toonTel;
    $("#terug").onclick = () => naar(); $("#zelf").onclick = () => { werk.wie = f.elements.wie.value; naar("blad"); };
    k.formulier(f, async (e) => { werk.wie = e.wie.value; for (const [id, s] of voorstellen(leeg, rondom(werk.wie))) if (!s.gevoelig || e.gevoelig.checked) werk.velden.find((v) => v.id === id).waarde = s.waarde; werk.nu = Math.max(0, invulbaar().findIndex((v) => !v.waarde)); naar("blad"); });
  }

  // ───────── Reistoestemming ─────────

  function reis() {
    const m = mensen(), mij = ik(k), rel = stam(k, "relatie"), kinderen = m.filter((p) => mij && KINDEREN.includes(relatieTussen(rel, mij.id, p.id))), eerder = stam(k, "formulier").filter((f) => f.velden.formulier === "reistoestemming").sort((a, b) => b.gewijzigd - a.gewijzigd), reizen = stam(k, "reis").sort((a, b) => (b.velden.van ?? "").localeCompare(a.velden.van ?? "")).slice(0, 10);
    if (m.length < 2) { main.innerHTML = `${kop("Reistoestemming")}<div class="kaart"><span class="tegel">${icoon("personen")}</span><p>Zet eerst het kind en de ouders bij Stamgegevens, met hun relatie. Daarna is dit formulier zo ingevuld.</p><a class="btn primary" href="#stamgegevens">Naar Stamgegevens</a></div>`; $("#terug").onclick = () => naar(); return; }
    const v = eerder[0]?.velden ?? {}, eersteKind = v.kind || kinderen[0]?.id || "", start = v.kind ? v : { ...reisVoorstel(eersteKind, mij?.id, m, rel), kind: eersteKind }, lijst = m.map((p) => [p.id, naam(p)]);
    main.innerHTML = `${kop("Reistoestemming")}<div class="chips" role="tablist" aria-label="Blad"><button type="button" role="tab" data-chip="0" aria-selected="true">Wie</button><button type="button" role="tab" data-chip="1" aria-selected="false">Reis</button></div>
      <form class="invul" novalidate><section data-blad="0"><label>Kind<select name="kind">${opties(lijst, start.kind, "Kies een persoon")}</select></label><label class="vink"><input type="checkbox" name="alleen" ${v.alleen === "ja" ? "checked" : ""}>Het kind reist alleen</label>
        ${Object.entries(ROLLEN).slice(1).map(([r, n]) => `<label data-rol="${r}">${n}<select name="${r}">${opties(lijst, start[r], r.endsWith("2") ? "Niemand" : "Kies een persoon")}</select></label>`).join("")}</section>
      <section data-blad="1" hidden>${reizen.length ? `<label>Reis uit je stamgegevens<select name="uit">${opties(reizen.map((r) => [r.id, naam(r)]), "", "Zelf invullen")}</select></label>` : ""}<div class="rij"><label class="grow">Eerste dag<input type="date" name="van"></label><label class="grow">Laatste dag<input type="date" name="tot"></label></div><label>Land<input name="land" maxlength="80" autocomplete="off"></label><label>Plaats<input name="plaats" maxlength="80" autocomplete="off"></label><label>Verblijf of familie<input name="accommodatie" maxlength="100" autocomplete="off"></label>
        <label class="vink"><input type="checkbox" name="document" checked>Paspoort- of ID-nummers invullen</label><label class="vink"><input type="checkbox" name="bsn" ${v.bsnInvullen === "ja" ? "checked" : ""}>BSN invullen (hoeft niet)</label></section>
      <p class="fout" role="alert"></p><div class="onder"><button class="primary" id="ga">Verder</button></div></form>`;
    const f = $("form"), e = f.elements, blad = (b) => { main.querySelectorAll("section").forEach((s) => (s.hidden = s.dataset.blad !== b)); main.querySelectorAll("[data-chip]").forEach((c) => c.setAttribute("aria-selected", c.dataset.chip === b)); $("#ga").textContent = b === "0" ? "Verder" : "Vul in"; };
    const alleen = () => main.querySelectorAll("[data-rol^=begeleider]").forEach((l) => (l.hidden = e.alleen.checked)); alleen(); e.alleen.onchange = alleen; main.querySelectorAll("[data-chip]").forEach((c) => (c.onclick = () => blad(c.dataset.chip)));
    e.kind.onchange = () => { const s = reisVoorstel(e.kind.value, mij?.id, m, rel); e.begeleider1.value = s.begeleider1; e.gever1.value = s.gever1; };
    if (e.uit) e.uit.onchange = () => { const r = k.item(e.uit.value)?.velden ?? {}; for (const x of ["van", "tot", "land", "plaats", "accommodatie"]) e[x].value = r[x] ?? ""; };
    $("#terug").onclick = () => naar();
    k.formulier(f, async () => {
      if ($("[data-blad='1']").hidden) { const fout = reisFout({ ...lees(), van: "1", tot: "1", land: "1" }); if (fout) throw new Error(fout); return blad("1"); }
      const keuze = lees(), fout = reisFout(keuze); if (fout) throw new Error(fout); const bytes = new Uint8Array(await (await fetch(REIS_PDF)).arrayBuffer()), doc = await openPdf(bytes), extra = k.item(e.uit?.value)?.velden ?? {};
      const waarde = vulReis({ ...keuze, postcode: extra.postcode, telefoon: extra.telefoon, reisgegevens: extra.reisgegevens }, { vind: k.item, documentVan, relaties: rel, vandaag: vandaag(), mij: mij?.id, handtekening: bewaard(k)?.beeld });
      const velden = reisVelden().map((x) => ({ ...x, x: x.x / BLAD.b, y: x.y / BLAD.h, b: x.b / BLAD.b, h: x.h / BLAD.h, waarde: waarde.get(x.id) ?? x.waarde })).filter((x) => !(keuze.alleen && /^begeleider/.test(x.id)) && !(/^(gever|begeleider)2/.test(x.id) && !keuze[x.rol]));
      werk = { bytes, doc, velden, plat: true, naam: `Reistoestemming ${k.item(keuze.kind).velden.roepnaam || naam(k.item(keuze.kind))}`, nu: 0, wie: mij?.id ?? "" };
      // Wie er meedoet onthouden voor de volgende keer; alleen verwijzingen, geen gegevens.
      const oud = eerder.find((x) => x.velden.kind === keuze.kind), vast = { ...oud?.velden, formulier: "reistoestemming" }; for (const r of Object.keys(ROLLEN)) vast[r] = keuze[r]; vast.alleen = keuze.alleen ? "ja" : "nee"; vast.bsnInvullen = keuze.bsn ? "ja" : "nee";
      k.schrijf(oud ?? null, { soort: "stam", type: "formulier", naam: werk.naam, velden: vast }).catch(() => {}); naar("blad");
    });
    const lees = () => ({ ...Object.fromEntries(["kind", "begeleider1", "begeleider2", "gever1", "gever2", "van", "tot", "land", "plaats", "accommodatie"].map((x) => [x, e[x].value.trim()])), alleen: e.alleen.checked, document: e.document.checked, bsn: e.bsn.checked });
  }

  // ───────── Op de bladzijde ─────────

  const invulbaar = () => werk.velden.filter((v) => !v.volgt && !v.vast);
  async function invullen() {
    if (!werk?.velden) return naar(); const mijn = werk, lijst = invulbaar(); let blad = -1, taak = null; mijn.nu = Math.min(mijn.nu, lijst.length - 1);
    main.innerHTML = `${kop(mijn.naam, `<button type="button" class="primary" id="klaar">Klaar</button>`)}<div class="vel"><div class="papier"><canvas></canvas></div></div>
      <div class="invoer"><div class="rij"><label class="grow" for="waarde" id="opschrift"></label><small class="muted" id="telling"></small></div><div class="chips" id="tips"></div><div class="rij"><button type="button" class="icoonknop" id="vorige" aria-label="Vorig veld">${icoon("links")}</button><div class="grow" id="houder"></div><button type="button" class="icoonknop" id="volgende" aria-label="Volgend veld">${icoon("rechts")}</button></div></div>`;
    const vel = $(".vel"), papier = $(".papier"), canvas = $("canvas"), hier = () => papier.isConnected && werk === mijn; vraagStop = () => taak?.cancel();
    const inhoud = (v) => { const w = v.volgt ? mijn.velden.find((x) => x.id === v.volgt).waarde : v.waarde; return v.soort === "vink" ? (w ? "✕" : "") : v.soort === "teken" ? (w ? `<img alt="Handtekening" src="${w}">` : "") : v.soort === "keuze" ? esc(v.opties.find((o) => o.waarde === w)?.naam ?? w ?? "") : esc(w ?? ""); };
    const vak = (p, id, binnen, cls = "", label = "") => `<button type="button" class="vakje ${cls}" data-veld="${esc(id)}" aria-label="${esc(label)}" style="left:${p.x * 100}%;top:${p.y * 100}%;width:${p.b * 100}%;height:${p.h * 100}%;font-size:${Math.min(p.h * papier.clientHeight * 0.74, 15 * (papier.clientWidth / 595))}px">${binnen}</button>`;
    function vakken() {
      papier.querySelectorAll(".vakje").forEach((b) => b.remove()); const nu = lijst[mijn.nu];
      papier.insertAdjacentHTML("beforeend", mijn.velden.filter((v) => v.vast ? v.blad === blad && v.waarde : v.soort === "radio" || v.blad === blad).map((v) => v.soort === "radio" ? v.opties.filter((o) => o.blad === blad).map((o) => vak(o, `${v.id}\u0000${o.waarde}`, v.waarde === o.waarde ? "●" : "", `rond ${v === nu ? "nu" : ""}`, `${v.label}: ${o.naam}`)).join("") : vak(v, v.volgt ?? v.id, v.delen ? v.delen.map(([dx, br, a, z]) => `<i style="left:${(dx / (v.b * 595.276)) * 100}%">${esc(String(v.waarde).replace(/\s/g, "").slice(a, z))}</i>`).join("") : inhoud(v), `${v.soort} ${v.lang ? "lang" : ""} ${v === nu ? "nu" : ""} ${v.vast ? "vast" : ""}`, v.label)).join(""));
      papier.querySelectorAll(".vakje:not(.vast)").forEach((b) => (b.onclick = () => { const [id, w] = b.dataset.veld.split("\u0000"), n = lijst.findIndex((v) => v.id === id); if (n < 0) return; const v = lijst[n]; if (w !== undefined) v.waarde = v.waarde === w ? "" : w; else if (v.soort === "vink") wissel(v); mijn.nu = n; ga(); if (v.soort === "teken" && !v.waarde) handtekening(v); else $("#waarde")?.focus({ preventScroll: true }); }));
    }
    const wissel = (v) => { v.waarde = !v.waarde; if (v.groep && v.waarde) for (const x of lijst) if (x !== v && x.groep === v.groep) x.waarde = false; };
    async function teken_(n) {
      const p = await mijn.doc.getPage(n + 1), een = p.getViewport({ scale: 1 }), breed = Math.max(vel.clientWidth, Math.min(900, 700)), schaal = breed / een.width, dicht = Math.min(devicePixelRatio || 1, 2), vp = p.getViewport({ scale: schaal * dicht });
      canvas.width = vp.width; canvas.height = vp.height; papier.style.width = `${breed}px`; papier.style.height = `${een.height * schaal}px`; taak?.cancel(); taak = p.render({ canvasContext: canvas.getContext("2d"), viewport: vp, annotationMode: 2 }); blad = n; vakken(); try { await taak.promise; } catch { /* intussen een ander blad */ }
    }
    function tips(v) {
      if (v.soort !== "tekst") return []; const h = v.wat ? { wat: v.wat, wie: "" } : herken(v); if (!h) return []; const volg = [...new Set([mijn.wie, ...mensen().map((p) => p.id)])].map((id) => k.item(id)).filter(Boolean);
      return [...new Set(volg.map((p) => passend(v, h.wat, waarden(p, documentVan(p.id), vandaag())[h.wat])).filter(Boolean))].filter((w) => w !== v.waarde).slice(0, 4);
    }
    async function ga() {
      const v = lijst[mijn.nu]; if (v.blad !== blad) await teken_(v.blad); else vakken(); if (!hier() || v !== lijst[mijn.nu]) return; // tikte je intussen een ander veld aan, dan hoort wat je typt daar
      $("#opschrift").textContent = v.label; $("#telling").textContent = `${mijn.nu + 1} van ${lijst.length}`; $("#vorige").disabled = !mijn.nu; $("#volgende").disabled = mijn.nu === lijst.length - 1; const h = $("#houder");
      if (v.soort === "tekst") { h.innerHTML = v.lang ? `<textarea id="waarde" rows="2"></textarea>` : `<input id="waarde" autocomplete="off" enterkeyhint="next">`; const i = $("#waarde"); i.value = v.waarde; if (v.max) i.maxLength = v.max; i.oninput = () => { v.waarde = i.value; vakken(); }; i.onkeydown = (e) => { if (e.key === "Enter" && !v.lang) { e.preventDefault(); stap(1); } }; }
      else if (v.soort === "vink") { h.innerHTML = `<label class="vink"><input type="checkbox" id="waarde" ${v.waarde ? "checked" : ""}>Aankruisen</label>`; $("#waarde").onchange = () => { wissel(v); ga(); }; }
      else if (v.soort === "teken") { h.innerHTML = `<button type="button" id="waarde" class="${v.waarde ? "" : "primary"}">${v.waarde ? "Handtekening weghalen" : "Handtekening zetten"}</button>`; $("#waarde").onclick = () => { if (v.waarde) { v.waarde = ""; ga(); } else handtekening(v); }; }
      else { h.innerHTML = `<select id="waarde">${opties(v.opties.map((o) => [o.waarde, o.naam]), v.waarde, "Niets gekozen")}</select>`; $("#waarde").onchange = (e) => { v.waarde = e.target.value; vakken(); }; }
      $("#tips").innerHTML = tips(v).map((w) => `<button type="button" data-geen-icoon>${esc(w)}</button>`).join(""); $("#tips").querySelectorAll("button").forEach((b) => (b.onclick = () => { v.waarde = b.textContent; stap(1); }));
      const p = v.soort === "radio" ? v.opties[0] : v; vel.scrollTo({ left: Math.max(0, p.x * papier.clientWidth - 24), top: Math.max(0, p.y * papier.clientHeight - vel.clientHeight / 3), behavior: "smooth" });
    }
    function stap(d) { const n = mijn.nu + d; if (n < 0 || n >= lijst.length) return ga(); mijn.nu = n; ga().then(() => { if (hier() && lijst[mijn.nu].soort === "tekst") $("#waarde").focus({ preventScroll: true }); }); }
    async function handtekening(v) { const b = bewaard(k)?.beeld ?? await teken(k); if (b && hier()) { v.waarde = b; ga(); } }
    $("#vorige").onclick = () => stap(-1); $("#volgende").onclick = () => stap(1); $("#terug").onclick = () => naar(mijn.plat ? "reis" : "wie"); $("#klaar").onclick = () => klaar(mijn);
    await ga();
  }

  async function klaar(w) {
    const leeg = invulbaar().filter((v) => v.verplicht && !v.waarde).length;
    const r = await waarheen(k, { titel: "Formulier klaar", naam: w.naam, soort: "formulier", map: w.map, sluit: "Verder invullen", maak: async () => new Blob([await ingevuld(w.bytes, w.doc, w.velden, w.plat)], { type: "application/pdf" }),
      extra: `${leeg ? `<p class="bezig let-op">${icoon("let-op")}${leeg === 1 ? "Eén verplicht veld is nog leeg." : `${leeg} verplichte velden zijn nog leeg.`}</p>` : ""}${w.plat ? `<p class="muted">Print het en laat wie toestemming geeft zelf tekenen. Neem ook een kopie van hun identiteitsbewijs mee.</p>` : ""}` });
    if (!r) return; w.doc.destroy?.(); if (werk === w) werk = null; naarWaarHetStaat(k, r);
  }

  /** Met de knop bij een pdf in Bestanden hierheen gekomen. */
  const openNummer = (id) => { history.replaceState(null, "", "#formulieren"); return uitBestanden({ id }); };
  const stop = () => { vraagStop?.(); vraagStop = null; };
  return { toon([a]) { stop(); return a === "reis" ? reis() : a === "wie" ? wie() : a === "blad" ? invullen() : /^\d{1,15}$/.test(a) ? openNummer(Number(a)) : begin(); }, weg: stop, dicht() { stop(); werk?.doc.destroy?.(); werk = null; } };
}
export const deel = { id: "formulieren", naam: "Formulieren", icoon: "tekst", onderdeel: "formulieren", maak };
