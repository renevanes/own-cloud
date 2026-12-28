/** Foto's: het raster, albums en een foto bekijken. */
import { icoon } from "/shared/iconen.js";
import { metToetsen } from "/shared/lijsttoetsen.js";
import { maakWeergavekiezer } from "/shared/weergavekiezer.js";
import { weergaveVan } from "/shared/weergavevan.js";
import { phoneScreen } from "../features/fold.js";
import { haalAlbums } from "../features/cloudalbums.js";
import { tekenRaster, volgVorm } from "../features/fotoraster.js";
import { ernaast, knijpen, WEERGAVEN } from "../features/fotoweergave.js";
import { veegVlak } from "../features/gebaren.js";
import { $, api, esc, fmtFull } from "./basis.js";
import { me } from "./inloggen.js";
import { features } from "./onderdelen.js";
import { loaded } from "./tabs.js";

// lijst = waar je doorheen bladert: het raster zelf (items) of de zoekresultaten.
export const ph = { items: [], lijst: [], done: false, loading: false, filter: "", album: null, index: -1 }; // album: het geopende album (rij uit /api/albums), of null

let fotoBeurt = 0, straks, kiezer;
const beeld = weergaveVan({ id: "fotos", weergaven: WEERGAVEN, standaard: "maanden", vast: () => features.fotogedrag.weergave() });
/** Zoveel foto's per keer: bij Jaren zijn ze klein en passen er meer op je scherm. */
const perKeer = () => (beeld.nu() === "jaren" ? 400 : 150);
/** Een bladzijde foto's met de filters die nu gekozen zijn, na de foto `last`. */
export function haalFotos(last, limit = perKeer(), extra = {}) {
  const p = new URLSearchParams({ limit: String(limit), ...extra });
  if (features.photos.search()) p.set("q", features.photos.search());
  if (features.photos.tag()) p.set("tag", features.photos.tag());
  if (features.photos.person?.()) p.set("person", features.photos.person());
  if (ph.filter) p.set(ph.filter, "1");
  if (ph.album) p.set("album", ph.album.id);
  if (last) { p.set("before", last.taken_at); p.set("beforeId", last.id); }
  return ph.album?.cloud ? features.cloudalbums.fotos(ph.album, p) : api("/api/photos?" + p);
}
const tekenFotos = (vanaf = 0) => { kiezer.toon(beeld.nu()); tekenRaster($("#photoGrid"), ph.items, { ...features.fotogedrag.alles(), vorm: beeld.nu(), vanaf, esc, stip: features.omgevingen.stipVan, leeg: ph.filter === "trash" ? "De prullenbak is leeg." : ph.album && !ph.filter && !features.photos.search() ? "Dit album is nog leeg." : features.photos.search() ? "Niets gevonden." : "Nog geen foto's. Upload er een paar of importeer je Google Foto's." }); features.fotoselectie.teken(); };

/** Een andere weergave: wat er al is blijft staan, en je blijft kijken waar je was. */
function andersBekijken(w) { if (!w || w === beeld.nu()) return; beeld.kies(w); tekenFotos(); if (!ph.done && onderInBeeld()) loadPhotos().catch(() => {}); }
/** Iets gewijzigd bij Hoe Foto's werkt. */
export function fotoKeuze(w) { if ("weergave" in w) beeld.opnieuw(); if (loaded.fotos && !ph.loading) tekenFotos(); }

export async function loadPhotos(reset = false) {
  if (!reset && (ph.loading || ph.done)) return;
  const beurt = ++fotoBeurt; let gelukt = false;
  ph.loading = true; clearTimeout(straks);
  if (reset) { features.fotoselectie.stop(); ph.items = []; ph.done = false; $("#photoGrid").innerHTML = ""; }
  try {
    const vraag = perKeer(), rows = await haalFotos(ph.items.at(-1), vraag);
    if (beurt !== fotoBeurt) return; // intussen een ander filter gekozen
    ph.done = rows.length < vraag;
    const vanaf = ph.items.length; ph.items.push(...rows);
    tekenFotos(vanaf); gelukt = true;
  } catch (err) {
    if (beurt === fotoBeurt && !ph.items.length) $("#photoGrid").innerHTML = `<p class="muted">${esc(err.message)}</p>`;
  } finally { if (beurt === fotoBeurt) ph.loading = false; }
  // De wachter onderaan het raster (initPhotos) meldt alleen een verandering. Staat het einde nog steeds in beeld, zoals op een groot scherm, of viel de verbinding weg, dan gaan we hier zelf verder.
  if (beurt === fotoBeurt) straks = setTimeout(() => { if (!ph.done && onderInBeeld()) loadPhotos().catch(() => {}); }, gelukt ? 0 : 5000);
}
/** Staat het einde van het raster (bijna) in beeld? */
const onderInBeeld = () => { const tab = $("#tab-fotos"); return !tab.hidden && $("#photoSentinel").getBoundingClientRect().top < tab.getBoundingClientRect().bottom + 800; };

