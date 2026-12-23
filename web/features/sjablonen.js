/** Vaste antwoorden: stukken tekst die je vaker stuurt, met één tik in je bericht. */
export function createSjablonen({ api, esc, editor, melding }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "sjabloonDlg"; document.body.append(dialog);
  async function show(message = "") {
    const rows = await api("/api/mail/templates"), now = editor.content();
    dialog.innerHTML = `<div class="row"><h2 class="grow">Vaste antwoorden</h2><button type="button" class="ghost" data-close>Sluiten</button></div>
      <ul class="feature-list label-lijst">${rows.map((t) => `<li><button type="button" class="ghost grow" data-use="${esc(t.id)}">${esc(t.name)}<small>${esc(t.text.replace(/\s+/g, " ").slice(0, 60))}</small></button><button type="button" class="ghost danger" data-delete="${esc(t.id)}">Verwijderen</button></li>`).join("") || "<li>Je hebt nog geen vaste antwoorden.</li>"}</ul>
      <form><label>Wat je nu geschreven hebt bewaren als<input name="name" maxlength="100" autocomplete="off" placeholder="Bijvoorbeeld: Bedankt"></label><p class="error" role="alert">${esc(message)}</p><button class="primary">Bewaren</button></form>`;
    const fail = (err) => { dialog.querySelector(".error").textContent = err.message; };
    dialog.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if ("close" in b.dataset) dialog.close();
      if (b.dataset.use) { const t = rows.find((r) => r.id === b.dataset.use); dialog.close(); editor.insert(t.text, t.html); }
      if (b.dataset.delete) try { await api(`/api/mail/templates/${b.dataset.delete}`, { method: "DELETE" }); await show(); } catch (err) { fail(err); }
    };
    dialog.querySelector("form").onsubmit = async (e) => {
      e.preventDefault(); const name = e.target.elements.name.value.trim();
      if (!name) return fail(new Error("Geef het een naam."));
      if (!now.text.trim()) return fail(new Error("Schrijf eerst de tekst in je bericht."));
      try { await api("/api/mail/templates", { method: "POST", body: { name, ...now } }); dialog.close(); melding(`Bewaard als “${name}”.`); } catch (err) { fail(err); }
    };
    if (!dialog.open) dialog.showModal();
  }
  return { show: () => show().catch((err) => melding(err.message)) };
}
