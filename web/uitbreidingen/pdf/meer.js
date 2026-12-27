import { icoon } from "/shared/iconen.js";
import { delen, maak as maakPdf } from "/shared/pdfbladen.js";
import { beeldVerschil, verschil } from "/shared/verschil.js";

/**
 * Meer met een pdf: splitsen in losse bestanden, vergelijken met een andere, de foto's eruit halen en de tekst in een scan herkennen. Er verandert niets aan de pdf zelf.
 * `doc` is een geopend document van PDF.js; `open(bytes)` opent er nog een.
 */
const MAX_FOTOS = 200, MAX_BEELD = 60, MAX_DELEN = 100, MAX_HEEL = 40, MAX_SCAN = 40, BREED = 500;

/** De woorden van een document, met per woord op welke bladzijde het staat. */
async function woorden(doc) {
  const w = [], blad = []; let tekst;
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i); tekst = (await p.getTextContent()).items.map((t) => (t.str ?? "") + (t.hasEOL ? "\n" : "")).join(""); p.cleanup();
    for (const s of tekst.normalize("NFKC").split(/\s+/)) if (s) { w.push(s); blad.push(i); }
  }
  return { w, blad };
}
async function plaat(doc, n, maat) {
  const p = await doc.getPage(n), vp1 = p.getViewport({ scale: 1 }), c = document.createElement("canvas"); c.width = maat?.[0] ?? BREED; c.height = maat?.[1] ?? Math.round(BREED * vp1.height / vp1.width);
  // De tweede wordt net zo groot als de eerste, ook als het papier een andere maat heeft.
  const sx = c.width / vp1.width, sy = c.height / vp1.height; await p.render({ canvas: c, viewport: p.getViewport({ scale: 1 }), transform: [sx, 0, 0, sy, 0, 0] }).promise; p.cleanup(); return c.getContext("2d").getImageData(0, 0, c.width, c.height);
}

/** Een hele bladzijde als foto, `lang` punten aan de lange kant. */
export async function bladFoto(doc, n, lang) {
  const p = await doc.getPage(n), vp1 = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: lang / Math.max(vp1.width, vp1.height) }), c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  await p.render({ canvas: c, viewport: vp }).promise; p.cleanup(); return { jpeg: await new Promise((ok) => c.toBlob(ok, "image/jpeg", .88)).then(async (b) => new Uint8Array(await b.arrayBuffer())), breed: vp1.width, hoog: vp1.height };
}

