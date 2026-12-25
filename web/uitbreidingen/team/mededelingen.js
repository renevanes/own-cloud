import { icoon } from "/shared/iconen.js";

/** Mededelingen (src/team/mededelingen.ts). Een korte lijst; de tekst zelf staat in een venster. */
export function maakMededelingen({ api, esc, vraag, stand, knop, opnieuw, dialog }) {
  const wanneer = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
  let items = [], geopend = "";
  async function teken(vak, sub, nog) {
    const s = stand(), mag = s.eigenaar || s.groepen.some((g) => g.beheer);
    knop(mag ? `<button type="button" class="primary" data-schrijf>${icoon("plus")}Nieuw</button>` : "");
    const r = await api("/api/team/mededelingen"); if (!nog()) return; items = r.items;
    vak.innerHTML = items.length ? `<ul class="team-lijst">${items.map((m, i) => `<li class="deel-rij"><button type="button" class="meer-row" data-open="${i}"><i class="team-stip" data-nieuw="${m.gelezen ? "" : "1"}" aria-hidden="true"></i><span class="grow"><b>${esc(m.titel)}</b>
      <small>${esc(m.van)}${m.groep ? ` aan ${esc(m.groep)}` : ""} · ${wanneer(m.gemaakt)}${m.beheer ? ` · ${m.gelezenDoor} van de ${m.aantal} gelezen` : ""}${m.bevestig && !m.gelezen ? ` · <span class="error">graag bevestigen</span>` : ""}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>`
      : `<p class="muted">Er zijn nog geen mededelingen.${mag ? " Schrijf de eerste met Nieuw." : ""}</p>`;
    vak.querySelector("ul")?.addEventListener("click", (e) => { const b = e.target.closest("[data-open]"); if (b) open(items[b.dataset.open]); });
    document.querySelector(".team-knop [data-schrijf]")?.addEventListener("click", nieuw);
    // Vanuit een melding meteen openen, één keer.
    if (sub && sub !== geopend) { geopend = sub; const m = items.find((x) => String(x.id) === sub); if (m) open(m); }
  }
  const lees = (m) => api(`/api/team/mededelingen/${m.id}/gelezen`, { method: "POST", body: {} });
  function open(m) {
    const form = vraag(esc(m.titel), `<p class="team-tekst">${esc(m.tekst)}</p>
      ${m.beheer ? `<p class="muted">${m.gelezenDoor} van de ${m.aantal} hebben dit gelezen.${m.nogNiet.length ? ` Nog niet: ${esc(m.nogNiet.slice(0, 10).join(", "))}${m.nogNiet.length > 10 ? ` en nog ${m.nogNiet.length - 10}` : ""}.` : ""}</p>
        <div class="row"><button type="button" class="ghost danger" data-weg>Verwijderen</button><span class="grow"></span>${m.nogNiet.length ? `<button type="button" class="ghost" data-herinner>${icoon("bel")}Herinneren</button>` : ""}</div>` : ""}
      ${m.bevestig && !m.gelezen ? `<div class="row"><span class="grow"></span><button type="button" class="primary" data-gelezen>${icoon("vink")}Gelezen</button></div>` : ""}`, "", null, `${esc(m.van)} · ${wanneer(m.gemaakt)}`);
    if (!m.bevestig && !m.gelezen) { m.gelezen = true; lees(m).then(opnieuw).catch(() => {}); }
    form.onclick = async (e) => {
      const doe = e.target.closest("[data-weg]") ? () => api(`/api/team/mededelingen/${m.id}`, { method: "DELETE" }) : e.target.closest("[data-herinner]") ? () => api(`/api/team/mededelingen/${m.id}/herinner`, { method: "POST", body: {} }) : e.target.closest("[data-gelezen]") ? () => lees(m) : null;
      if (!doe) return;
      try { await doe(); dialog.close(); await opnieuw(); } catch (err) { form.querySelector(".error").textContent = err.message; }
    };
  }
  function nieuw() {
    const s = stand(), groepen = s.groepen.filter((g) => g.beheer);
    vraag("Nieuwe mededeling", `<label>Titel <input name="titel" maxlength="200" required></label><label>Tekst <textarea name="tekst" rows="5" maxlength="10000"></textarea></label>
      <label>Voor <select name="groep">${s.eigenaar ? `<option value="">Iedereen</option>` : ""}${groepen.map((g) => `<option value="${g.id}">${esc(g.naam)}</option>`).join("")}</select></label>
      <label class="check"><input type="checkbox" name="bevestig"><span>Iedereen moet op Gelezen tikken</span></label>`, "Plaatsen",
    (v) => api("/api/team/mededelingen", { method: "POST", body: { titel: v.titel.value, tekst: v.tekst.value, groep: Number(v.groep.value) || null, bevestig: v.bevestig.checked } }));
  }
  return { teken };
}