/** Stil bijwerken: nieuwe foto's komen erbij en je blijft staan waar je was. false = er kwam iets tussen, straks nog eens. */
export async function verversFotos() {
  if (!loaded.fotos) return;
  if (ph.loading) return false;
  const beurt = fotoBeurt, aantal = Math.max(150, ph.items.length), rows = [];
  await features.gezin.refresh();
  if (ph.album) fillAlbums(await haalAlbums(api));
  features.photos.tags(); void features.herinneringen.ververs();
  let done = false;
  while (!done && rows.length < aantal) {
    if (beurt !== fotoBeurt) return false;
    const vraag = Math.min(500, aantal - rows.length), deel = await haalFotos(rows.at(-1), vraag);
    rows.push(...deel); done = deel.length < vraag;
  }
  if (beurt !== fotoBeurt) return false;
  ph.items = rows; ph.done = done;
  tekenFotos();
}

export function showPhoto(i) {
  if (i < 0 || i >= ph.lijst.length) return;
  ph.index = i;
  const p = ph.lijst[i];
  features.fotokijker.toon(ph.lijst, i);
  features.photos.annotate(p);
  $("#pvBewerk").hidden = !!p.is_video;
  $("#pvAlbum").hidden = ph.lijst === ph.items && ph.album?.role === "read";
  features.cloudalbums.balk(p);
  $("#pvInfo").textContent = (phoneScreen() ? [new Date(p.taken_at).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }), p.description] : [fmtFull(p.taken_at), p.camera, p.description]).filter(Boolean).join(" · ");
  $("#pvFav").innerHTML = icoon("ster", p.is_favorite ? "vol ster" : "");
  $("#pvDownload").href = p.van ? features.cloudalbums.download(p) : `/api/photos/${p.id}/download`;
  if (!$("#photoDlg").open) $("#photoDlg").showModal();
  if (ph.lijst === ph.items && i > ph.items.length - 10) loadPhotos();
}

/** De albums zijn (opnieuw) opgehaald: het geopende album bijwerken, of sluiten als het weg is of niet meer gedeeld wordt. */
export function fillAlbums(rows) {
  if (!ph.album) return;
  ph.album = rows.find((a) => a.id === ph.album.id) ?? null;
  drawAlbum();
  if (!ph.album) loadPhotos(true);
}
export async function showAlbum(id) {
  ph.album = id ? (await haalAlbums(api).catch(() => [])).find((a) => a.id === id) ?? null : null;
  $("#uploadStatus").textContent = "";
  drawAlbum(); loadPhotos(true);
}
/** De balk boven een geopend album: terug, naam, foto's erbij zetten, delen en meer. */
function drawAlbum() {
  const a = ph.album, bar = $("#albumBar");
  bar.hidden = !a; $("#photoUpload").hidden = a?.role === "read";
  if (!a) { bar.innerHTML = ""; return; }
  const sub = features.gezin.from(a);
  bar.innerHTML = `<button type="button" class="ghost icoonknop" data-album="terug" aria-label="Terug naar al je foto's">${icoon("links")}</button><h2>${esc(a.name)}${sub ? `<small>${esc(sub)}</small>` : ""}</h2>
    ${a.role === "read" ? "" : `<button type="button" class="ghost" data-album="erbij" aria-label="Foto's toevoegen">${icoon("plus")}<span>Foto's toevoegen</span></button>`}
    ${a.role === "owner" ? `<button type="button" class="ghost" data-album="delen" aria-label="Album delen">${icoon("delen")}<span>Delen</span></button>` : ""}<button type="button" class="ghost icoonknop" data-album="meer" aria-label="Meer">${icoon("puntjes")}</button>`;
}

async function uploadFiles(files) {
  const list = [...files], album = ph.album;
  if (album?.role === "read") return; // slepen naar een album dat je alleen mag bekijken
  let done = 0, added = 0, dup = 0, wacht = 0; const naar = "/api/photos/upload" + (album && !album.cloud ? `?album=${album.id}` : ""), ids = [], later = features.offline.files;
  for (let i = 0; i < list.length; i += 5) {
    const fd = new FormData();
    for (const f of list.slice(i, i + 5)) { fd.append("lastModified", String(f.lastModified)); fd.append("file", f, f.name); }
    let res = null; try { if (!await later.weg()) res = await api(naar, { method: "POST", body: fd }); } catch (err) { if (err.status && err.status < 502) throw err; if (!(await features.offline.wachtAan())) throw err; }
    if (!res) { res = []; for (const f of list.slice(i, i + 5)) { if (!await later.wachten(f, naar)) throw new Error("De verbinding viel weg. Kies de foto's opnieuw."); wacht++; } }
    for (const r of res) { done++; if (r.duplicate) dup++; else if (r.id) added++; if (r.id) ids.push(r.id); }
    $("#uploadStatus").textContent = `Uploaden… ${done}/${list.length}`;
  }
  if (album?.cloud && ids.length) await features.cloudalbums.erin(album.id, ids, (n) => { $("#uploadStatus").textContent = `Naar ${album.ownerName}… ${n}/${ids.length}`; });
  $("#uploadStatus").textContent = wacht ? (wacht === 1 ? "Eén foto gaat naar je cloud zodra er verbinding is." : `${wacht} foto's gaan naar je cloud zodra er verbinding is.`) : `${added} toegevoegd${dup ? `, ${dup} stond er al` : ""}`;
  // Is er net iets anders aan het laden, dan haalt dat de nieuwe foto's misschien nog niet op: alles opnieuw.
  if (await verversFotos().catch(() => false) === false) loadPhotos(true);
}

