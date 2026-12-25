import { icoon } from "/shared/iconen.js";

/** Delen met mensen in de cloud, met een link, of allebei. Pas hier gaat de lijst open. */
export function maakDelen({ api, esc, me, venster, opnieuw, dag }) {
  async function toon(id) {
    const l = await api(`/api/vragenlijsten/${id}/delen`), erin = new Map(l.wie.map((w) => [w.id, w])), ander = l.mensen.filter((m) => !m.ik), ik = l.mensen.find((m) => m.ik);
    const vink = (m, naam) => `<label class="check"><input type="checkbox" name="wie" value="${m.id}" ${erin.has(m.id) ? "checked" : ""} ${erin.get(m.id)?.klaar ? "disabled" : ""}><span>${naam}${erin.get(m.id)?.klaar ? ` <small class="muted">heeft geantwoord</small>` : ""}</span></label>`;
    // Wie dit onderdeel intussen uitzette, blijft erbij staan zodat hij niet stil verdwijnt.
    const weg = l.wie.filter((w) => !l.mensen.some((m) => m.id === w.id));
    const form = venster("Delen", `<fieldset class="vl-wie"><legend>In deze cloud</legend>${l.groepen.length ? `<div class="chips">${l.groepen.map((g) => `<button type="button" data-groep="${g.leden.join()}">${esc(g.naam)}</button>`).join("")}</div>` : ""}
        <div class="vl-vinkjes">${[...ander, ...weg].map((m) => vink(m, esc(m.naam))).join("")}${ik ? vink(ik, "Ik antwoord zelf ook") : ""}</div>${ander.length ? "" : `<p class="muted">Er is nog niemand anders in deze cloud die dit gebruikt.</p>`}</fieldset>
      <fieldset class="vl-wie"><legend>Buiten deze cloud</legend>${l.linksAan ? `<label class="check"><input type="checkbox" name="link" ${l.url ? "checked" : ""}><span>Iedereen met de link<small class="muted">Een account is niet nodig. Iemand kan wel vaker antwoorden.</small></span></label>
        <label data-dagen>De link werkt <select name="dagen">${[...new Set([1, 7, 14, 30, 90].filter((d) => d < l.hooguit).concat(l.hooguit))].map((d) => `<option value="${d}" ${d === Math.min(14, l.hooguit) ? "selected" : ""}>${d === 1 ? "1 dag" : `${d} dagen`}</option>`).join("")}</select></label>`
        : `<p class="muted">${l.linksRegel ? "Delen met een link mag niet volgens de regels van deze cloud." : me().owner ? "Delen met een link staat uit." : "Delen met een link staat uit. De eigenaar van de cloud kan het aanzetten."}</p>${me().owner && !l.linksRegel ? `<button type="button" class="ghost" data-aanzetten>${icoon("link")}Links aanzetten</button>` : ""}`}</fieldset>`,
    l.status === "concept" ? "Versturen" : "Bewaren", async (form) => {
      const wie = [...form.querySelectorAll("[name=wie]:checked")].map((i) => Number(i.value));
      const r = await api(`/api/vragenlijsten/${id}/delen`, { method: "PUT", body: { wie, dagen: form.elements.link?.checked ? Number(form.elements.dagen.value) : null } });
      await opnieuw();
      if (r.url) { klaar(r); return true; }
    });
    const pas = () => { const d = form.querySelector("[data-dagen]"); if (d) d.hidden = !form.elements.link.checked; };
    form.elements.link?.addEventListener("change", pas); pas();
    form.addEventListener("click", (e) => {
      if (e.target.closest("[data-aanzetten]")) return aanzetten(id);
      const g = e.target.closest("[data-groep]"); if (!g) return;
      const leden = new Set(g.dataset.groep.split(",")); for (const i of form.querySelectorAll("[name=wie]")) if (leden.has(i.value)) i.checked = true;
    });
  }
  /** Eén keer, voor de hele cloud, met het wachtwoord van de eigenaar (src/security/account.ts). */
  function aanzetten(id) {
    venster("Delen met een link", `<label>Je wachtwoord <input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt) <input name="code" maxlength="100" autocomplete="one-time-code"></label>`, "Aanzetten", async (form) => {
      const f = form.elements; await api("/api/security/file-links", { method: "POST", body: { open: true, password: f.password.value, code: f.code.value } }); await toon(id); return true;
    }, "Hiermee zet je links aan voor je hele cloud. Dat hoeft maar één keer.");
  }
  function klaar(l) {
    const form = venster("De link", `<label>Stuur deze link door <input readonly name="url" value="${esc(l.url)}"></label><p class="muted">Hij werkt tot ${dag(l.linkTot)}. Wij sturen zelf geen mail.</p>
      <div class="row"><span class="grow"></span>${navigator.share ? `<button type="button" class="ghost" data-stuur>${icoon("delen")}Doorsturen</button>` : ""}<button type="button" class="primary" data-kopie>${icoon("kopieer")}<span>Kopiëren</span></button></div>`);
    form.querySelector("[data-kopie]").onclick = async (e) => { const k = e.currentTarget; form.elements.url.select(); try { await navigator.clipboard.writeText(l.url); k.querySelector("span").textContent = "Gekopieerd"; } catch { /* de link is geselecteerd, zelf kopiëren kan */ } };
    form.querySelector("[data-stuur]")?.addEventListener("click", () => navigator.share({ title: l.titel, url: l.url }).catch(() => {}));
  }
  return { toon };
}
