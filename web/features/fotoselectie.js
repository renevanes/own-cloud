import { fotoAdres } from "/shared/fotoadres.js";
import { icoon } from "/shared/iconen.js";
import { albumNr, haalAlbums } from "./cloudalbums.js";
import { melding } from "./melding.js";

/** Zoveel foto's gaan er in één vraag, in één zip en in één mail. */
const PER_KEER = 500, MAX_ZIP = 500, MAX_MAIL = 20;
const aantal = (n) => (n === 1 ? "1 foto" : `${n} foto's`);

/**
 * Meer foto's tegelijk kiezen en er iets mee doen (src/photos/samen.ts). Beginnen kan met de knop, door een foto ingedrukt te houden
 * of met een muis op het rondje; een tik op de maand kiest de hele maand. `fotolijst` is het raster in schermen/fotos.js.
 */
export function createFotoselectie({ api, esc, me, fotolijst }, delen) {
  const balk = document.querySelector("#fotoBalk"), raster = document.querySelector("#photoGrid"), scherm = raster.closest(".tab"), start = document.querySelector("#fotoKies");
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "fotoSelectieDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), gekozen = new Set();
  let actief = false, bezig = false, laatste = null, waar = null;

  const weggegooid = () => fotolijst.filter() === "trash", omgeving = () => delen.omgevingen.open()?.id ?? 0;
  const mag = () => fotolijst.album()?.role !== "read"; // een album dat je alleen mag bekijken
  const fotoVan = (el) => fotolijst.items()[Number(el.dataset.i)];
  function stop() { if (!actief) return; actief = bezig = false; laatste = null; gekozen.clear(); teken(); }
  function begin() { if (!actief) { actief = true; waar = omgeving(); } }

  // ───────── Tekenen ─────────
  /** De foto's van een maand: alles tussen deze kop en de volgende. */
  const vanMaand = (kop) => { const uit = []; for (let el = kop.nextElementSibling; el && el.tagName !== "H3"; el = el.nextElementSibling) if (el.classList.contains("ph")) uit.push(el); return uit; };
  function teken() {
    if (actief && waar !== omgeving()) return stop(); // een andere omgeving: wat je koos staat er niet meer
    if (!actief && !raster.classList.contains("kiest")) return; // er was niets gekozen
    const was = balk.offsetHeight; tekenBalk();
    // De balk komt boven de foto's; stond je verderop, dan blijven ze onder je vinger liggen.
    if (scherm.scrollTop > 80) scherm.scrollTop += balk.offsetHeight - was;
    raster.classList.toggle("kiest", actief);
    const merk = (el, aan, naam) => {
      el.classList.toggle("gekozen", aan);
      if (actief) { el.setAttribute("role", "checkbox"); el.setAttribute("aria-checked", String(aan)); if (naam) { el.setAttribute("aria-label", naam); el.tabIndex = 0; } }
      else if (naam) for (const a of ["role", "aria-checked", "aria-label", "tabindex"]) el.removeAttribute(a);
      else { el.setAttribute("role", "button"); el.removeAttribute("aria-checked"); }
    };
    // Een foto is altijd al een knop met een naam (fotoraster.js); alleen de kop van een maand wordt er een zolang je kiest.
    for (const el of raster.querySelectorAll(".ph")) { const f = fotoVan(el); if (f) merk(el, gekozen.has(f.id)); }
    for (const kop of raster.querySelectorAll("h3")) merk(kop, actief && vanMaand(kop).every((el) => el.classList.contains("gekozen")), kop.textContent);
  }
  function tekenBalk() {
    balk.hidden = !actief; if (!actief) return;
    const knop = (doe, beeld, naam) => `<button type="button" class="ghost" data-doe="${doe}" title="${naam}" aria-label="${naam}" ${!bezig && (gekozen.size || ["alles", "klaar"].includes(doe)) ? "" : "disabled"}>${icoon(beeld)}</button>`;
    balk.innerHTML = `<b role="status">${bezig ? "Bezig…" : gekozen.size || "Kies"}</b>${knop("alles", "taken", "Alles kiezen")}${weggegooid() ? knop("terug", "terugdraai", "Terugzetten")
      : fotolijst.album()?.cloud ? knop("bewaar", "map-in", "Bij mijn foto's zetten") : `${mag() ? knop("album", "map-in", "In een album zetten") : ""}${knop("download", "download", "Downloaden")}${mag() ? knop("weg", "prullenbak", "Verwijderen") : ""}${knop("meer", "puntjes", "Meer")}`}${knop("klaar", "sluit", "Klaar met kiezen")}`;
  }

  // ───────── Kiezen ─────────
  function wissel(el, reeks = false) {
    begin(); const i = Number(el.dataset.i), foto = fotoVan(el), van = reeks && laatste !== null ? fotolijst.items().findIndex((f) => f.id === laatste) : -1;
    if (van >= 0) for (const f of fotolijst.items().slice(Math.min(van, i), Math.max(van, i) + 1)) gekozen.add(f.id);
    else if (!gekozen.delete(foto.id)) gekozen.add(foto.id);
    laatste = foto.id; if (!gekozen.size) return stop();
    teken();
  }
  async function maand(kop) {
    // De onderste maand kan nog verder doorlopen dan wat er al geladen is.
    const laatsteKop = () => raster.querySelector(`h3:nth-last-of-type(1)`) === kop;
    for (let keer = 0; laatsteKop() && !fotolijst.klaar() && keer < 40; ) { const n = fotolijst.items().length; await fotolijst.meer(); if (fotolijst.items().length === n) { keer++; await new Promise((r) => setTimeout(r, 100)); } }
    if (!actief || !kop.isConnected) return;
    const ids = vanMaand(kop).map((el) => fotoVan(el).id), vol = ids.every((id) => gekozen.has(id));
    for (const id of ids) vol ? gekozen.delete(id) : gekozen.add(id);
    teken();
  }
  /** Alles wat bij de filters hoort, ook wat nog niet geladen is. Nog een keer: niets. */
  async function alles() {
    const ids = await fotolijst.nummers(); if (!actief) return;
    const vol = ids.every((id) => gekozen.has(id)); gekozen.clear(); if (!vol) for (const id of ids) gekozen.add(id);
    teken();
  }
  /** Een tik in het raster; false = gewoon de foto openen. */
  function tik(e) {
    if (ingedrukt) { ingedrukt = false; return true; } // het loslaten na lang indrukken
    const el = e.target.closest(".ph"), kop = e.target.closest("h3");
    if (kop && raster.contains(kop) && actief) { void maand(kop); return true; }
    if (!el || !(actief || weggegooid() || e.target.closest(".ph-vink"))) return false;
    if (!bezig) wissel(el, e.shiftKey); return true;
  }

  // Lang indrukken met je vinger.
  let ingedrukt = false, wacht = null, van = null;
  const los = () => { clearTimeout(wacht); wacht = null; };
  raster.addEventListener("pointerdown", (e) => {
    los(); ingedrukt = false; const el = e.target.closest(".ph");
    if (!el || e.pointerType === "mouse" || !e.isPrimary || actief) return;
    van = [e.clientX, e.clientY]; wacht = setTimeout(() => { if (!el.isConnected) return; ingedrukt = true; navigator.vibrate?.(15); wissel(el); }, 450);
  });
  raster.addEventListener("pointermove", (e) => { if (wacht && Math.hypot(e.clientX - van[0], e.clientY - van[1]) > 10) los(); });
  for (const s of ["pointerup", "pointercancel"]) raster.addEventListener(s, los);
  raster.addEventListener("contextmenu", (e) => { if (wacht || ingedrukt) e.preventDefault(); });
  raster.addEventListener("keydown", (e) => { if (actief && [" ", "Enter"].includes(e.key) && e.target.matches("h3[role=checkbox]")) { e.preventDefault(); e.target.click(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && actief && !scherm.hidden && !document.querySelector("dialog[open]")) stop(); });
  start.onclick = () => { if (actief) return stop(); begin(); teken(); };

  // ───────── Doen ─────────
  /** In stukken naar de server. Geeft bij welke foto's er iets veranderde. */
  async function stuur(ids, body) {
    const uit = { gedaan: [], eigen: 0, ander: 0 };
    for (let i = 0; i < ids.length; i += PER_KEER) { const r = await api("/api/photos/samen", { method: "POST", body: { ids: ids.slice(i, i + PER_KEER), ...body } }); uit.gedaan.push(...r.gedaan); uit.eigen += r.eigen; uit.ander += r.ander; }
    return uit;
  }
  async function inAlbum(album, ids) {
    if (typeof album === "string") return delen.cloudalbums.erin(album, ids);
    const nieuw = [];
    for (let i = 0; i < ids.length; i += PER_KEER) nieuw.push(...(await api(`/api/albums/${album}/photos`, { method: "POST", body: { photo_ids: ids.slice(i, i + PER_KEER) } })).nieuw ?? []);
    return nieuw;
  }
  /** Eén handeling: `werk` geeft { tekst, terug }. Gaat het halverwege mis, dan laat het raster zien wat er wel gebeurd is. */
  async function doe(werk) {
    if (bezig) return; bezig = true; teken();
    try {
      const { tekst, terug } = await werk([...gekozen]);
      stop(); melding(tekst, terug && (async () => { await terug(); await fotolijst.opnieuw(); }));
    } catch (err) { melding(err.message); } finally { bezig = false; teken(); }
    await fotolijst.opnieuw();
  }
  const ander = (n) => (n ? " Foto's van een ander bleven zoals ze waren." : "");

  const weg = () => confirm(gekozen.size === 1 ? `Deze foto naar de prullenbak? Daar blijft hij nog ${me()?.prullenbak ?? 30} dagen.` : `${gekozen.size} foto's naar de prullenbak? Daar blijven ze nog ${me()?.prullenbak ?? 30} dagen.`) && doe(async (ids) => {
    const r = await stuur(ids, { weg: true }), { gedaan } = r;
    return { tekst: `${aantal(gedaan.length)} naar de prullenbak.${ander(r.ander)}`, terug: gedaan.length && (() => stuur(gedaan, { weg: false })) };
  });
  const terugzetten = () => doe(async (ids) => { const { gedaan } = await stuur(ids, { weg: false }); return { tekst: `${aantal(gedaan.length)} teruggezet.`, terug: gedaan.length && (() => stuur(gedaan, { weg: true })) }; });
  const favoriet = (aan) => doe(async (ids) => {
    const r = await stuur(ids, { favoriet: aan }), { gedaan } = r, n = aantal(ids.length - r.ander);
    return { tekst: (aan ? `${n} bij je favorieten.` : `${n} uit je favorieten.`) + ander(r.ander), terug: gedaan.length && (() => stuur(gedaan, { favoriet: !aan })) };
  });
  const uitAlbum = (a) => doe(async (ids) => {
    const { gedaan, eigen } = await stuur(ids, { uitAlbum: a.id });
    // Andermans foto kun je niet zelf terugzetten.
    return { tekst: `${aantal(gedaan.length)} uit ${a.name} gehaald.`, terug: gedaan.length && eigen === gedaan.length && (() => inAlbum(a.id, gedaan)) };
  });
  const naarAlbum = (a) => doe(async (ids) => {
    const nieuw = await inAlbum(a.id, ids);
    return { tekst: `${aantal(nieuw.length)} in ${a.name} gezet.${nieuw.length < ids.length ? " De rest stond er al in of is van een ander." : ""}`, terug: !a.cloud && nieuw.length && (() => stuur(nieuw, { uitAlbum: a.id })) };
  });
  const bewaar = () => doe(async (ids) => ({ tekst: await delen.cloudalbums.bewaarNummers(ids) }));
  const tags = (lijst) => doe(async (ids) => {
    const per = []; let r; for (const tag of lijst) { r = await stuur(ids, { tag }); per.push([tag, r.gedaan]); }
    return { tekst: (lijst.length === 1 ? "Tag gegeven." : "Tags gegeven.") + ander(r.ander), terug: per.some(([, g]) => g.length) && (async () => { for (const [tagWeg, g] of per) if (g.length) await stuur(g, { tagWeg }); }) };
  });
  async function datum() {
    const ids = [...gekozen];
    try { const keuze = await delen.fotodatum.kies(ids); if (keuze && actief) await doe(() => delen.fotodatum.wijzig(ids, keuze)); } catch (err) { melding(err.message); }
  }
  function download() {
    if (gekozen.size > MAX_ZIP) return melding(`Je kunt hooguit ${MAX_ZIP} foto's tegelijk downloaden.`);
    const ids = [...gekozen], a = document.createElement("a"); a.href = ids.length === 1 ? `/api/photos/${ids[0]}/download` : `/api/photos/zip?ids=${ids.join(".")}`; a.download = ""; a.click(); stop();
  }
  function mail() {
    const fotos = fotolijst.items().filter((f) => gekozen.has(f.id));
    if (gekozen.size > MAX_MAIL || fotos.length < gekozen.size) return melding(`Je kunt hooguit ${MAX_MAIL} foto's tegelijk mailen. Voor meer kun je een album delen.`);
    stop(); delen.bijlagen.mailFoto(...fotos);
  }

  // ───────── Vensters ─────────
  const kop = (titel) => `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const rij = (id, beeld, tekst) => `<li><button type="button" class="meer-row" data-act="${id}">${icoon(beeld)}<span class="grow">${tekst}</span></button></li>`;
  const voet = (knop) => `<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${knop}</button></div>`;
  function open(html) { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); }
  dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };

  async function kiesAlbum() {
    const rows = (await haalAlbums(api)).filter((a) => a.role !== "read" && a.id !== fotolijst.album()?.id); if (!gekozen.size) return;
    if (!rows.length) return nieuwAlbum();
    open(`${kop("In welk album?")}<ul class="files-acts kies">${rows.map((a) => `<li><button type="button" class="meer-row" data-album="${a.id}"><span class="tegel album">${a.cover_id ? `<img src="${fotoAdres(a.cover_id, "thumb")}" alt="" loading="lazy">` : icoon("foto")}</span><span class="grow">${esc(a.name)}<small>${aantal(a.count)}</small></span></button></li>`).join("")}</ul><div class="row"><span class="grow"></span><button type="button" class="primary" data-nieuw>Nieuw album</button></div>`);
    $("ul").onclick = (e) => { const id = albumNr(e.target.closest("[data-album]")?.dataset.album ?? ""); if (id) { dialog.close(); void naarAlbum(rows.find((a) => a.id === id)); } };
    $("[data-nieuw]").onclick = nieuwAlbum;
  }
  function nieuwAlbum() {
    open(`${kop("Nieuw album")}<form><label>Naam<input name="name" required maxlength="120" autocomplete="off" placeholder="Bijvoorbeeld Zomervakantie"></label>${voet("Maken")}</form>`);
    $("form").onsubmit = async (e) => {
      e.preventDefault();
      try { const a = await api("/api/albums", { method: "POST", body: { name: e.target.elements.name.value.trim() } }); dialog.close(); void naarAlbum(a); } catch (err) { $(".error").textContent = err.message; }
    };
  }
  function geefTags() {
    const bekend = [...document.querySelectorAll("#photoTagFilter option")].map((o) => o.value).filter(Boolean);
    open(`${kop("Tag geven")}<form><label>Tags, met komma's ertussen<input name="tags" required maxlength="500" autocomplete="off" list="fotoTagLijst"></label><datalist id="fotoTagLijst">${bekend.map((t) => `<option value="${esc(t)}"></option>`).join("")}</datalist>${voet("Opslaan")}</form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const lijst = [...new Set(e.target.elements.tags.value.split(",").map((t) => t.trim().slice(0, 120)).filter(Boolean))];
      if (lijst.length) { dialog.close(); void tags(lijst); }
    };
  }
  function meer() {
    const a = fotolijst.album(), eigen = mag(), bekend = fotolijst.items().filter((f) => gekozen.has(f.id)), ster = !bekend.every((f) => f.is_favorite);
    open(`${kop(aantal(gekozen.size))}<ul class="files-acts">${eigen ? rij("favoriet", "ster", ster ? "Favoriet maken" : "Geen favoriet meer") + rij("tag", "label", "Tag geven") + rij("datum", "agenda", "Datum wijzigen") : ""}${rij("mail", "mail", "Mailen")}${eigen && delen.omgevingen.meer() && !(a && (a.role !== "owner" || a.shared)) ? rij("omgeving", "wissel", "Naar een andere omgeving") : ""}${a && eigen ? rij("uit", "sluit", "Uit dit album halen") : ""}</ul>`);
    $("ul").onclick = (e) => {
      const wat = e.target.closest("[data-act]")?.dataset.act; if (!wat) return;
      if (wat === "tag") return geefTags();
      dialog.close();
      if (wat === "favoriet") void favoriet(ster); else if (wat === "mail") mail(); else if (wat === "uit") void uitAlbum(a); else if (wat === "datum") void datum();
      else if (gekozen.size > 5000) melding("Je kunt hier hooguit 5000 foto's tegelijk verplaatsen. Meer kan bij Instellingen, Omgevingen, Verplaatsen.");
      else delen.omgevingen.kiesVoor("foto", [...gekozen], aantal(gekozen.size), 0, () => { stop(); void fotolijst.opnieuw(); });
    };
  }

  balk.onclick = (e) => {
    const wat = e.target.closest("[data-doe]")?.dataset.doe; if (!wat) return;
    const werk = { klaar: stop, alles, bewaar, album: kiesAlbum, download, weg, terug: terugzetten, meer }[wat];
    Promise.resolve(werk()).catch((err) => melding(err.message));
  };
  return { teken, tik, stop };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotoselectie };
