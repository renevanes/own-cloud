const FIELDS = { from: "Van", to: "Aan", subject: "Onderwerp", body: "Tekst" }, MAP = { archive: "naar Archief", inbox: "naar Inbox", spam: "naar Spam", trash: "naar de prullenbak" };
/** De regel in gewone woorden: links waar hij op let, rechts wat hij doet. */
export const when = (r) => r.conditions.map((c) => (c.field === "attachment" ? "met een bijlage" : `${FIELDS[c.field]} bevat “${c.pattern}”`)).join(" en ");
const what = (r) => [r.folder && MAP[r.folder], r.label && `label ${r.label}`, r.read && "gelezen", r.star && "ster"].filter(Boolean).join(", ");

/** Mailregels: eerst de lijst, het formulier pas bij een nieuwe of gekozen regel. */
export async function renderRules(root, { api, esc, labels, reload }, note = "") {
  const [rows, ideeen] = await Promise.all([api("/api/mail/rules"), api("/api/mail/rules/voorstellen").catch(() => [])]), idee = ideeen[0], again = (text) => renderRules(root, { api, esc, labels, reload }, text), fail = (err) => { root.querySelector(".error").textContent = err.message; };
  root.innerHTML = `<p class="muted">Regels sorteren je nieuwe mail vanzelf, ook die uit je andere postvakken.</p>${note ? `<p class="form-msg ok" role="status">${esc(note)}</p>` : ""}
    <form class="regel-zin" id="regelZin"><input name="tekst" maxlength="300" required aria-label="Nieuwe regel in gewone woorden" placeholder="Bijvoorbeeld mail van KPN naar archief"><button class="primary">Maak regel</button></form>
    ${idee ? `<div class="regel-idee" id="regelIdee"><p><b>Regel maken voor ${esc(idee.naam)}?</b><br><small>${idee.folder === "trash" ? `Je gooide de laatste ${idee.aantal} berichten weg.` : idee.folder ? `Je archiveerde de laatste ${idee.aantal} berichten.` : `De laatste ${idee.aantal} berichten kregen label ${esc(idee.label)}.`}</small></p><div class="row"><button class="ghost" data-idee="nee">Nee</button><button class="primary" data-idee="ja">Bekijk regel</button></div></div>` : ""}
    <ul class="feature-list">${rows.map((r) => `<li><button class="ghost grow" data-edit="${esc(r.id)}">${esc(when(r))}<small>${esc(what(r))}</small></button><button class="ghost danger" data-delete="${esc(r.id)}">Verwijderen</button></li>`).join("") || "<li>Je hebt nog geen regels.</li>"}</ul>
    <p class="error" role="alert"></p><div class="row-actions"><button class="ghost" data-new>Zelf invullen</button><a class="btn ghost" href="#instellingen/automatisch">Meer dan sorteren</a></div>`;
  root.querySelector("#regelZin").onsubmit = async (e) => { e.preventDefault(); try { await form(await api("/api/mail/rules/lezen", { method: "POST", body: { tekst: e.target.elements.tekst.value } })); } catch (err) { fail(err); } };
  root.onclick = async (e) => {
    if (e.target.closest("a")) root.closest("dialog")?.close();
    const b = e.target.closest("button"); if (!b) return;
    if ("new" in b.dataset) return form();
    if (b.dataset.edit) return form(rows.find((r) => r.id === b.dataset.edit));
    if (b.dataset.idee === "ja") return form({ conditions: [{ field: "from", pattern: idee.adres }], folder: idee.folder, label: idee.label });
    if (b.dataset.idee) try { await api("/api/mail/rules/voorstellen/nee", { method: "POST", body: { adressen: [idee.adres] } }); return await again(); } catch (err) { return fail(err); }
    if (b.dataset.delete) try { await api(`/api/mail/rules/${b.dataset.delete}`, { method: "DELETE" }); await again("Regel verwijderd."); } catch (err) { fail(err); }
  };
  async function form(r) {
    const known = await labels.all().catch(() => []), of = (f) => r?.conditions.find((c) => c.field === f)?.pattern ?? "";
    root.innerHTML = `<form id="mailRuleForm" class="form"><h3>Als alles klopt wat je invult</h3>
      ${Object.entries(FIELDS).map(([k, label]) => `<label class="regel-veld"><span>${label}</span><input name="${k}" maxlength="200" value="${esc(of(k))}" placeholder="bevat…"></label>`).join("")}
      <label class="check"><input type="checkbox" name="attachment" ${of("attachment") ? "checked" : ""}> Heeft een bijlage</label>
      <h3>Dan</h3>
      <label class="regel-veld"><span>Verplaats</span><select name="folder"><option value="">Niet</option>${Object.entries(MAP).map(([k, t]) => `<option value="${k}" ${(r ? r.folder === k : k === "archive") ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="regel-veld"><span>Label</span><input name="label" maxlength="100" list="regelLabels" value="${esc(r?.label ?? "")}" placeholder="Geen"></label><datalist id="regelLabels">${known.map((l) => `<option value="${esc(l)}">`).join("")}</datalist>
      <div class="row"><label class="check"><input type="checkbox" name="read" ${r?.read ? "checked" : ""}> Gelezen</label><label class="check"><input type="checkbox" name="star" ${r?.star ? "checked" : ""}> Ster</label></div>
      <label class="check"><input type="checkbox" name="existing"> Ook op mail die nu in mijn inbox staat</label>
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-back>Terug</button><button class="primary">Regel opslaan</button></div></form>`;
    root.onclick = (e) => { if (e.target.closest("[data-back]")) again(); };
    const el = root.querySelector("form"), f = el.elements;
    el.onsubmit = async (e) => {
      e.preventDefault();
      const conditions = [...Object.keys(FIELDS).filter((k) => f[k].value.trim()).map((k) => ({ field: k, pattern: f[k].value })), ...(f.attachment.checked ? [{ field: "attachment", pattern: "1" }] : [])];
      try {
        const res = await api(r?.id ? `/api/mail/rules/${r.id}` : "/api/mail/rules", { method: r?.id ? "PUT" : "POST", body: { conditions, folder: f.folder.value, label: f.label.value.trim(), read: f.read.checked, star: f.star.checked, existing: f.existing.checked } });
        reload(); await again(f.existing.checked ? `Regel opgeslagen. ${res.changed === 1 ? "1 bericht" : `${res.changed} berichten`} uit je inbox aangepast.` : "Regel opgeslagen.");
      } catch (err) { fail(err); }
    };
  }
}
