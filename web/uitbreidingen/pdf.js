import { icoon } from "/shared/iconen.js";
import { bereik, getekend, jpegStand, maak as maakPdf, open as leesPdf, vanBeeld, vanFoto } from "/shared/pdfbladen.js";
import { kwart } from "/shared/pdfschrijven.js";
import { NAAR_PDF, naarBlokken, vanBlokken } from "/shared/pdftekst.js";
import { bladFoto, maakMeer } from "./pdf/meer.js";
import { maakSchrijven } from "./pdf/schrijven.js";
import { maakZoekzwart } from "./pdf/zoekzwart.js";
import { naamZonder } from "/shared/zwartzoeken.js";

/**
 * Pdf bewerken: bladzijden schuiven, draaien, weghalen en samenvoegen, en erop schrijven (./pdf/schrijven.js). Alles gebeurt op dit
 * toestel; pas bij Opslaan gaat de nieuwe pdf naar je cloud, als nieuwe versie of als nieuw bestand.
 *
 * Het adres is #deel/pdf/<nummer van het bestand>. Een blad is { bron, n, draai, dingen, dicht }: bladzijde n uit bron, met wat je
 * erop zette (shared/pdfschrijven.js) en de vlakken die zwart worden (`weg`: de woorden eronder, uit pdf/zoekzwart.js). Een blad verandert nooit; elke stap maakt een nieuwe lijst.
 */
const MAX_BLADEN = 500, MAX_FOTO = 3000, MAX_PLAATJES = 100;
const zonder = (naam) => naam.replace(/\.pdf$/i, ""), kaal = (naam) => naam.replace(/\.[^.]+$/, "") || "Nieuw";

const BEVEILIGD = "Deze pdf is beveiligd. Je werkt in een kopie zonder wachtwoord, met elke bladzijde als plaatje.";

let pdfjs;
const laadPdfjs = () => (pdfjs ??= (async () => {
  await import("/pdf/aanvulling.js"); const lib = await import("/pdf/pdf.min.mjs"); lib.GlobalWorkerOptions.workerSrc = "/pdf/worker.js"; return lib;
})().catch((e) => { pdfjs = null; throw e; }));

