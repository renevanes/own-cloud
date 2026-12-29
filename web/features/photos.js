import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { createFaces } from "./faces.js";
export function createPhotoTools({ api, esc, show }, delen) {
  const head = document.querySelector(".photo-filters"), annotations = document.querySelector("#photoAnnotations");
  const search = document.createElement("input"); search.type = "search"; search.placeholder = "Zoek op plaats, naam of wat je ziet"; search.setAttribute("aria-label", "Foto's zoeken"); search.id = "photoTextSearch"; head.before(search);
  const tagFilter = document.createElement("select"); tagFilter.id = "photoTagFilter"; tagFilter.setAttribute("aria-label", "Foto's met een tag"); head.prepend(tagFilter);
  let loader;
  const faces = createFaces({ api, esc, head, onFilter: () => loader?.() });
  async function tags() {
    faces.people();
    try { const selected = tagFilter.value, rows = await api("/api/photos/tags"); tagFilter.innerHTML = '<option value="">Alle tags</option>' + rows.map((r) => `<option value="${esc(r.tag)}">${esc(r.tag)} (${r.count})</option>`).join(""); tagFilter.value = selected; } catch { /* older cloud */ }
  }
  let current, polling;
  async function annotate(p) {
    current = p.id; clearTimeout(polling); if (p.van) return delen.cloudalbums.onder(p, annotations);
    annotations.textContent = "Laden…";
    try {
      const a = await api(`/api/photos/${p.id}/annotations`); if (current !== p.id) return;
      document.querySelector("#pvFav").hidden = !a.canEdit; document.querySelector("#pvDelete").hidden = !a.canEdit; document.querySelector("#pvBewerk").hidden = !a.canEdit || !!p.is_video;
      annotations.innerHTML = `<p class="foto-over">${[datumTijd(p.taken_at), p.camera, p.description].filter(Boolean).map(esc).join(" · ")}</p>${a.plek ? `<p class="foto-plek">${icoon("plek")}<span class="grow">${esc(a.plek)}</span><button type="button" id="photoOpKaart" class="ghost">Op de kaart</button></p>` : ""}<form id="photoTagsForm" class="row"><label class="grow">Tags, bijvoorbeeld personen (komma's ertussen)<input name="tags" value="${esc(a.tags.join(", "))}" ${a.canEdit ? "" : "readonly"}></label>${a.canEdit ? '<button class="ghost">Tags opslaan</button>' : ""}</form><div class="row foto-doen">${a.canEdit && !p.is_video ? '<button id="photoOcr" class="ghost">Tekst herkennen</button>' : ""}${p.is_video ? "" : '<button type="button" id="photoAchter" class="ghost">Achter de app</button>'}<button type="button" id="photoMail" class="ghost">Mailen</button></div><p role="status" id="annotationStatus">${a.ocr ? esc(({ queued: "Wacht op tekstherkenning", running: "Tekst wordt herkend", done: "Tekst herkend", failed: a.ocr.error })[a.ocr.status] ?? a.ocr.status) : a.canEdit && !p.is_video ? "Tekstherkenning gebeurt op je eigen server." : ""}</p>${a.text ? `<details><summary>Herkende tekst</summary><pre>${esc(a.text)}</pre></details>` : ""}`;
      annotations.querySelector("form").onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/photos/${p.id}/tags`, { method: "PUT", body: { tags: e.target.elements.tags.value.split(",").map((s) => s.trim()).filter(Boolean) } }); annotations.querySelector("#annotationStatus").textContent = "Tags opgeslagen."; tags(); } catch (err) { annotations.querySelector("#annotationStatus").textContent = err.message; } };
      annotations.querySelector("#photoMail").onclick = () => {
        // Kwam je hier via zoeken, dan heeft de foto een eigen stap terug; die moet eerst voorbij zijn, anders sluit hij het bericht.
        const mail = () => delen.bijlagen.mailFoto(p);
        if (history.state?.venster === "photoDlg") addEventListener("popstate", () => setTimeout(mail), { once: true }); else mail();
        document.querySelector("#photoDlg").close();
      };
      const achter = annotations.querySelector("#photoAchter"); if (achter) achter.onclick = async () => { achter.disabled = true; try { await delen.achterfoto.neem(p.id); } catch (err) { annotations.querySelector("#annotationStatus").textContent = err.message; } achter.disabled = false; };
      const kaart = annotations.querySelector("#photoOpKaart"); if (kaart) kaart.onclick = () => { document.querySelector("#photoDlg").close(); void delen.fotokaart.open(p); };
      annotations.querySelector("#photoOcr")?.addEventListener("click", async (e) => { e.target.disabled = true; try { await api(`/api/photos/${p.id}/ocr`, { method: "POST", body: {} }); annotate(p); } catch (err) { annotations.querySelector("#annotationStatus").textContent = err.message; } });
      faces.onPhoto(p.id, annotations, a.canEdit, () => current === p.id);
      if (["queued", "running"].includes(a.ocr?.status) && document.querySelector("#photoDlg").open) polling = setTimeout(() => annotate(p), 3000);
    } catch (err) { if (current === p.id) annotations.textContent = err.message; }
  }
  document.querySelector("#photoDlg").addEventListener("close", () => { current = null; clearTimeout(polling); });
  return { annotate, tags, search: () => search.value, tag: () => tagFilter.value, person: () => faces.person(), onSearch: (load) => { loader = load; let timer; search.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 300); }; tagFilter.onchange = load; } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createPhotoTools };
