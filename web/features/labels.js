import { icoon } from "/shared/iconen.js";
/** Labels kiezen voor een of meer berichten, en je labels beheren. */
export function createLabels({ api, esc, reload, postvakken }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "labelDlg"; document.body.append(dialog);
  const all = async () => (await api("/api/mail/folders")).labels;
  /** De labels van het ene postvak dat je beheert, niet van alle postvakken samen. */
  const own = async () => (await api(postvakken.metPostvak("/api/mail/folders", postvakken.doel()))).labels;
  const head = (title) => `<div class="row"><h2 class="grow">${title}</h2><button type="button" class="ghost" data-close>Sluiten</button></div>`;

  /** Vraagt een label en zet het op deze berichten. Geeft terug of dat gebeurde. */
  async function pick(ids) {
    const names = await all();
    return new Promise((resolve) => {
      let done = false;
      dialog.innerHTML = `${head("Label geven")}<form><div class="chips label-keuze">${names.map((l) => `<button type="button" data-label="${esc(l)}">${icoon("label", "klein")} ${esc(l)}</button>`).join("")}</div>
        <label>Nieuw label<input name="name" maxlength="100" autocomplete="off"></label><p class="error" role="alert"></p><button class="primary">Geven</button></form>`;
      const give = async (name) => { try { await postvakken.bulk(ids, { addLabel: name }); done = true; dialog.close(); reload(); } catch (e) { dialog.querySelector(".error").textContent = e.message; } };
      dialog.onclick = (e) => { const b = e.target.closest("button"); if (b?.dataset.label) give(b.dataset.label); if (b && "close" in b.dataset) dialog.close(); };
      dialog.querySelector("form").onsubmit = (e) => { e.preventDefault(); const name = e.target.elements.name.value.trim(); if (name) give(name); else dialog.querySelector(".error").textContent = "Kies een label of typ een naam."; };
      dialog.onclose = () => resolve(done);
      dialog.showModal();
    });
  }

  async function manage(message = "") {
    const names = await own();
    dialog.innerHTML = `${head(postvakken.meer() ? `Labels van ${esc(postvakken.naam(postvakken.doel()))}` : "Labels")}<ul class="feature-list label-lijst">${names.map((l) => `<li><span class="grow">${esc(l)}</span><button type="button" class="ghost" data-name="${esc(l)}">Naam wijzigen</button><button type="button" class="ghost danger" data-delete="${esc(l)}">Weghalen</button></li>`).join("") || "<li>Je hebt nog geen labels.</li>"}</ul>
      <form><label>Nieuw label<input name="name" maxlength="100" autocomplete="off"></label><p class="error" role="alert">${esc(message)}</p><button class="primary">Maken</button></form>`;
    const run = async (work) => { try { await work(); reload(); await manage(); } catch (e) { dialog.querySelector(".error").textContent = e.message; } };
    dialog.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if ("close" in b.dataset) dialog.close();
      if (b.dataset.name) { const to = prompt("Nieuwe naam", b.dataset.name)?.trim(); if (to) run(() => api("/api/mail/labels", { method: "PUT", body: { from: b.dataset.name, to } })); }
      if (b.dataset.delete && confirm(`Label ${b.dataset.delete} weghalen? De mail zelf blijft staan.`)) run(() => api("/api/mail/labels", { method: "PUT", body: { from: b.dataset.delete, to: "" } }));
    };
    dialog.querySelector("form").onsubmit = (e) => { e.preventDefault(); const name = e.target.elements.name.value; run(() => api("/api/mail/labels", { method: "POST", body: { name } })); };
    dialog.onclose = null;
    if (!dialog.open) dialog.showModal();
  }
  return { all: own, pick, manage: () => manage() };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createLabels({ ...c, reload: c.reloadMail, postvakken: delen.postvakken }) };
