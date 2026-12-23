import { icoon } from "/shared/iconen.js";

/** Het venster "Delen" bij een bestand of map: met iemand in je cloud, of met een link (src/bestanden/delen.ts). */
export function createDelen({ api, esc, me, dialog, open, changed }) {
  const $ = (s) => dialog.querySelector(s);
  const day = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  const head = (f, title) => `<div class="row"><h3 class="grow">${esc(title)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div><p class="muted">${esc(f.naam)}</p>`;
  const row = (name, small, id, label) => `<li class="deel-rij"><span class="grow"><b>${esc(name)}</b><small>${esc(small)}</small></span><button type="button" class="ghost danger" data-weg="${esc(id)}">${label}</button></li>`;
  const error = (err) => { $(".error").textContent = err.message; };

  function start(f) {
    open(`${head(f, "Delen")}<ul class="files-acts"><li><button type="button" class="meer-row" data-wie="mensen">${icoon("personen")}<span class="grow">Met iemand in je cloud<small>Kijken of samen wijzigen</small></span>${icoon("rechts", "chev")}</button></li>
      <li><button type="button" class="meer-row" data-wie="link">${icoon("link")}<span class="grow">Met een link<small>Ook voor mensen zonder account; de link verloopt vanzelf</small></span>${icoon("rechts", "chev")}</button></li></ul><p class="error" role="alert"></p>`);
    $("ul").onclick = (e) => { const b = e.target.closest("[data-wie]"); if (b) (b.dataset.wie === "link" ? links : people)(f).catch(error); };
  }

  async function people(f) {
    const { mensen } = await api(`/api/bestanden/${f.id}/delen`);
    open(`${head(f, "Delen met iemand in je cloud")}<ul class="files-acts">${mensen.map((m) => row(m.naam, `${m.schrijven ? "Samen wijzigen" : "Alleen kijken"}${m.status === "invited" ? ", nog niet aangenomen" : m.status === "declined" ? ", afgewezen" : ""}`, m.id, "Intrekken")).join("")}</ul>
      <form><label>Mailadres van de ander<input name="member" required maxlength="320" autocomplete="off" autocapitalize="none"></label><label>Wat mag die persoon?<select name="role"><option value="read">Alleen kijken</option>${f.isMap ? '<option value="write">Samen wijzigen</option>' : ""}</select></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Uitnodigen</button></div></form>`);
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements;
      try { await api("/api/sharing", { method: "POST", body: { kind: "file", resourceId: f.id, member: el.member.value.trim(), role: el.role.value } }); changed(); await people(f); } catch (err) { error(err); }
    };
    $("ul").onclick = async (e) => { const id = e.target.closest("[data-weg]")?.dataset.weg; if (id) try { await api(`/api/sharing/${id}`, { method: "DELETE" }); changed(); await people(f); } catch (err) { error(err); } };
  }

  async function links(f) {
    const r = await api(`/api/bestanden/${f.id}/delen`);
    if (!r.linksAan) return switchOn(f);
    open(`${head(f, "Delen met een link")}<ul class="files-acts">${r.links.map((l) => row(`Tot ${day(l.verloopt)}`, `${l.wachtwoord ? "Met wachtwoord, " : ""}${l.geopend ? `${l.geopend} keer geopend` : "nog niet geopend"}`, l.id, "Intrekken")).join("")}</ul>
      <form><label>Hoe lang werkt de link?<select name="dagen">${[[1, "1 dag"], [7, "7 dagen"], [30, "30 dagen"], [90, "90 dagen"]].map(([n, t]) => `<option value="${n}" ${n === r.dagen ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Wachtwoord (mag leeg blijven)<input name="wachtwoord" maxlength="200" autocomplete="off" autocapitalize="none"></label><p class="error" role="alert"></p>
      <div class="row">${me().owner ? '<button type="button" class="ghost danger" data-uit>Alle links uitzetten</button>' : ""}<span class="grow"></span><button class="primary">Link maken</button></div></form>`);
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements;
      try { const made = await api(`/api/bestanden/${f.id}/links`, { method: "POST", body: { dagen: Number(el.dagen.value), wachtwoord: el.wachtwoord.value } }); changed(); ready(f, made, !!el.wachtwoord.value); } catch (err) { error(err); }
    };
    $("ul").onclick = async (e) => { const id = e.target.closest("[data-weg]")?.dataset.weg; if (id) try { await api(`/api/bestanden/${f.id}/links/${id}`, { method: "DELETE" }); changed(); await links(f); } catch (err) { error(err); } };
    const off = $("[data-uit]"); if (off) off.onclick = async () => { if (!confirm("Alle gedeelde links in je cloud werken dan niet meer. Doorgaan?")) return; try { await api("/api/security/file-links", { method: "POST", body: { open: false } }); changed(); dialog.close(); } catch (err) { error(err); } };
  }

  function ready(f, made, password) {
    open(`${head(f, "Je link is klaar")}<label>Werkt tot ${day(made.verloopt)}<input readonly value="${esc(made.url)}"></label><p class="muted">Kopieer hem nu: later is hij niet meer te zien.${password ? " Stuur het wachtwoord apart." : " Iedereen met deze link kan dit openen."}</p><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span>${navigator.share ? '<button type="button" class="ghost" data-stuur>Versturen</button>' : ""}<button type="button" class="primary" data-kopie>Kopiëren</button></div>`);
    const input = $("input"); input.select();
    $("[data-kopie]").onclick = async (e) => { input.select(); try { await navigator.clipboard.writeText(made.url); } catch { document.execCommand("copy"); } e.target.textContent = "Gekopieerd"; };
    const send = $("[data-stuur]"); if (send) send.onclick = () => navigator.share({ title: f.naam, url: made.url }).catch(() => {});
  }

  function switchOn(f) {
    if (!me().owner) return open(`${head(f, "Delen met een link")}<p>Dit staat uit. De eigenaar van de cloud kan het aanzetten.</p><p class="error"></p>`);
    open(`${head(f, "Delen met een link")}<p>Dit staat nog uit, zodat er nooit per ongeluk iets openbaar wordt. Zet het één keer aan met je wachtwoord.</p>
      <form><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Aanzetten</button></div></form>`);
    $("form").onsubmit = async (e) => { e.preventDefault(); const el = e.target.elements; try { await api("/api/security/file-links", { method: "POST", body: { open: true, password: el.password.value, code: el.code.value } }); await links(f); } catch (err) { error(err); } };
  }
  return start;
}
