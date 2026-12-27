import { fotoAdres } from "/shared/fotoadres.js";
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/**
 * Albums van iemand in een andere cloud, tussen je eigen albums bij Foto's (src/verbonden/albums.ts). De foto's blijven daar staan. Bladeren en
 * bekijken gaan zoals altijd; hier staat wat anders is: ophalen, zelf bewaren, en er foto's in zetten of uit halen.
 */
const PER_KEER = 2, ANDER = (id) => String(id).startsWith("cloud:"), klein = (n) => (n === 1 ? "1 foto" : `${n} foto's`);
/** Het nummer van een album uit een knop: van jezelf een getal, anders zoals het is. */
export const albumNr = (v) => (ANDER(v) ? v : Number(v) || null);
/** Al je albums. `beide`: ook die uit andere clouds; lukt dat niet, dan gewoon de rest. */
export async function haalAlbums(api, beide = true) {
  const [hier, daar] = await Promise.all([api("/api/albums"), beide ? api("/api/verbonden/albums").catch(() => []) : []]);
  return [...hier, ...daar];
}

export function createCloudalbums({ api, esc, photosChanged }) {
  const gezien = new Map(); // de foto's van het album dat open staat
  /** Een bladzijde foto's; `p` = de filters van het scherm. Zoeken, tags en favorieten zijn er alleen voor wat in je eigen cloud staat. */
  async function fotos(album, p) {
    if (["q", "tag", "person", "favorites", "trash"].some((k) => p.has(k))) return [];
    const vraag = new URLSearchParams([...p].filter(([k]) => ["limit", "before", "beforeId", "videos"].includes(k))), haal = async () => { const l = await api(`/api/verbonden/albums/${album.id}/fotos?${vraag}`); for (const f of l) gezien.set(f.id, f); return l; };
    if (!p.has("ids")) { if (!p.has("before")) gezien.clear(); return haal(); }
    vraag.set("limit", "500"); const alle = []; // alleen de nummers, voor "alles kiezen"
    for (;;) { const l = await haal(), f = l.at(-1); alle.push(...l.map((x) => x.id)); if (l.length < 500) return alle; vraag.set("before", f.taken_at); vraag.set("beforeId", f.id); }
  }
  /** Eigen foto's in zo'n album. Een paar per keer: elke foto gaat over internet naar de andere cloud. */
  async function erin(album, ids, stand = () => {}) {
    const nieuw = [];
    for (let i = 0; i < ids.length; i += PER_KEER) { stand(i, ids.length); nieuw.push(...(await api(`/api/verbonden/albums/${album}/fotos`, { method: "POST", body: { photo_ids: ids.slice(i, i + PER_KEER) } })).nieuw); }
    return nieuw;
  }
  const bewaar = (f) => api(`/api/verbonden/fotos/${f.id}/bewaar`, { method: "POST", body: { tijd: f.taken_at, film: !!f.is_video, naam: f.filename, ...(f.description ? { tekst: f.description } : {}) } });
  /** Meer foto's tegelijk bewaren; geeft de tekst voor onderin het scherm. */
  async function bewaarAlle(lijst) {
    let n = 0, er = 0; for (const f of lijst) { (await bewaar(f)).dubbel ? er++ : n++; }
    return [n ? `${klein(n)} bij je eigen foto's gezet.` : "", er ? (er === 1 ? "1 foto had je al." : `${er} foto's had je al.`) : ""].filter(Boolean).join(" ");
  }
  const uit = (f) => api(`/api/verbonden/fotos/${f.id}`, { method: "DELETE" });
  const download = (f) => `${fotoAdres(f.id, "download")}?${new URLSearchParams({ naam: f.is_video ? f.filename : `${f.filename.replace(/\.[^.]*$/, "")}.jpg`, ...(f.is_video ? { film: "1" } : {}) })}`;

  // In de balk boven een foto van een ander, op de plek van de knoppen die daar niet werken.
  const knop = document.createElement("button"); knop.type = "button"; knop.id = "pvBewaar"; knop.className = "ghost icoonknop"; knop.hidden = true; knop.innerHTML = icoon("map-in"); knop.setAttribute("aria-label", "Bij mijn foto's zetten");
  document.querySelector("#pvAlbum").after(knop);
  /** De knoppen en de gegevens bij een geopende foto; `f.van` = van iemand in een andere cloud. */
  const balk = (f) => { knop.hidden = !f.van; if (f.van) for (const id of ["#pvFav", "#pvDelete", "#pvBewerk", "#pvAlbum"]) document.querySelector(id).hidden = true; };
  function onder(f, vak) {
    // Een melding onderin zou achter dit venster vallen; daarom staat het antwoord in de balk.
    const zeg = (t) => { if (vak.dataset.foto === f.id) document.querySelector("#pvInfo").textContent = t; }; vak.dataset.foto = f.id;
    knop.disabled = false; knop.onclick = async () => { knop.disabled = true; try { zeg(await bewaarAlle([f])); } catch (err) { knop.disabled = false; zeg(err.message); } };
    vak.innerHTML = `<p class="foto-over">${[new Date(f.taken_at).toLocaleString("nl-NL", { dateStyle: "long", timeStyle: "short" }), f.description].filter(Boolean).map(esc).join(" · ")}</p><p>${esc(`Van ${f.van}, in een andere cloud.`)}</p>${f.schrijven ? `<p class="row"><button type="button" class="ghost danger" data-uit>${icoon("sluit")}Uit het album halen</button></p><p class="error" role="status"></p>` : ""}`;
    vak.querySelector("[data-uit]")?.addEventListener("click", async (e) => {
      const b = e.currentTarget; if (!confirm(`Deze foto uit het album halen? ${f.van} houdt hem wel bij de eigen foto's.`)) return; b.disabled = true;
      try { await uit(f); document.querySelector("#photoDlg").close(); melding("Uit het album gehaald."); photosChanged(); } catch (err) { b.disabled = false; vak.querySelector(".error").textContent = err.message; }
    });
  }
  return { fotos, bewaarNummers: (ids) => bewaarAlle(ids.flatMap((id) => gezien.get(id) ?? [])), erin, bewaarAlle, balk, onder, download };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createCloudalbums };
