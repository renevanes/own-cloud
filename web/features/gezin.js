import { fotoAdres } from "/shared/fotoadres.js";
import { icoon } from "/shared/iconen.js";
import { albumNr, haalAlbums } from "./cloudalbums.js";
import { createDelen, createMensen } from "./delen.js";
import { createVolgen } from "./volgen.js";
import { createBoeken } from "./boeken.js";

export const KLEUREN = [["#3f6f4a", "Groen"], ["#2f6db3", "Blauw"], ["#a73528", "Rood"], ["#8a5a00", "Oker"], ["#7a4fa3", "Paars"], ["#b0406f", "Roze"], ["#1f7a7a", "Zeegroen"], ["#5b6470", "Grijs"]];
const PER_PAGINA = 60;

/**
 * Agenda's en albums beheren en delen met mensen in dezelfde cloud (src/sharing.ts).
 * `reloadShared` haalt agenda's en albums opnieuw op, `photosChanged` tekent de foto's opnieuw en `openAlbum(id)` opent een album.
 * `aangenomen(soort)` ververst het scherm waar de uitnodiging stond.
 */
export function createGezin({ api, esc, me, cloudalbums, omgevingen, reloadShared, openAlbum, photosChanged, aangenomen, afdruk }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "gezinDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s);
  function open(html) {
    dialog.innerHTML = html; if (!dialog.open) dialog.showModal();
    dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  }
  const head = (title, sub = "") => `<div class="row"><h3 class="grow">${esc(title)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>${sub ? `<p class="muted">${esc(sub)}</p>` : ""}`;
  const act = (id, icon, label, cls = "") => `<li><button type="button" class="meer-row ${cls}" data-act="${id}">${icoon(icon)}<span class="grow">${label}</span></button></li>`;
  const fault = '<p class="error" role="alert"></p>';
  const failed = (err) => { const p = $(".error"); if (p) p.textContent = err.message; };
  /** Eén handeling; een fout komt in het venster te staan. */
  const attempt = async (work) => { try { await work(); } catch (err) { failed(err); } };
  const people = createMensen({ api, esc, me, dialog, open, changed: () => reloadShared().catch(() => {}) });
  const share = createDelen({ api, esc, me, dialog, open, changed: () => reloadShared().catch(() => {}) });
  const from = (r) => (r.cloud ? r.fout || (r.role === "read" ? `Van ${r.ownerName}, in een andere cloud, alleen bekijken` : `Van ${r.ownerName}, in een andere cloud`) : r.volgt && !r.ownerName ? (r.volgt.fout ? "Bijwerken lukt niet" : "Wordt vanzelf bijgehouden") : r.role === "owner" ? (r.shared ? "Gedeeld" : "") : `Van ${r.ownerName ?? "iemand anders"}${r.role === "read" ? ", alleen bekijken" : ""}`);

  const volgen = createVolgen({ api, esc, open, head, act, fault, attempt, $, klaar: async (lijst = true) => { await reloadShared(); if (lijst) await calendars(); } });

  const boeken = createBoeken({ api, esc, me, open, head, act, fault, attempt, $, terug: () => calendars().catch(failed) });

  // ───────── Uitnodigingen ─────────

  let invites = [];
  const boxes = { calendar: ["#calInvites", "de agenda"], album: ["#photoInvites", "het album"], tasklist: ["#taskInvites", "de takenlijst"], note: ["#noteInvites", "de notitie"], addressbook: ["#contactInvites", "het adresboek"], wiki: ["#wikiInvites", "de wikiruimte"] };
  /** Openstaande uitnodigingen ophalen en boven de agenda en de foto's tonen. */
  async function refresh() {
    const all = await api("/api/sharing").catch(() => null); if (!all || !me()) return;
    invites = all.filter((s) => s.member_id === me().id && s.status === "invited");
    for (const [kind, [box, what]] of Object.entries(boxes)) {
      const el = document.querySelector(box), mine = invites.filter((s) => s.kind === kind); if (!el) continue; // een app uit de winkel is er pas als je hem opent
      el.innerHTML = mine.map((s) => `<div class="uitnodig-balk"><span class="grow"><b>${esc(s.owner)}</b> wil ${what} <b>${esc(s.name)}</b> met je delen.</span><span><button type="button" class="ghost" data-nee="${esc(s.id)}">Nee</button><button type="button" class="primary" data-ja="${esc(s.id)}">Aannemen</button></span></div>`).join("");
      el.onclick = async (e) => {
        const b = e.target.closest("[data-ja],[data-nee]"); if (!b) return;
        b.disabled = true;
        try { await api(`/api/sharing/${b.dataset.ja ?? b.dataset.nee}/respond`, { method: "POST", body: { accept: !!b.dataset.ja } }); await reloadShared(); await aangenomen(kind); }
        catch (err) { b.closest(".uitnodig-balk").querySelector(".grow").textContent = err.message; }
      };
    }
  }

  // ───────── Agenda's ─────────

  // Welke agenda's je even niet wilt zien; geldt alleen op dit toestel.
  const hiddenKey = () => `eigen-agenda-verborgen:${me()?.id}`;
  const readHidden = () => { try { return new Set(JSON.parse(localStorage.getItem(hiddenKey())) ?? []); } catch { return new Set(); } };
  const hidden = (id) => readHidden().has(id) || !omgevingen().hoort("agenda", id); // ook wat niet in de open omgeving hoort
  function setHidden(id, off) {
    const all = readHidden(); off ? all.add(id) : all.delete(id);
    try { localStorage.setItem(hiddenKey(), JSON.stringify([...all])); } catch { /* geen opslag: dan niet onthouden */ }
  }

  async function calendars() {
    const all = await api("/api/calendars"), rows = [...all.filter((c) => c.role === "owner"), ...all.filter((c) => c.role !== "owner" && !c.ownerName), ...all.filter((c) => c.ownerName)];
    open(`${head("Agenda's", "Haal een vinkje weg om een agenda op dit apparaat even niet te zien.")}<ul class="files-acts kies">${rows.filter((c) => omgevingen().hoort("agenda", c.id)).map((c) => `<li class="deel-rij"><label class="check grow agenda-keuze"><input type="checkbox" data-toon="${c.id}" ${hidden(c.id) ? "" : "checked"}><i style="background:${esc(c.color)}"></i><span><b>${esc(c.name)}</b>${from(c) ? `<small>${esc(from(c))}</small>` : ""}</span></label><button type="button" class="ghost icoonknop" data-meer="${c.id}" aria-label="Meer over ${esc(c.name)}">${icoon("puntjes")}</button></li>`).join("")}</ul>${fault}
      <div class="row"><button type="button" class="link" data-boeken>Anderen een moment laten kiezen</button><button type="button" class="link" data-afdruk>Afdrukken</button></div><div class="row"><span class="grow"></span><button type="button" class="ghost" data-volgen>Agenda volgen</button><button type="button" class="primary" data-nieuw>Nieuwe agenda</button></div>`);
    $("[data-afdruk]").onclick = () => { dialog.close(); afdruk(); };
    $("[data-boeken]").onclick = () => attempt(() => boeken.start());
    $("[data-volgen]").onclick = () => volgen.kies(rows);
    $("ul").onchange = async (e) => {
      setHidden(Number(e.target.dataset.toon), !e.target.checked); reloadShared().catch(failed); };
    $("ul").onclick = (e) => { const id = e.target.closest("[data-meer]")?.dataset.meer; if (id) calendar(rows.find((c) => c.id === Number(id)), rows); };
    $("[data-nieuw]").onclick = () => calendarForm();
  }

  function calendar(c, rows) {
    const volgt = !c.ownerName && c.volgt, own = c.role === "owner" || !!volgt, last = !volgt && rows.filter((r) => r.role === "owner").length < 2;
    open(`${head(c.name, volgt ? "" : from(c))}${volgt ? volgen.stand(volgt) : ""}<ul class="files-acts">${omgevingen().meer() ? act("omgeving", "wissel", `Omgeving: ${esc(omgevingen().van("agenda", c.id).naam)}`) : ""}${volgt ? act("nu", "ververs", "Nu bijwerken") : ""}${own ? act("share", "delen", "Delen") + act("edit", "palet", "Naam en kleur") + (last ? "" : volgt ? act("remove", "sluit", "Niet meer volgen", "danger") : act("remove", "prullenbak", "Verwijderen", "danger")) : c.beheer ? act("share", "delen", "Delen") : c.shareId ? act("leave", "sluit", "Niet meer met mij delen", "danger") : ""}</ul>${fault}`);
    $("ul").onclick = (e) => {
      const a = e.target.closest("[data-act]")?.dataset.act; if (!a) return;
      if (a === "share") return attempt(() => people({ kind: "calendar", id: c.id, naam: c.name }));
      // Is het venster intussen dicht, dan springt het niet weer open.
      if (a === "nu") return attempt(async () => { const lijst = $("ul"); await volgen.nu(c); const all = await api("/api/calendars"); if (dialog.open && lijst.isConnected) calendar(all.find((x) => x.id === c.id), all); });
      if (a === "edit") return calendarForm(c);
      if (a === "omgeving") { dialog.close(); return omgevingen().kiesVoor("agenda", c.id, c.name); }
      if (a === "leave") return attempt(async () => { await api(`/api/sharing/${c.shareId}`, { method: "DELETE" }); await reloadShared(); await calendars(); });
      if (confirm(volgt ? `De agenda ${c.name} niet meer volgen?` : `De agenda ${c.name} met alle afspraken erin verwijderen?${c.shared ? "\n\nOok de mensen met wie je hem deelt, zijn hem dan kwijt." : ""}`)) attempt(async () => { await api(`/api/calendars/${c.id}`, { method: "DELETE" }); await reloadShared(); await calendars(); });
    };
  }

  function calendarForm(c) {
    const color = c?.color?.toLowerCase() ?? KLEUREN[1][0], known = KLEUREN.some(([k]) => k === color);
    open(`${head(c ? "Naam en kleur" : "Nieuwe agenda")}<form><label>Naam<input name="name" required maxlength="120" autocomplete="off" value="${esc(c?.name ?? "")}" placeholder="Bijvoorbeeld Gezin"></label>
      <fieldset class="kleuren"><legend>Kleur</legend>${(known ? KLEUREN : [[color, "Huidige kleur"], ...KLEUREN]).map(([k, n]) => `<label title="${n}"><input type="radio" name="color" value="${esc(k)}" aria-label="${n}" ${k === color ? "checked" : ""}><i style="background:${esc(k)}"></i></label>`).join("")}</fieldset>${fault}
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${c ? "Opslaan" : "Maken"}</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements;
      attempt(async () => { await api(c ? `/api/calendars/${c.id}` : "/api/calendars", { method: c ? "PATCH" : "POST", body: { name: f.name.value.trim(), color: f.color.value } }); await reloadShared(); await calendars(); });
    };
  }

  // ───────── Albums ─────────

  // Vooraan in de rij met filters: op de telefoon staat de rest buiten beeld.
  document.querySelector(".photo-filters").prepend(document.querySelector("#albumButton"));

  const photos = (n) => `${n} ${n === 1 ? "foto" : "foto's"}`;
  const cover = (a) => `<span class="tegel album">${a.cover_id ? `<img src="${fotoAdres(a.cover_id, "thumb")}" alt="" loading="lazy">` : icoon("foto")}</span>`;
  async function albums() {
    const rows = await haalAlbums(api);
    open(`${head("Albums")}<ul class="files-acts kies"><li><button type="button" class="meer-row" data-album=""><span class="tegel album">${icoon("foto")}</span><span class="grow">Al je foto's</span></button></li>${rows.map((a) => `<li><button type="button" class="meer-row" data-album="${a.id}">${cover(a)}<span class="grow">${omgevingen().stipVan(a.omgeving)}${esc(a.name)}<small>${[photos(a.count), from(a)].filter(Boolean).map(esc).join(" · ")}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>${fault}
      <div class="row"><span class="grow"></span><button type="button" class="primary" data-nieuw>Nieuw album</button></div>`);
    $("ul").onclick = (e) => { const b = e.target.closest("[data-album]"); if (!b) return; dialog.close(); openAlbum(albumNr(b.dataset.album)); };
    $("[data-nieuw]").onclick = () => albumForm();
  }

  function albumForm(a, done) {
    open(`${head(a ? "Naam wijzigen" : "Nieuw album")}<form><label>Naam<input name="name" required maxlength="120" autocomplete="off" value="${esc(a?.name ?? "")}" placeholder="Bijvoorbeeld Zomervakantie"></label>${fault}<div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${a ? "Opslaan" : "Maken"}</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const name = e.target.elements.name.value.trim();
      attempt(async () => {
        const made = await api(a ? `/api/albums/${a.id}` : "/api/albums", { method: a ? "PATCH" : "POST", body: { name } });
        await reloadShared();
        if (done) return done(made);
        dialog.close(); if (!a) openAlbum(made.id);
      });
    };
  }

  /** De drie puntjes bij een geopend album. */
  function album(a) {
    open(`${head(a.name, from(a))}<ul class="files-acts">${a.cloud ? omgevingen().regel("elders", a.shareId.slice(6), a.omgeving) : omgevingen().regel("album", a.id, a.omgeving)}${a.role === "owner" ? act("share", "delen", "Delen") + act("rename", "schrijf", "Naam wijzigen") + act("remove", "prullenbak", "Album verwijderen", "danger") : a.beheer ? act("share", "delen", "Delen") : a.shareId ? act("leave", "sluit", "Niet meer met mij delen", "danger") : ""}</ul>${fault}`);
    $("ul").onclick = (e) => {
      const b = e.target.closest("[data-act]")?.dataset.act; if (!b) return;
      if (b === "share") return shareAlbum(a);
      if (b === "omgeving") { dialog.close(); return omgevingen().kiesVoor(a.cloud ? "elders" : "album", a.cloud ? a.shareId.slice(6) : a.id, a.name, a.omgeving, () => photosChanged()); }
      if (b === "rename") return albumForm(a);
      if (b === "leave" && !confirm(`${a.name} verdwijnt bij jou.${a.cloud ? ` ${a.ownerName} houdt het gewoon.` : a.role === "write" ? " Foto's die jij erin zette, gaan er ook uit; ze blijven wel in je eigen foto's." : ""} Doorgaan?`)) return;
      if (b === "remove" && !confirm(`Het album ${a.name} verwijderen? De foto's zelf blijven bewaard.`)) return;
      attempt(async () => { await api(b === "leave" ? `/api/sharing/${a.shareId}` : `/api/albums/${a.id}`, { method: "DELETE" }); dialog.close(); await reloadShared(); });
    };
  }
  const shareAlbum = (a) => share({ id: a.id, naam: a.name, soort: "album", van: a.role === "owner" ? null : a.ownerName });

  /** Eigen foto's aantikken en samen in een album zetten. */
  async function pick(a) {
    const chosen = new Set(); let last = null;
    open(`${head(`Foto's in ${a.name}`)}<div class="kies-fotos" role="group" aria-label="Kies foto's"></div><p class="muted" data-leeg hidden>Je hebt nog geen foto's om te kiezen.</p>${fault}<div class="row"><button type="button" class="ghost" data-ouder hidden>Oudere foto's</button><span class="grow"></span><button type="button" class="primary" data-klaar disabled>Toevoegen</button></div>`);
    const grid = $(".kies-fotos"), ready = $("[data-klaar]"), older = $("[data-ouder]");
    const more = async () => {
      const rows = await api("/api/photos?" + new URLSearchParams({ limit: PER_PAGINA, ...(last ? { before: last.taken_at, beforeId: last.id } : {}) }));
      last = rows.at(-1) ?? last; older.hidden = rows.length < PER_PAGINA; $("[data-leeg]").hidden = !!last;
      grid.insertAdjacentHTML("beforeend", rows.map((p) => `<button type="button" data-foto="${p.id}" aria-pressed="false" aria-label="${esc(p.filename)}">${p.has_thumb ? `<img src="/api/photos/${p.id}/thumb" alt="" loading="lazy">` : `<small>${esc(p.filename)}</small>`}<i>${icoon("vink")}</i></button>`).join(""));
    };
    grid.onclick = (e) => {
      const b = e.target.closest("[data-foto]"); if (!b) return;
      const id = Number(b.dataset.foto), on = !chosen.has(id);
      on ? chosen.add(id) : chosen.delete(id); b.setAttribute("aria-pressed", String(on));
      ready.disabled = !chosen.size; ready.textContent = chosen.size ? `${photos(chosen.size)} toevoegen` : "Toevoegen";
    };
    older.onclick = () => attempt(more);
    ready.onclick = () => attempt(async () => {
      const ids = [...chosen]; ready.disabled = true;
      try { if (a.cloud) await cloudalbums().erin(a.id, ids, (n) => { ready.textContent = `${n} van ${ids.length}`; }); else for (let i = 0; i < ids.length; i += 500) await api(`/api/albums/${a.id}/photos`, { method: "POST", body: { photo_ids: ids.slice(i, i + 500) } }); } finally { ready.disabled = false; }
      dialog.close(); await reloadShared(); photosChanged();
    });
    await attempt(more);
  }

  /** Bij één foto: in welke albums staat hij. `now` is het album dat open staat. */
  async function photo(p, now = null) {
    const [rows, detail] = await Promise.all([api("/api/albums"), api(`/api/photos/${p.id}`)]);
    const inside = new Set(detail.albums.map((x) => x.id));
    // Andermans foto kun je niet in een ander album zetten; wel uit een album halen waarin je samen wijzigt.
    const list = rows.filter((a) => a.role !== "read" && (detail.own || inside.has(a.id)));
    open(`${head("In welk album?")}<ul class="files-acts kies">${list.map((a) => `<li><label class="check album-keuze"><input type="checkbox" data-album="${a.id}" ${inside.has(a.id) ? "checked" : ""}><span><b>${esc(a.name)}</b>${from(a) ? `<small>${esc(from(a))}</small>` : ""}</span></label></li>`).join("") || '<li class="muted">Je hebt nog geen album.</li>'}</ul>${fault}
      <div class="row">${detail.own ? '<button type="button" class="ghost" data-nieuw>Nieuw album</button>' : ""}${detail.own && omgevingen().meer() ? '<button type="button" class="ghost" data-omgeving data-geen-icoon>Omgeving</button>' : ""}<span class="grow"></span><button type="button" class="primary" data-close>Klaar</button></div>`);
    $("[data-omgeving]")?.addEventListener("click", () => { dialog.close(); omgevingen().kiesVoor("foto", p.id, "Deze foto", detail.omgeving, () => photosChanged()); });
    const put = (id, on) => (on ? api(`/api/albums/${id}/photos`, { method: "POST", body: { photo_ids: [p.id] } }) : api(`/api/albums/${id}/photos/${p.id}`, { method: "DELETE" }));
    $("ul").onchange = (e) => attempt(async () => {
      const id = Number(e.target.dataset.album), on = e.target.checked;
      try { await put(id, on); } catch (err) { e.target.checked = !on; throw err; }
      await reloadShared(); if (id === now) photosChanged();
    });
    $("[data-nieuw]")?.addEventListener("click", () => albumForm(null, async (made) => { await put(made.id, true); await reloadShared(); await photo(p, now); }));
  }

  const show = (work) => () => work().catch((err) => { open(`${head("Dat lukte niet")}${fault}`); failed(err); });
  return { refresh, hidden, verborgen: () => [...readHidden()], from, deel: (wat) => show(() => people(wat))(), invites: () => invites.length, calendars: show(calendars), albums: show(albums), album, shareAlbum, pick: (a) => show(() => pick(a))(), photo: (p, now) => show(() => photo(p, now))() };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createGezin({ ...c, cloudalbums: () => delen.cloudalbums, omgevingen: () => delen.omgevingen, afdruk: () => delen.agendaafdruk.kies(), aangenomen: async (soort) => { await ({ tasklist: delen.taken, note: delen.notities, addressbook: delen.contacts, wiki: delen.uitbreidingen })[soort]?.ververs(); } }) };
