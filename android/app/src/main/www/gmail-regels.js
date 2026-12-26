// Mailregels in het Gmail-scherm: eerst de lijst, het formulier pas bij een nieuwe of gekozen regel. Zelfde betekenis als web/features/regels.js.
window.gmailRegels = function (root, { api, esc, labels, klaar }) {
  const FIELDS = { from: "Van", to: "Aan", subject: "Onderwerp", body: "Tekst" };
  const MAP = { archive: "naar Archief", inbox: "in de inbox laten", spam: "naar Spam", trash: "naar de prullenbak" };
  const when = (r) => r.conditions.map((c) => (c.field === "attachment" ? "met een bijlage" : `${FIELDS[c.field]} bevat “${c.pattern}”`)).join(" en ");
  const what = (r) => [r.folder && MAP[r.folder], r.label && `label ${r.label}`, r.read && "gelezen", r.star && "ster"].filter(Boolean).join(", ");
  let open = false;

  async function toon(note) {
    open = false;
    let rows;
    try { rows = await api("GET", "/api/rules"); } catch (e) { root.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; return; }
    root.innerHTML = `<p class="muted small">Regels sorteren je nieuwe mail in Gmail. Je telefoon doet dat bij het bijwerken, dus hij moet aan staan en internet hebben. Filters die je bij Gmail zelf maakte, blijven gewoon werken.</p>
      ${note ? `<p class="msg ok" role="status">${esc(note)}</p>` : ""}
      <ul class="regels">${rows.map((r) => `<li><button class="grow" data-geen-icoon data-edit="${esc(r.id)}">${esc(when(r))}<small>${esc(what(r))}</small></button><button class="btn danger" data-weg="${esc(r.id)}">Verwijderen</button></li>`).join("") || `<li class="muted">Je hebt nog geen regels.</li>`}</ul>
      <p class="msg err" role="alert"></p>
      <div class="row-actions"><button class="btn primary" data-nieuw>Nieuwe regel</button></div>`;
    root.onclick = async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if ("nieuw" in b.dataset) formulier();
      else if (b.dataset.edit) formulier(rows.find((r) => r.id === b.dataset.edit));
      else if (b.dataset.weg) {
        try { await api("POST", "/api/rules/delete", { id: b.dataset.weg }); toon("Regel verwijderd."); } catch (err) { root.querySelector("[role=alert]").textContent = err.message; }
      }
    };
  }

  function formulier(r) {
    open = true;
    const of = (f) => { const c = r && r.conditions.find((x) => x.field === f); return c ? c.pattern : ""; };
    root.innerHTML = `<form class="fields"><b>Als alles klopt wat je invult</b>
      ${Object.entries(FIELDS).map(([k, naam]) => `<label class="regel-veld"><span>${naam}</span><input name="${k}" maxlength="200" autocomplete="off" autocapitalize="off" value="${esc(of(k))}" placeholder="bevat…"></label>`).join("")}
      <label class="check"><input type="checkbox" name="attachment" ${of("attachment") ? "checked" : ""}> <span>Heeft een bijlage</span></label>
      <b>Dan</b>
      <label class="regel-veld"><span>Verplaats</span><select name="folder"><option value="">Niet</option>${Object.entries(MAP).map(([k, t]) => `<option value="${k}" ${(r ? r.folder === k : k === "archive") ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="regel-veld"><span>Label</span><input name="label" maxlength="100" autocomplete="off" list="regelLabels" value="${esc((r && r.label) || "")}" placeholder="Geen"></label>
      <datalist id="regelLabels">${labels().map((l) => `<option value="${esc(l)}">`).join("")}</datalist>
      <label class="check"><input type="checkbox" name="read" ${r && r.read ? "checked" : ""}> <span>Gelezen</span></label>
      <label class="check"><input type="checkbox" name="star" ${r && r.star ? "checked" : ""}> <span>Ster</span></label>
      <label class="check"><input type="checkbox" name="existing"> <span>Ook op mail die nu in mijn inbox staat</span></label>
      <p class="msg err" role="alert"></p>
      <div class="row-actions"><button class="btn" type="button" data-terug>Terug</button><button class="btn primary">Regel opslaan</button></div></form>`;
    const form = root.querySelector("form"), f = form.elements;
    root.onclick = (e) => { if (e.target.closest("[data-terug]")) toon(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const conditions = Object.keys(FIELDS).filter((k) => f[k].value.trim()).map((k) => ({ field: k, pattern: f[k].value.trim() }));
      if (f.attachment.checked) conditions.push({ field: "attachment", pattern: "1" });
      try {
        const res = await api("POST", "/api/rules", { id: r && r.id, conditions, folder: f.folder.value, label: f.label.value.trim(), read: f.read.checked, star: f.star.checked, existing: f.existing.checked });
        klaar();
        toon(!f.existing.checked ? "Regel opgeslagen." : res.changed === 1 ? "Regel opgeslagen. 1 bericht uit je inbox aangepast." : `Regel opgeslagen. ${res.changed} berichten uit je inbox aangepast.`);
      } catch (err) { root.querySelector("[role=alert]").textContent = err.message; }
    };
    root.closest("details").scrollIntoView();
  }

  /** De terugveeg: eerst van het formulier naar de lijst. */
  function terug() { if (!open) return false; toon(); return true; }
  return { toon: () => toon(), terug };
};