/** Alle foto's in een pdf, elk één keer, als canvas. Hele kleine plaatjes (lijntjes, icoontjes) laten we weg. */
export async function fotosUit(doc, OPS, elke) {
  const gehad = new Set(); let n = 0;
  for (let i = 1; i <= doc.numPages && n < MAX_FOTOS; i++) {
    const p = await doc.getPage(i), lijst = await p.getOperatorList();
    for (const [k, fn] of lijst.fnArray.entries()) {
      if (fn !== OPS.paintImageXObject || n >= MAX_FOTOS) continue; const id = lijst.argsArray[k][0]; if (gehad.has(id)) continue; gehad.add(id);
      const b = await new Promise((ok) => (id.startsWith("g_") ? p.commonObjs : p.objs).get(id, ok)); if (!b || b.width < 64 || b.height < 64) continue;
      const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = b.width; c.height = b.height; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      if (b.bitmap) g.drawImage(b.bitmap, 0, 0);
      else {
        const uit = g.createImageData(b.width, b.height), d = b.data, u = uit.data, per = b.kind === 3 ? 4 : 3, rij = (b.width + 7) >> 3;
        for (let j = 0, o = 0; o < u.length; j++, o += 4) { if (b.kind === 1) { const x = j % b.width; u[o] = u[o + 1] = u[o + 2] = (d[((j - x) / b.width) * rij + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0; } else { u[o] = d[j * per]; u[o + 1] = d[j * per + 1]; u[o + 2] = d[j * per + 2]; } u[o + 3] = 255; }
        g.putImageData(uit, 0, 0);
      }
      n++; await elke(c, i);
    }
    p.cleanup();
  }
  return n;
}

export function maakMeer({ api, esc, laadPdfjs }) {
  const dlg = document.createElement("dialog"); dlg.id = "pdfMeerDlg"; dlg.className = "dlg pb-meer"; document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s); let beurt = 0, los = [];
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  dlg.addEventListener("close", () => { beurt++; for (const d of los) d.loadingTask.destroy(); los = []; dlg.innerHTML = ""; });
  const venster = (titel, inhoud) => { dlg.innerHTML = `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>${inhoud}`; if (!dlg.open) dlg.showModal(); };

  // ───────── Foto's eruit halen ─────────

  async function fotos(doc, naam, map) {
    venster("Foto's uit deze pdf", `<p class="pb-uitleg muted" role="status">Zoeken…</p><div class="pb-fotos"></div><p class="error" role="alert"></p><div class="row" hidden><button type="button" class="ghost" data-naar="bestanden">Naar Bestanden</button><span class="grow"></span><button type="button" class="primary" data-naar="fotos">Naar Foto's</button></div>`);
    const mijn = beurt, { OPS } = await laadPdfjs(), lijst = []; let n;
    const tegel = (i, url, naam_, onder, aan) => { const el = document.createElement("label"); el.className = "pb-foto"; el.innerHTML = `<input type="checkbox" ${aan ? "checked" : ""} data-foto="${i}"><img alt="${naam_}"><small>${onder}</small>`; const img = el.querySelector("img"); img.onload = () => URL.revokeObjectURL(url); img.src = url; $(".pb-fotos").append(el); };
    try {
      n = await fotosUit(doc, OPS, async (c, blad) => {
        if (mijn !== beurt) throw new Error("dicht"); const jpeg = await new Promise((ok) => c.toBlob(ok, "image/jpeg", .95)), url = URL.createObjectURL(jpeg), i = lijst.push({ jpeg, blad }) - 1;
        tegel(i, url, `Foto op bladzijde ${blad}`, `${c.width} × ${c.height}`, true);
      });
      // Een bladzijde zonder losse foto, zoals een tekening of een schema, kan als geheel een foto worden.
      for (let blad = 1, over = MAX_HEEL; blad <= doc.numPages && over; blad++) {
        if (lijst.some((x) => x.blad === blad)) continue; over--; const klein = await bladFoto(doc, blad, 260); if (mijn !== beurt) return;
        tegel(lijst.push({ blad, heel: true }) - 1, URL.createObjectURL(new Blob([klein.jpeg], { type: "image/jpeg" })), `Bladzijde ${blad}`, `Bladzijde ${blad}`, false);
      }
    } catch (err) { if (mijn === beurt) $(".pb-uitleg").textContent = "Deze pdf kan hier niet worden gelezen."; return; }
    if (mijn !== beurt) return;
    $(".pb-uitleg").textContent = n ? "Vink aan wat je wilt bewaren." : "Er zitten geen losse foto's in deze pdf. Je kunt wel een hele bladzijde als foto bewaren."; $(".row[hidden]").hidden = false;
    for (const knop of dlg.querySelectorAll("[data-naar]")) knop.onclick = async () => {
      const keus = [...dlg.querySelectorAll("[data-foto]:checked")].map((x) => lijst[x.dataset.foto]), knoppen = dlg.querySelectorAll("[data-naar]"), naarFotos = knop.dataset.naar === "fotos"; if (!keus.length) return;
      knoppen.forEach((k) => { k.disabled = true; });
      try {
        for (const [i, f] of keus.entries()) {
          $(".pb-uitleg").textContent = `Bewaren… ${i + 1} van ${keus.length}`; const fd = new FormData(); fd.append("file", f.heel ? new Blob([(await bladFoto(doc, f.blad, 2400)).jpeg], { type: "image/jpeg" }) : f.jpeg, f.heel ? `${naam} (bladzijde ${f.blad}).jpg` : `${naam} (foto ${i + 1}).jpg`);
          const [r] = await api(naarFotos ? "/api/photos/upload" : `/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", body: fd }).then((x) => (Array.isArray(x) ? x : [])); if (r?.fout || r?.error) throw new Error(r.fout ?? r.error); if (mijn !== beurt) return;
        }
        $(".pb-uitleg").textContent = naarFotos ? "Bewaard. Je vindt ze bij Foto's." : "Bewaard. Je vindt ze bij Bestanden."; knop.closest(".row").hidden = true;
      } catch (err) { $(".error").textContent = err.message; knoppen.forEach((k) => { k.disabled = false; }); }
    };
  }

  // ───────── Tekst herkennen ─────────

  /** De bladzijden gaan als scan naar je eigen server; die leest de tekst en legt hem onzichtbaar over een nieuwe pdf (src/bestanden/scannen.ts). */
  async function herken(doc, naam, map) {
    venster("Tekst herkennen", `<p class="pb-uitleg muted" role="status">Kijken wat erin staat…</p><p class="error" role="alert"></p><div class="row" hidden><span class="grow"></span><button type="button" class="primary">Tekst herkennen</button></div>`);
    const mijn = beurt, zeg = (t) => { $(".pb-uitleg").textContent = t; }; let leeg = 0;
    try { for (let n = 1; n <= doc.numPages; n++) { const p = await doc.getPage(n); if ((await p.getTextContent()).items.reduce((s, t) => s + (t.str ?? "").trim().length, 0) < 3) leeg++; p.cleanup(); } } catch { if (mijn === beurt) zeg("Deze pdf kan hier niet worden gelezen."); return; }
    if (mijn !== beurt) return; if (!leeg) return zeg("In deze pdf zit al tekst. Je kunt hem al doorzoeken en kopiëren.");
    if (doc.numPages > MAX_SCAN) return zeg(`Dit kan tot ${MAX_SCAN} bladzijden. Splits de pdf eerst.`);
    zeg("Je eigen server leest de tekst van de plaatjes. Je krijgt een nieuwe pdf waarin je kunt zoeken. Deze pdf blijft zoals hij is."); const rij = $(".row[hidden]"), knop = $(".primary"); rij.hidden = false;
    knop.onclick = async () => {
      knop.disabled = true; $(".error").textContent = "";
      try {
        const fd = new FormData(); for (let n = 1; n <= doc.numPages; n++) { zeg(`Bladzijde ${n} van ${doc.numPages} klaarmaken…`); fd.append("file", new Blob([(await bladFoto(doc, n, 3000)).jpeg], { type: "image/jpeg" }), `${n}.jpg`); if (mijn !== beurt) return; }
        zeg("Bewaren…"); const r = await api(`/api/bestanden/scan?${new URLSearchParams({ naam: `${naam} (met tekst)`, ...(map ? { map } : {}) })}`, { method: "POST", body: fd }); if (mijn !== beurt) return; rij.hidden = true; zeg(`${r.naam} staat bij Bestanden. Het lezen gaat op de achtergrond verder; daarna kun je erin zoeken.`);
      } catch (err) { if (mijn === beurt) { $(".error").textContent = err.message; knop.disabled = false; } }
    };
  }

  // ───────── Splitsen ─────────

  /** Elk deel wordt een eigen bestand naast deze pdf. De pdf zelf blijft zoals hij is. */
  function splits(bytes, aantal, naam, map) {
    venster("Splitsen", `<form><p class="pb-uitleg muted" role="status">Elk deel wordt een eigen bestand. Deze pdf blijft zoals hij is.</p><label>Welke delen? Er zijn ${aantal} bladzijden.<input name="v" autocomplete="off" placeholder="Bijvoorbeeld 1-3, 4-6"></label><p class="muted">Laat het leeg om van elke bladzijde een eigen bestand te maken.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Splitsen</button></div></form>`);
    const mijn = beurt, form = $("form"); form.elements.v.focus();
    form.onsubmit = async (e) => {
      e.preventDefault(); const lijst = delen(form.elements.v.value, aantal), fout = $(".error"), knop = $(".primary"); if (!lijst) { fout.textContent = "Schrijf het zo: 1-3, 4-6"; return; }
      if (lijst.length > MAX_DELEN) { fout.textContent = `Hooguit ${MAX_DELEN} delen tegelijk. Schrijf hierboven welke delen je wilt.`; return; }
      fout.textContent = ""; knop.disabled = true; form.elements.v.disabled = true;
      try {
        for (const [i, d] of lijst.entries()) {
          $(".pb-uitleg").textContent = `Bewaren… ${i + 1} van ${lijst.length}`; const heet = `${naam} (${d.length === 1 ? d[0] + 1 : `${d[0] + 1}-${d.at(-1) + 1}`}).pdf`, fd = new FormData();
          fd.append("file", new Blob([await maakPdf([bytes], d.map((n) => ({ bron: 0, n, draai: 0 })))], { type: "application/pdf" }), heet); const [r] = await api(`/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", body: fd }); if (r?.fout) throw new Error(r.fout); if (mijn !== beurt) return;
        }
        venster("Splitsen", `<p role="status">${lijst.length === 1 ? "Klaar. Er staat 1 nieuw bestand bij Bestanden." : `Klaar. Er staan ${lijst.length} nieuwe bestanden bij Bestanden.`}</p>`);
      } catch (err) { if (mijn !== beurt) return; fout.textContent = err.message; knop.disabled = form.elements.v.disabled = false; }
    };
  }

  // ───────── Vergelijken ─────────

  /** Kies de andere pdf en laat zien wat er anders is. De pdf die open staat is de nieuwe. */
  async function vergelijk(doc, id, open) {
    venster("Vergelijken", `<p class="pb-uitleg muted">Kies de oude versie. Je ziet dan wat er in deze pdf anders is.</p><p><button type="button" class="ghost" data-toestel>${icoon("plus")}Van dit apparaat</button><input type="file" accept="application/pdf,.pdf" hidden></p><h4>Uit je cloud</h4><ul class="file-list"><li class="files-empty">Laden…</li></ul><p class="error" role="alert"></p>`);
    const mijn = beurt, kiezer = $("input[type=file]"); $("[data-toestel]").onclick = () => kiezer.click();
    const start = async (haal) => { try { const bytes = await haal(); venster("Vergelijken", `<p class="pb-uitleg muted" role="status">Vergelijken…</p><div class="pb-anders"></div>`); const oud = await open(bytes); if (mijn !== beurt) { oud.loadingTask.destroy(); return; } los.push(oud); await toon(oud, doc, mijn); } catch (err) { if (mijn === beurt) { const p = $(".error") ?? $(".pb-uitleg"); p.textContent = err.message; } } };
    kiezer.onchange = () => { const [f] = kiezer.files; if (f) start(async () => new Uint8Array(await f.arrayBuffer())); };
    let html; const lijst = [];
    try {
      const { items } = await api("/api/bestanden?" + new URLSearchParams({ q: ".pdf", sorteer: "nieuw", aantal: 30 })); lijst.push(...items.filter((x) => !x.isMap && /\.pdf$/i.test(x.naam) && x.id !== id).slice(0, 8));
      html = lijst.map((x, i) => `<li><button type="button" class="file-row" data-oud="${i}"><span class="tegel">${icoon("tekst")}</span><span class="grow"><b>${esc(x.naam)}</b><small>${esc(new Date(x.gewijzigd).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }))}</small></span></button></li>`).join("") || `<li class="files-empty">Er staan geen andere pdf's in Bestanden.</li>`;
    } catch (err) { html = `<li class="files-empty">${esc(err.message)}</li>`; }
    if (mijn !== beurt || !$(".file-list")) return; $(".file-list").innerHTML = html;
    $(".file-list").onclick = (e) => { const x = lijst[e.target.closest("[data-oud]")?.dataset.oud]; if (x) start(async () => { const r = await fetch(`/api/bestanden/${x.id}/bewerken`); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Dit bestand kon niet worden opgehaald."); return new Uint8Array(await r.arrayBuffer()); }); };
  }
  async function toon(oud, nieuw, mijn) {
    const a = await woorden(oud), b = await woorden(nieuw), uit = verschil(a.w, b.w); if (mijn !== beurt) return; const vak = $(".pb-anders");
    const deel = (soort, w) => { const el = document.createElement(soort); el.textContent = w.join(" "); return el; }, kort = (w) => (w.length > 60 ? [...w.slice(0, 60), "…"] : w);
    const kop = (t) => Object.assign(document.createElement("h4"), { textContent: t });
    for (const v of (uit ?? []).slice(0, 200)) {
      const el = document.createElement("div"), blad = b.blad[v.b[0]] ?? b.blad.at(-1) ?? a.blad[v.a[0]] ?? 1, p = document.createElement("p"), weg = a.w.slice(...v.a), erbij = b.w.slice(...v.b);
      p.append(b.w.slice(Math.max(0, v.b[0] - 5), v.b[0]).join(" "), " "); if (weg.length) p.append(deel("del", kort(weg)), " "); if (erbij.length) p.append(deel("ins", kort(erbij)), " "); p.append(b.w.slice(v.b[1], v.b[1] + 5).join(" ")); el.append(kop(`Bladzijde ${blad}`), p); vak.append(el);
    }
    // Bladzijden met dezelfde woorden kunnen er nog anders uitzien: een handtekening, een stempel, een scan.
    const per = (x, n) => x.w.filter((_, i) => x.blad[i] === n).join(" "); let beelden = 0;
    for (let n = 1; n <= Math.min(oud.numPages, nieuw.numPages, MAX_BEELD); n++) {
      if (per(a, n) !== per(b, n)) continue; const nu = await plaat(nieuw, n), was = await plaat(oud, n, [nu.width, nu.height]); if (mijn !== beurt) return;
      const beeld = new ImageData(nu.width, nu.height); if (beeldVerschil(was, nu, beeld) < 0.0004) continue;
      const c = Object.assign(document.createElement("canvas"), { width: nu.width, height: nu.height }), el = document.createElement("div"); c.setAttribute("role", "img"); c.setAttribute("aria-label", `Wat er op bladzijde ${n} anders uitziet, in rood`); c.getContext("2d").putImageData(beeld, 0, 0); el.append(kop(`Bladzijde ${n} ziet er anders uit`), c); vak.append(el); beelden++;
    }
    const aantal = (uit?.length ?? 0) + beelden, bladen = oud.numPages === nieuw.numPages ? "" : ` De oude had ${oud.numPages} bladzijden, deze ${nieuw.numPages}.`;
    $(".pb-uitleg").textContent = (uit === null ? "De tekst is bijna helemaal anders. Dit lijken twee verschillende documenten." : !aantal ? "Er is niets anders gevonden." : aantal === 1 ? "Er is één verschil. Rood is weg, groen is nieuw." : `Er zijn ${aantal} verschillen. Rood is weg, groen is nieuw.`) + bladen;
  }

  /** De keuze zelf. */
  function kies({ doc, bytes, id, naam, map, open }) {
    venster("Meer", `<ul class="files-acts">${[...(doc.numPages > 1 ? [["splits", "kopieer", "Splitsen in losse bestanden"]] : []), ["vergelijk", "wissel", "Vergelijken met een andere pdf"], ["fotos", "foto", "Foto's eruit halen"], ["herken", "zoek", "Tekst in een scan herkennen"]].map(([k, i, t]) => `<li><button type="button" class="meer-row" data-kies="${k}">${icoon(i)}<span class="grow">${t}</span></button></li>`).join("")}</ul>`);
    $("ul").onclick = (e) => { const k = e.target.closest("[data-kies]")?.dataset.kies; if (k === "fotos") fotos(doc, naam, map); else if (k === "herken") herken(doc, naam, map); else if (k === "splits") splits(bytes, doc.numPages, naam, map); else if (k) vergelijk(doc, id, open); };
  }
  return { kies, dicht: () => { if (dlg.open) dlg.close(); } };
}
