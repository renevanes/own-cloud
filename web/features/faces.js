// Personen in je foto's: gezichtsherkenning op je eigen cloud, alleen als je die zelf aanzet.
import { icoon } from "/shared/iconen.js";
import { foldSections, phoneScreen } from "./fold.js";
export function createFaces({ api, esc, head, onFilter }) {
  const button = document.createElement("button"); button.className = "ghost"; button.innerHTML = `${icoon("personen")}Personen`; button.id = "facesButton";
  const filter = document.createElement("select"); filter.id = "photoPersonFilter"; filter.setAttribute("aria-label", "Foto's van een persoon"); filter.hidden = true;
  head.prepend(button); head.prepend(filter);
  const dlg = document.createElement("dialog"); dlg.id = "facesDialog"; dlg.className = "dlg wide-dialog"; document.body.append(dlg);
  let polling, shown, view = {}, keep = {}; // view: welk blad per lijst, en welke groep je bekijkt
  filter.onchange = () => onFilter?.();

  async function people() {
    try {
      const s = await api("/api/faces"), selected = filter.value;
      filter.hidden = !s.enabled || !s.people.length;
      filter.innerHTML = '<option value="">Alle personen</option>' + s.people.map((p) => `<option value="${p.id}">${esc(p.name)} (${p.count})</option>`).join("");
      filter.value = s.people.some((p) => String(p.id) === selected) ? selected : "";
      return s;
    } catch { button.hidden = true; return null; } // oudere cloud zonder gezichtsherkenning
  }

  const face = (id, label) => `<img class="face-crop" src="/api/faces/${id}/image" alt="${esc(label)}" width="80" height="80" loading="lazy">`;
  // Een lijst per blad, op de telefoon vier gezichten tegelijk, zodat het scherm kort blijft.
  const perPage = () => (phoneScreen() ? 4 : 24);
  function paged(name, rows, draw) {
    const size = perPage(), pages = Math.max(1, Math.ceil(rows.length / size)), at = view[name] = Math.min(view[name] ?? 0, pages - 1);
    const step = (by, text, off) => `<button type="button" class="ghost" data-list="${name}" data-page="${at + by}"${off ? " disabled" : ""}>${text}</button>`;
    return `<ul class="face-grid">${rows.slice(at * size, (at + 1) * size).map(draw).join("")}</ul>${pages > 1 ? `<div class="face-pager">${step(-1, "Vorige", !at)}<span class="muted">${at + 1} van ${pages}</span>${step(1, "Volgende", at === pages - 1)}</div>` : ""}`;
  }
  const progress = (p) => (p.done < p.total ? `Bezig met bekijken: ${p.done} van ${p.total} foto's.` : `Alle ${p.total} foto's zijn bekeken.`);
  /** Is iemand een naam aan het typen, dan tekenen we het scherm niet opnieuw: anders is die half getypte naam weg. */
  const typing = () => dlg.contains(document.activeElement) && document.activeElement.matches("input") || [...dlg.querySelectorAll(".face-name input")].some((i) => i.value);
  const listed = (s) => JSON.stringify([s.enabled, s.available, s.people, s.groups]);
  const later = () => { clearTimeout(polling); if (dlg.open) polling = setTimeout(poll, 5000); };
  async function poll() {
    const s = await people(); if (!s || !dlg.open) return;
    // Alleen opnieuw tekenen als er iets anders is: anders kan een knop net onder je vinger vervangen worden.
    if (view.check === undefined && !typing() && listed(s) !== shown) return render();
    const line = dlg.querySelector("#faceProgress"); if (line) line.textContent = progress(s.progress);
    if (s.progress.done < s.progress.total) later();
  }

  async function check(message = "") {
    const cluster = view.check, rows = await api(`/api/faces/list?cluster=${cluster}`);
    if (view.check !== cluster) return;
    dlg.innerHTML = `<div class="row"><h2 class="grow">Gezichten in deze groep</h2><button class="ghost" data-back>Terug</button></div><p class="error" role="status">${esc(message)}</p>
      <p class="muted">Hoort er iemand niet bij? Tik op Niet deze persoon.</p>${paged("inside", rows, (r) => `<li>${face(r.id, "Gezicht")}<button class="ghost small" data-remove="${r.id}">Niet deze persoon</button></li>`)}`;
  }

  async function render(message = "") {
    clearTimeout(polling); delete view.check;
    const s = await people(); if (!s) { dlg.close(); return; }
    shown = listed(s);
    const top = `<div class="row"><h2 class="grow">Personen</h2><button class="ghost" data-close>Sluiten</button></div><p class="error" role="status">${esc(message)}</p>`;
    if (!s.enabled) {
      dlg.innerHTML = `${top}<p>Je cloud kan gezichten in je foto's herkennen, zodat je foto's op persoon kunt zoeken. Dat gebeurt helemaal op je eigen cloud; je foto's en gezichten gaan nergens anders heen.</p>
        <p>Gezichten zijn gevoelige gegevens. Zet dit alleen aan als de mensen op je foto's dat goed vinden. Zet je het later uit, dan wissen we alle herkende gezichten en namen uit je cloud. In oudere, versleutelde back-ups kunnen ze nog staan.</p>
        ${s.available ? "" : '<p class="note">Gezichtsherkenning is nog niet geïnstalleerd op deze cloud. Na de volgende update werkt het vanzelf.</p>'}
        <button class="primary" data-enable>Gezichtsherkenning aanzetten</button>`;
    } else {
      const busy = s.progress.done < s.progress.total;
      keep.open ??= s.people.length ? "Met naam" : "Wie is dit?";
      dlg.innerHTML = `${top}${s.available ? "" : '<p class="note">Gezichtsherkenning is nog niet geïnstalleerd op deze cloud. Na de volgende update gaat het vanzelf verder.</p>'}
        <p class="muted" id="faceProgress">${progress(s.progress)}</p>
        <h3 data-state="${s.people.length}">Met naam</h3>${s.people.length ? paged("people", s.people, (p) => `<li>${p.cover ? face(p.cover, p.name) : ""}<button class="link" data-geen-icoon data-person="${p.id}">${esc(p.name)}</button><small>${p.count} foto${p.count === 1 ? "" : "'s"}</small><span class="row"><button class="ghost small" data-rename="${p.id}" data-name="${esc(p.name)}">Naam wijzigen</button><button class="ghost small" data-unname="${p.id}">Naam weghalen</button></span></li>`) : '<p class="muted">Nog niemand. Geef een groep bij Wie is dit? een naam.</p>'}
        <h3 data-state="${s.groups.length}">Wie is dit?</h3>${s.groups.length ? `<p class="muted">Gezichten die op elkaar lijken staan in een groep. Geef dezelfde naam aan twee groepen om ze samen te voegen.</p>${paged("groups", s.groups, (g) => `<li>${face(g.cover, "Onbekend gezicht")}<small>${g.count} foto's</small><form class="face-name" data-cluster="${g.cluster}"><input name="name" placeholder="Naam" aria-label="Naam" maxlength="80" list="facePeopleNames" required><button class="ghost small">Opslaan</button></form><button class="link small" data-check="${g.cluster}">Bekijken</button></li>`)}<datalist id="facePeopleNames">${s.people.map((p) => `<option value="${esc(p.name)}">`).join("")}</datalist>` : `<p class="muted">${busy ? "Groepen verschijnen zodra er genoeg foto's bekeken zijn." : "Geen nieuwe groepen."}</p>`}
        <h3>Uitzetten</h3><p>Zet je gezichtsherkenning uit, dan wissen we alle herkende gezichten, groepen en namen uit je cloud. In oudere, versleutelde back-ups kunnen ze nog staan. Je foto's zelf blijven staan.</p><button class="ghost danger" data-disable>Uitzetten en alles wissen</button>`;
      foldSections(dlg, keep);
      if (busy) later();
    }
    dlg.querySelector("[data-close]").onclick = () => dlg.close();
  }

  dlg.addEventListener("close", () => clearTimeout(polling));
  dlg.addEventListener("submit", async (e) => {
    const form = e.target.closest(".face-name"); if (!form) return; e.preventDefault();
    try { await api("/api/faces/name", { method: "POST", body: { cluster: Number(form.dataset.cluster), name: form.elements.name.value } }); await render(); } catch (err) { await render(err.message); }
  });
  dlg.addEventListener("click", async (e) => {
    const t = e.target.closest("button"); if (!t) return;
    try {
      if (t.dataset.enable !== undefined) { await api("/api/faces/settings", { method: "PUT", body: { enabled: true } }); await render(); }
      else if (t.dataset.disable !== undefined) {
        if (!confirm("Alle herkende gezichten en namen wissen?")) return;
        await api("/api/faces/settings", { method: "PUT", body: { enabled: false } }); filter.value = ""; onFilter?.(); await render();
      } else if (t.dataset.person) { await people(); filter.value = t.dataset.person; dlg.close(); onFilter?.(); }
      else if (t.dataset.rename) {
        const name = prompt("Nieuwe naam (een bestaande naam voegt de twee samen)", t.dataset.name); if (!name?.trim()) return;
        await api(`/api/faces/people/${t.dataset.rename}`, { method: "PATCH", body: { name } }); await render();
      } else if (t.dataset.unname) { await api(`/api/faces/people/${t.dataset.unname}`, { method: "DELETE" }); await render(); }
      else if (t.dataset.page) { view[t.dataset.list] = Number(t.dataset.page); await (t.dataset.list === "inside" ? check() : render()); }
      else if (t.dataset.check) { view.check = t.dataset.check; view.inside = 0; await check(); }
      else if (t.dataset.back !== undefined) await render();
      else if (t.dataset.remove) { await api(`/api/faces/${t.dataset.remove}/remove`, { method: "POST", body: {} }); await check(); }
    } catch (err) { dlg.querySelector("[role=status]").textContent = err.message; }
  });
  button.onclick = async () => { view = {}; keep = {}; dlg.innerHTML = "Laden…"; dlg.showModal(); await render(); };

  /** In de fotoweergave: wie staat erop, met een naam geven voor een los gezicht. */
  async function onPhoto(photoId, root, canEdit, isCurrent = () => true) {
    if (filter.hidden && button.hidden) return;
    let rows; try { rows = await api(`/api/photos/${photoId}/faces`); } catch { return; }
    if (!rows.length || !isCurrent()) return;
    const box = document.createElement("div"); box.className = "photo-faces";
    box.innerHTML = `<b>Op deze foto:</b> ${rows.map((r) => r.name ? `<button class="link" data-geen-icoon data-person="${r.personId}">${esc(r.name)}</button>` : canEdit ? `<form class="face-name inline" data-face="${r.id}">${face(r.id, "Gezicht zonder naam")}<input name="name" placeholder="Wie is dit?" aria-label="Naam" maxlength="80" required><button class="ghost small">Opslaan</button></form>` : "").join(" ")}`;
    box.onclick = (e) => { const b = e.target.closest("[data-person]"); if (!b) return; filter.value = b.dataset.person; document.querySelector("#photoDlg").close(); onFilter?.(); };
    box.onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      try { await api("/api/faces/name", { method: "POST", body: { face: Number(f.dataset.face), name: f.elements.name.value } }); box.remove(); await people(); onPhoto(photoId, root, canEdit, isCurrent); } catch (err) { f.elements.name.setCustomValidity(err.message); f.reportValidity(); }
    };
    root.append(box);
  }

  return { people, onPhoto, person: () => filter.value };
}