export async function initPhotos() {
  features.photos.tags(); features.photos.onSearch(() => loadPhotos(true)); void features.herinneringen.ververs();
  features.gezin.refresh();
  $("#photoFilter").onchange = (e) => { ph.filter = e.target.value; loadPhotos(true); };
  $("#albumButton").onclick = features.gezin.albums;
  $("#albumBar").onclick = (e) => {
    const b = e.target.closest("[data-album]")?.dataset.album; if (!b) return;
    if (b === "terug") showAlbum(null); else if (b === "erbij") features.gezin.pick(ph.album); else if (b === "delen") features.gezin.shareAlbum(ph.album); else features.gezin.album(ph.album);
  };
  $("#uploadInput").onchange = (e) => uploadFiles(e.target.files);
  volgVorm($("#photoGrid")); metToetsen($("#photoGrid"), ".ph"); knijpen($("#photoGrid"), (stap) => andersBekijken(ernaast(beeld.nu(), stap)));
  $("#fotoWeergave").onclick = () => kiezer.kies(beeld.nu(), andersBekijken);
  $("#photoGrid").onclick = (e) => { const t = e.target.closest(".ph"); if (features.fotoselectie.tik(e)) return; if (t) { ph.lijst = ph.items; showPhoto(Number(t.dataset.i)); } };
  new IntersectionObserver((en) => { if (en[0].isIntersecting) loadPhotos(); }, { root: $("#tab-fotos"), rootMargin: "800px" }).observe($("#photoSentinel"));
  // Slepen & neerzetten
  $("#tab-fotos").addEventListener("dragover", (e) => e.preventDefault());
  $("#tab-fotos").addEventListener("drop", (e) => { e.preventDefault(); uploadFiles(e.dataTransfer.files); });
  loadPhotos(true);
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startFotos() {
  kiezer = maakWeergavekiezer({ knop: $("#fotoWeergave"), id: "fotoWeergaveDlg", weergaven: WEERGAVEN, meer: { href: "#instellingen/fotogedrag", tekst: "Instellingen van Foto's" } }); kiezer.toon("maanden");
  // De knoppen van het fotovenster: ook nodig als je een foto opent vanuit zoeken.
  $("#pvPrev").onclick = () => showPhoto(ph.index - 1);
  $("#pvNext").onclick = () => showPhoto(ph.index + 1);
  $("#pvClose").onclick = () => $("#photoDlg").close();
  $("#pvFav").onclick = async () => { const p = ph.lijst[ph.index]; const aan = !p.is_favorite; await api("/api/photos/" + p.id, { method: "PATCH", body: { is_favorite: aan } }); p.is_favorite = aan ? 1 : 0; if ($("#photoDlg").open) showPhoto(ph.index); }; // intussen gesloten? Dan niet weer open
  $("#pvBewerk").onclick = () => features.fotobewerken.open(ph.lijst[ph.index], (nieuw) => { if (nieuw) { $("#photoDlg").close(); return loadPhotos(true); } showPhoto(ph.index); tekenFotos(); });
  $("#pvAlbum").onclick = () => features.gezin.photo(ph.lijst[ph.index], ph.lijst === ph.items ? ph.album?.id : null);
  $("#pvDelete").onclick = async () => {
    if (!confirm(`Deze foto naar de prullenbak? Daar blijft hij nog ${me.prullenbak ?? 30} dagen.`)) return;
    const p = ph.lijst[ph.index];
    await api("/api/photos/" + p.id, { method: "DELETE" });
    $("#photoDlg").close();
    if (await verversFotos().catch(() => false) === false) loadPhotos(true);
    if (!$("#tab-zoeken").hidden) features.zoeken.show();
  };
  document.addEventListener("keydown", (e) => {
    if (!$("#photoDlg").open || e.target.closest?.("input, textarea, select, video")) return; // pijltjes in een tekstveld horen bij de tekst
    if (e.key === "ArrowLeft") showPhoto(ph.index - 1);
    if (e.key === "ArrowRight") showPhoto(ph.index + 1);
  });
  veegVlak($("#pvMedia"), { links: () => showPhoto(ph.index + 1), rechts: () => showPhoto(ph.index - 1), omlaag: () => $("#pvClose").click() });
  $("#photoDlg").addEventListener("close", () => { $("#pvMedia").innerHTML = ""; }); // ook met de terugknop: een filmpje speelt niet door
}