function maak({ api, esc, root }) {
  const $ = (s, el = root) => el.querySelector(s);
  const melding = (t) => { $(".pb-stand").textContent = t; };
  /** Wat er open is: f = { id, naam, map, versie, schrijven }, zonder id als het van dit toestel komt. */
  let f = null, bronnen = [], bladen = [], gekozen = new Set(), terug = [], bewaard = [], bezig = false, beurt = 0, straks = "";
  const vuil = () => !!f && (bladen !== bewaard);

  root.innerHTML = `<div class="files-head"><h2></h2><button type="button" class="ghost icoonknop" data-doe="terug" aria-label="Ongedaan maken" hidden>${icoon("terugdraai")}</button><button type="button" class="primary" data-doe="opslaan" hidden>Opslaan</button></div>
    <p class="pb-stand muted" role="status"></p><div class="pb-inhoud"></div><div class="pb-balk" role="toolbar" aria-label="Bladzijden" hidden></div>
    <input type="file" class="pb-bestand" accept="application/pdf,.pdf,image/*,.txt,.md,.csv,.doc,.docx,.rtf,.odt,.ods,.odp,.xls,.ppt,.pptx,.eml,.msg,.html,.htm" multiple hidden>`;
  const dlg = document.createElement("dialog"); dlg.className = "dlg files-dlg"; document.body.append(dlg);
  const vraag = (html) => { dlg.innerHTML = html; dlg.onclick = (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); }; if (!dlg.open) dlg.showModal(); };

  // ───────── Openen ─────────

  async function kijkDoc(bytes) {
    const { getDocument, PasswordResponses } = await laadPdfjs(), taak = getDocument({ data: bytes.slice(), useWasm: false, wasmUrl: "/pdf/" }); let gestopt = false;
    taak.onPassword = async (geef, reden) => { const w = await wachtwoord(reden === PasswordResponses.INCORRECT_PASSWORD); if (w === null) { gestopt = true; taak.destroy(); } else geef(w); };
    try { return await taak.promise; } catch { throw new Error(gestopt ? "Zonder het wachtwoord gaat deze pdf niet open." : "Deze pdf is beschadigd of kan hier niet worden gelezen."); }
  }
  /** Het wachtwoord, of null als je het venster sluit. */
  const wachtwoord = (fout) => new Promise((ok) => {
    vraag(`<form><h3>Deze pdf heeft een wachtwoord</h3><label>Wachtwoord<input type="password" name="v" required autocomplete="off"></label><p class="error" role="alert">${fout ? "Dit wachtwoord klopt niet." : ""}</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Openen</button></div></form>`);
    const form = $("form", dlg); let w = null; form.elements.v.focus(); form.onsubmit = (e) => { e.preventDefault(); w = form.elements.v.value; dlg.close(); }; dlg.addEventListener("close", () => ok(w), { once: true });
  });
  /** Een beveiligde pdf is te bekijken maar niet te wijzigen. Daarom maken we er een nieuwe van, met elke bladzijde als plaatje. */
  async function alsPlaatjes(bytes) {
    const doc = await kijkDoc(bytes);
    try {
      if (doc.numPages > MAX_PLAATJES) throw new Error(`Een beveiligde pdf kan hier hooguit ${MAX_PLAATJES} bladzijden hebben.`); const los = [];
      for (let n = 1; n <= doc.numPages; n++) { melding(`Bladzijde ${n} van ${doc.numPages} klaarmaken…`); const { jpeg, breed, hoog } = await bladFoto(doc, n, 2200); los.push(await vanBeeld({ jpeg, breed, hoog })); }
      return await maakPdf(los, los.map((_, bron) => ({ bron, n: 0, draai: 0 })));
    } finally { doc.loadingTask.destroy(); }
  }
  /** Een tekst of document wordt een pdf. Woorden met tekens die de letter van de pdf niet kent, tekenen we. */
  async function tekstBron(bytes, naam) {
    const plaatje = async (t, maat, { b, i }) => {
      const k = 4, c = document.createElement("canvas"), g = c.getContext("2d"), letter = `${i ? "italic " : ""}${b ? "bold " : ""}${maat * k}px Helvetica, Arial, sans-serif`; g.font = letter; const breed = Math.max(1, g.measureText(t).width);
      c.width = Math.ceil(breed); c.height = Math.ceil(maat * 1.2 * k); g.font = letter; g.fillText(t, 0, maat * .93 * k); return { png: new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, "image/png"))).arrayBuffer()), breed: breed / k };
    };
    return vanBlokken(await naarBlokken(bytes, naam), { plaatje, titel: kaal(naam) });
  }
  /** Eén bron erbij: bytes om mee te rekenen en een document om te tekenen. Geeft de nieuwe bladen. */
  async function bronBij(bytes, foto) {
    let doc, plaatjes = false;
    try { doc = await leesPdf(bytes); } catch { bytes = await alsPlaatjes(bytes); doc = await leesPdf(bytes); plaatjes = true; }
    const aantal = doc.getPageCount();
    if (bladen.length + aantal > MAX_BLADEN) throw new Error(`Samen kunnen het hier hooguit ${MAX_BLADEN} bladzijden zijn.`);
    const beeld = await kijkDoc(bytes);
    bronnen.push({ bytes, beeld, getekend: getekend(doc), plaatjes });
    return Array.from({ length: aantal }, (_, n) => ({ bron: bronnen.length - 1, n, draai: 0, ...(foto && { foto }) }));
  }
  async function fotoBron(bestand) {
    let bytes = new Uint8Array(await bestand.arrayBuffer()); const url = URL.createObjectURL(bestand), img = new Image(); img.src = url;
    try { await img.decode(); } catch { throw new Error(`${bestand.name} kan hier niet worden gelezen.`); } finally { URL.revokeObjectURL(url); }
    let breed = img.naturalWidth, hoog = img.naturalHeight;
    if (jpegStand(bytes) !== 1 || Math.max(breed, hoog) > MAX_FOTO) {
      const k = Math.min(1, MAX_FOTO / Math.max(breed, hoog)), c = document.createElement("canvas"); breed = c.width = Math.round(breed * k); hoog = c.height = Math.round(hoog * k);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, breed, hoog); g.drawImage(img, 0, 0, breed, hoog);
      bytes = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, "image/jpeg", .88))).arrayBuffer());
    }
    return { jpeg: bytes, breed, hoog };
  }
  async function bestandBij(b) {
    if (/^image\//.test(b.type)) { const foto = await fotoBron(b); return bronBij(await vanFoto(foto), foto); }
    const bytes = new Uint8Array(await b.arrayBuffer()); return bronBij(NAAR_PDF.test(b.name) ? await tekstBron(bytes, b.name) : bytes);
  }
  function leeg() {
    for (const b of bronnen) b.beeld.loadingTask.destroy();
    f = null; bronnen = []; bladen = bewaard = []; gekozen = new Set(); terug = []; tekeningen.clear();
  }
  const magWeg = () => !vuil() || confirm(`Je hebt ${f.naam} gewijzigd en nog niet opgeslagen. Toch weggaan?`);

  async function openCloud(id) {
    const mijn = ++beurt; leeg(); kop("Pdf openen…"); $(".pb-inhoud").innerHTML = ""; melding("Laden…");
    try {
      const info = await api(`/api/bestanden/${id}`), tekst = NAAR_PDF.test(info.naam), r = await fetch(tekst ? `/api/bestanden/${id}/inhoud/${encodeURIComponent(info.naam)}` : `/api/bestanden/${id}/bewerken`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Dit bestand kon niet worden opgehaald.");
      const bytes = new Uint8Array(await r.arrayBuffer()); if (mijn !== beurt) return;
      // Een document wordt een nieuwe pdf: het document zelf blijft zoals het is.
      f = tekst ? { id: null, van: id, naam: `${kaal(info.naam)}.pdf`, map: info.map, versie: null, schrijven: true } : { id, naam: info.naam, map: info.map, versie: r.headers.get("X-Versie"), schrijven: r.headers.get("X-Schrijven") === "1" };
      const nieuw = await bronBij(tekst ? await tekstBron(bytes, info.naam) : bytes); if (mijn !== beurt) return;
      bladen = nieuw; bewaard = tekst ? [] : nieuw; melding(bronnen[0].plaatjes ? BEVEILIGD : tekst ? "Dit wordt een nieuwe pdf. Sla hem op om hem te bewaren." : straks); straks = ""; teken();
    } catch (err) { if (mijn === beurt) { leeg(); begin(err.message); } }
  }
  /** Bestanden van dit toestel: als er al iets open is komen ze erbij, anders begint er een nieuwe pdf. */
  async function erbij(bestanden) {
    if (!bestanden.length || bezig) return;
    bezig = true; const eerst = !f; melding("Laden…");
    const nieuw = [], fouten = [];
    if (eerst) { leeg(); f = { id: null, naam: `${kaal(bestanden[0].name)}.pdf`, map: null, versie: null, schrijven: true }; }
    for (const b of bestanden) {
      try { nieuw.push(...await bestandBij(b)); } catch (err) { fouten.push(`${b.name}: ${err.message}`); }
    }
    bezig = false;
    if (eerst && !nieuw.length) { leeg(); return begin(fouten.join(" ")); }
    // Achter wat je koos, anders achteraan.
    const plek = gekozen.size ? Math.max(...gekozen) + 1 : bladen.length;
    if (bronnen.some((b) => b.plaatjes) && !fouten.length) fouten.push(BEVEILIGD);
    if (nieuw.length) { stap([...bladen.slice(0, plek), ...nieuw, ...bladen.slice(plek)]); gekozen = new Set(); }
    teken(); melding(fouten.join(" "));
  }

  /** Een foto op A4 met een rand, of de bladzijde precies zo groot als de foto. Wat je er al op zette blijft op zijn plek in de bladzijde. */
  async function rand() {
    const vol = !kaleFotos(), nieuw = new Map(); bezig = true;
    try { for (const i of gekozen) { const b = bladen[i], [x] = await bronBij(await vanFoto({ ...b.foto, vol }), b.foto); nieuw.set(i, { ...b, ...x, vol, draai: b.draai }); } } catch (err) { return melding(err.message); } finally { bezig = false; }
    stap(bladen.map((b, i) => nieuw.get(i) ?? b)); teken();
  }
  const kaleFotos = () => [...gekozen].every((i) => bladen[i].vol);
  /** Tekst die je plakt wordt een pdf, bijvoorbeeld een bericht dat je wilt bewaren. */
  function plak() {
    vraag(`<form><h3>Tekst naar pdf</h3><label>Titel<input name="titel" maxlength="150" autocomplete="off"></label><label>Tekst<textarea name="v" rows="8" required maxlength="500000"></textarea></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Pdf maken</button></div></form>`);
    const form = $("form", dlg); form.elements.v.focus();
    form.onsubmit = (e) => {
      e.preventDefault(); const tekst = form.elements.v.value, titel = form.elements.titel.value.trim(); if (!tekst.trim()) return; dlg.close();
      erbij([new File([titel ? `${titel}\n\n${tekst}` : tekst], `${titel.replace(/[\\/:*?"<>|]+/g, "_") || "Tekst"}.txt`, { type: "text/plain" })]);
    };
  }

  function kop(naam) { $("h2").textContent = naam; }
  /** Nog niets open: kies uit je cloud of van dit toestel. */
  async function begin(fout = "") {
    const mijn = ++beurt; kop("Pdf bewerken"); $(".pb-balk").hidden = true; for (const b of root.querySelectorAll(".files-head button")) b.hidden = true;
    $(".pb-inhoud").innerHTML = `<p class="muted">Voeg pdf's, foto's en documenten samen, haal bladzijden weg of draai ze, en zet er tekst of je handtekening op.</p>
      <p><button type="button" class="primary" data-doe="erbij">${icoon("plus")}Van dit apparaat</button> <button type="button" class="ghost" data-doe="plak">${icoon("plak")}Tekst plakken</button></p><h3>Uit je cloud</h3><ul class="file-list"><li class="files-empty">Laden…</li></ul>`;
    melding(fout);
    let html;
    try {
      const { items } = await api("/api/bestanden?" + new URLSearchParams({ q: ".pdf", sorteer: "nieuw", aantal: 20 })), pdfs = items.filter((x) => !x.isMap && /\.pdf$/i.test(x.naam)).slice(0, 6);
      html = pdfs.map((x) => `<li><a class="file-row" href="#deel/pdf/${x.id}"><span class="tegel">${icoon("tekst")}</span><span class="grow"><b>${esc(x.naam)}</b><small>${esc(new Date(x.gewijzigd).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }))}</small></span></a></li>`).join("")
        || `<li class="files-empty">Er staan nog geen pdf's in Bestanden.</li>`;
    } catch (err) { html = `<li class="files-empty">${esc(err.message)}</li>`; }
    if (mijn === beurt) $(".pb-inhoud ul").innerHTML = html;
  }

  // ───────── De bladzijden ─────────

  /** Tekeningen per bladzijde en stand, zodat schuiven niet elke keer opnieuw tekent. */
  const tekeningen = new Map();
  /** Eén tegelijk: een telefoon houdt anders tientallen bladzijden tegelijk in het geheugen. */
  let rij = Promise.resolve();
  async function tekenBlad(blad, breed) {
    const { beeld } = bronnen[blad.bron], p = await beeld.getPage(blad.n + 1), rotation = (p.rotate + blad.draai * 90 + 360) % 360, vp1 = p.getViewport({ scale: 1, rotation });
    const vp = p.getViewport({ scale: breed / Math.max(vp1.width, vp1.height), rotation }), c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    await p.render({ canvas: c, viewport: vp }).promise; p.cleanup(); return { canvas: c, breed: vp1.width, hoog: vp1.height };
  }
  const kijker = new IntersectionObserver((lijst) => {
    for (const { isIntersecting, target } of lijst) if (isIntersecting) {
      kijker.unobserve(target); const blad = bladen[target.dataset.i]; if (!blad) continue;
      const sleutel = `${blad.bron}.${blad.n}.${blad.draai}`, zet = (c) => { if (target.isConnected) target.querySelector(".pb-beeld").replaceChildren(c); };
      if (tekeningen.has(sleutel)) { zet(tekeningen.get(sleutel)); continue; }
      rij = rij.then(async () => { if (!target.isConnected) return; const { canvas } = await tekenBlad(blad, 320); tekeningen.set(sleutel, canvas); zet(canvas); }).catch(() => zet(document.createTextNode("Kan niet worden getoond")));
    }
  }, { rootMargin: "200px" });

  function teken() {
    if (!f) return;
    kop(f.naam); $("[data-doe=opslaan]").hidden = !vuil() && !!f.id; $("[data-doe=terug]").hidden = !terug.length;
    // Dezelfde bladzijde kan er twee keer in staan; een canvas past maar op één plek.
    const gehad = new Set();
    $(".pb-inhoud").innerHTML = `<ol class="pb-raster">${bladen.map((b, i) => `<li><button type="button" class="pb-blad" data-i="${i}" aria-pressed="${gekozen.has(i)}" aria-label="Bladzijde ${i + 1}"><span class="pb-beeld"></span><span class="pb-nr">${i + 1}${b.dingen?.length || b.dicht?.length ? icoon("schrijf", "klein") : ""}</span></button></li>`).join("")}</ol>`;
    for (const el of root.querySelectorAll(".pb-blad")) {
      const b = bladen[el.dataset.i], s = `${b.bron}.${b.n}.${b.draai}`, c = tekeningen.get(s);
      if (c) { let mijn = c; if (gehad.has(s)) { mijn = document.createElement("canvas"); mijn.width = c.width; mijn.height = c.height; mijn.getContext("2d").drawImage(c, 0, 0); } gehad.add(s); el.querySelector(".pb-beeld").replaceChildren(mijn); } else kijker.observe(el);
    }
    balk();
  }
  function balk() {
    const n = gekozen.size, knop = (doe, teken_, naam, uit = false, cls = "") => `<button type="button" class="ghost ${cls}" data-doe="${doe}" ${uit ? "disabled" : ""}>${icoon(teken_)}<span>${naam}</span></button>`;
    const el = $(".pb-balk"); el.hidden = false;
    el.innerHTML = n ? (n === 1 ? knop("schrijf", "schrijf", "Schrijven") : "") + knop("draai", "draai", "Draaien") + knop("voor", "links", "Naar voren", gekozen.has(0)) + knop("na", "rechts", "Naar achteren", gekozen.has(bladen.length - 1)) + knop("weg", "prullenbak", "Weghalen", n === bladen.length) + ([...gekozen].every((i) => bladen[i].foto) ? knop("rand", "vergroot", kaleFotos() ? "Met rand" : "Zonder rand") : "") + knop("apart", "kopieer", "Apart opslaan") + knop("klaar", "sluit", "Klaar")
      : knop("erbij", "plus", "Pdf of foto erbij") + (bladen.length > 1 ? knop("kies", "lijst", "Bladzijden kiezen") : knop("alles", "schrijf", "Schrijven")) + knop("zwart", "verboden", "Zwart maken") + (f.id && !vuil() ? knop("meer", "puntjes", "Meer") : "") + knop("sluit", "sluit", "Sluiten");
  }
  function stap(nieuw) { terug.push(bladen); if (terug.length > 50) terug.shift(); bladen = nieuw; }
  /** Wijzig de gekozen bladen; een blad zelf verandert nooit. */
  const wijzig = (hoe) => stap(bladen.map((b, i) => (gekozen.has(i) ? hoe(b) : b)));
  function schuif(kant) {
    const nieuw = [...bladen], keus = new Set(), volg = [...gekozen].sort((a, b) => (a - b) * -kant);
    for (const i of volg) { [nieuw[i], nieuw[i + kant]] = [nieuw[i + kant], nieuw[i]]; keus.add(i + kant); }
    stap(nieuw); gekozen = keus;
  }
  const schrijven = maakSchrijven({ esc, tekenBlad }), zoekzwart = maakZoekzwart({ esc }), meer = maakMeer({ api, esc, laadPdfjs });
  function openSchrijven(i) {
    schrijven.open(bladen, i, (nieuw) => { stap(bladen.map((b, n) => nieuw.get(n) ?? b)); gekozen = new Set(); teken(); melding("Staat erop. Vergeet niet op te slaan."); });
  }

  const DOE = {
    plak, rand,
    erbij: () => $(".pb-bestand").click(),
    terug() { bladen = terug.pop() ?? bladen; gekozen = new Set(); teken(); },
    meer: () => meer.kies({ doc: bronnen[0].beeld, bytes: bronnen[0].bytes, id: f.id, naam: zonder(f.naam), map: f.map, open: kijkDoc }),
    klaar() { gekozen = new Set(); teken(); },
    alles: () => openSchrijven(0),
    // Daarna meteen bladeren langs wat er zwart is: daar sleep je een vlak nog of haal je het weg.
    zwart: () => zoekzwart.open({ bladen, bronnen, klaar(nieuw, n) { const eerst = nieuw.findIndex((b, i) => b !== bladen[i]); stap(nieuw); teken(); melding(n === 1 ? "1 plek is zwart. Kijk of alles klopt, en sla daarna op." : `${n} plekken zijn zwart. Kijk of alles klopt, en sla daarna op.`); openSchrijven(eerst); } }),
    schrijf: () => openSchrijven([...gekozen][0]),
    draai() { wijzig((b) => ({ ...b, draai: (b.draai + 1) % 4, dingen: b.dingen?.map(kwart), dicht: b.dicht?.map(kwart) })); teken(); },
    voor() { schuif(-1); teken(); }, na() { schuif(1); teken(); },
    weg() { stap(bladen.filter((_, i) => !gekozen.has(i))); gekozen = new Set(); teken(); },
    kies() {
      vraag(`<form><h3>Bladzijden kiezen</h3><label>Welke? Er zijn er ${bladen.length}.<input name="v" required autocomplete="off" placeholder="Bijvoorbeeld 1-3, 5, 8-"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Kiezen</button></div></form>`);
      const form = $("form", dlg); form.elements.v.focus();
      form.onsubmit = (e) => { e.preventDefault(); const r = bereik(form.elements.v.value, bladen.length); if (!r) { $(".error", dlg).textContent = "Schrijf het zo: 1-3, 5, 8-"; return; } gekozen = new Set(r); dlg.close(); teken(); };
    },
    apart: () => alsNieuw([...gekozen].sort((a, b) => a - b).map((i) => bladen[i]), `${zonder(f.naam)} (deel).pdf`, false),
    opslaan: () => opslaan(),
    sluit() { if (!magWeg()) return; leeg(); if (location.hash === "#deel/pdf") begin(); else location.hash = "deel/pdf"; },
  };
  root.addEventListener("click", (e) => {
    if (bezig) return;
    const blad = e.target.closest(".pb-blad"), doe = e.target.closest("[data-doe]")?.dataset.doe;
    if (blad) { const i = Number(blad.dataset.i); if (!gekozen.delete(i)) gekozen.add(i); blad.setAttribute("aria-pressed", String(gekozen.has(i))); balk(); } else if (doe) { melding(""); DOE[doe](); }
  });
  root.addEventListener("dblclick", (e) => { const blad = e.target.closest(".pb-blad"); if (blad && !bezig) { gekozen = new Set(); openSchrijven(Number(blad.dataset.i)); } });
  $(".pb-bestand").onchange = (e) => { const lijst = [...e.target.files]; e.target.value = ""; erbij(lijst); };
  root.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
  root.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); erbij([...e.dataTransfer.files]); } });
  addEventListener("beforeunload", (e) => { if (vuil()) e.preventDefault(); });

  // ───────── Opslaan ─────────

  /** De nieuwe pdf. Een blad met iets zwart erop wordt eerst één plaatje: wat eronder stond is er dan echt niet meer. */
  async function bouw(lijst) {
    const bytes = bronnen.map((b) => b.bytes), klaar = [], werk = [];
    for (const [i, b] of lijst.entries()) {
      if (b.dicht?.length) { bytes.push(await schrijven.zwart(b)); klaar.push({ bron: bytes.length - 1, n: 0, draai: 0 }); } else klaar.push(b);
      if (b.dingen?.length) werk.push({ blad: i, dingen: b.dingen });
    }
    const uit = await maakPdf(bytes, klaar, { kaal: lijst.some((b) => b.dicht?.length) }); if (!werk.length) return uit;
    const { schrijf } = await import("/shared/pdfschrijven.js"); return schrijf(uit, werk);
  }
  async function druk(wat) {
    bezig = true; root.classList.add("bezig"); const oud = $(".pb-stand").textContent; melding("Opslaan…");
    try { return await wat(); } catch (err) { melding(oud); throw err; } finally { bezig = false; root.classList.remove("bezig"); }
  }
  const stuur = async (url, inhoud, naam) => { const fd = new FormData(); fd.append("file", new Blob([inhoud], { type: "application/pdf" }), naam); return api(url, { method: "POST", body: fd }); };

  /** `volg`: daarna verder met het nieuwe bestand. */
  function alsNieuw(lijst, naam, volg = true, uitleg = "") {
    vraag(`<form><h3>Als nieuw bestand</h3>${uitleg ? `<p class="muted">${esc(uitleg)}</p>` : ""}<label>Naam<input name="v" required maxlength="200" autocomplete="off" value="${esc(naam)}"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    const form = $("form", dlg); form.elements.v.focus(); form.elements.v.setSelectionRange(0, zonder(naam).length);
    form.onsubmit = async (e) => {
      e.preventDefault(); const heet = `${zonder(form.elements.v.value.trim()) || "Nieuw"}.pdf`, knop = $(".primary", form); knop.disabled = true;
      try {
        const [r] = await druk(async () => stuur(`/api/bestanden/upload${f.map ? `?map=${f.map}` : ""}`, await bouw(lijst), heet)); if (r?.fout) throw new Error(r.fout);
        dlg.close(); gekozen = new Set();
        if (volg && r.id) { bewaard = bladen; leeg(); straks = `${r.naam ?? heet} staat bij Bestanden.`; location.hash = `deel/pdf/${r.id}`; } else { teken(); melding(`${r.naam ?? heet} staat bij Bestanden.`); }
      } catch (err) { $(".error", dlg).textContent = err.message; knop.disabled = false; }
    };
  }
  function opslaan() {
    if (f.id && bronnen[0].plaatjes) return alsNieuw(bladen, `${zonder(f.naam)} (bewerkt).pdf`, true, "Het wordt een nieuw bestand, zonder wachtwoord. Het origineel blijft zoals het is.");
    const zwart = bladen.some((b) => b.dicht?.length), handtekening = bronnen.some((b) => b.getekend), kopie = zwart ? `${naamZonder(zonder(f.naam), bladen.flatMap((b) => b.weg ?? [])) || "Document"} (zwart gemaakt).pdf` : `${zonder(f.naam)} (bewerkt).pdf`;
    if (!f.id || !f.schrijven) return alsNieuw(bladen, f.id || zwart ? kopie : f.naam);
    if (zwart) return alsNieuw(bladen, kopie, true, "Je hebt iets zwart gemaakt. Daarom wordt het een nieuw bestand: het origineel blijft apart staan, en in het nieuwe is de tekst onder het zwart echt weg.");
    vraag(`<h3>Opslaan</h3>${handtekening ? `<p class="pb-let-op">In deze pdf staat een digitale handtekening. Die is na je wijziging niet meer geldig; bewaar het origineel.</p>` : `<p class="muted">De vorige versie blijft 30 dagen staan bij Oude versies.</p>`}<p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="${handtekening ? "primary" : "ghost"}" data-nieuw>Als nieuw bestand</button><button type="button" class="${handtekening ? "ghost" : "primary"}" data-over>Opslaan</button></div>`);
    $("[data-nieuw]", dlg).onclick = () => alsNieuw(bladen, kopie);
    $("[data-over]", dlg).onclick = async (e) => {
      e.target.disabled = true;
      try {
        await druk(async () => stuur(`/api/bestanden/${f.id}/bewerken?basis=${f.versie}`, await bouw(bladen), f.naam)); dlg.close(); const { id } = f; leeg(); await openCloud(id); melding("Opgeslagen.");
      } catch (err) { if (err.status === 409) return alsNieuw(bladen, kopie, true, "Dit bestand is intussen ergens anders gewijzigd. Bewaar jouw versie als nieuw bestand, dan raakt er niets kwijt."); $(".error", dlg).textContent = err.message; e.target.disabled = false; }
    };
  }

  return {
    async show(sub) {
      const id = Number(sub) || null;
      if (f && (f.id === id || (id && f.van === id) || (!id && !f.id && !f.van))) return; // je was hier al mee bezig
      if (f && !magWeg()) { history.replaceState(null, "", `#deel/pdf${f.id ?? f.van ? `/${f.id ?? f.van}` : ""}`); return; }
      if (id) await openCloud(id); else { leeg(); await begin(); }
    },
    leave() { if (dlg.open) dlg.close(); schrijven.dicht(); zoekzwart.dicht(); meer.dicht(); },
  };
}

export const onderdeel = { maak, stijl: true };
