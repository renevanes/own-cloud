import { foldSections } from "./fold.js";
export function createResourceTools({ api, esc, me, section }) {
  const root = section("opslag", "Limieten en spamcontrole"); document.querySelector('#settingsNav [data-sec="opslag"]').setAttribute("data-owner", "");
  const fold = {};
  async function render() {
    if (!me().owner) return;
    try {
      const [r, spam] = await Promise.all([api("/api/admin/resources"), api("/api/mail/filter")]);
      root.innerHTML = `<h2>Limieten en spamcontrole</h2><p>Vrij op deze server: ${(r.freeBytes / 1e9).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} GB. Waar de ruimte aan opgaat zie je bij <a href="#instellingen/opslaggebruik">Opslag</a>.</p><p class="error" role="status"></p><h3>Opslag per persoon</h3><p>Alles wat iemand bewaart telt mee: mail, foto's en bestanden. Voor één persoon stel je het in bij <a href="#instellingen/gebruikers">Gebruikers</a>.</p><form id="quotaForm" class="form narrow-form"><label>Standaard voor iedereen, in GB (0 = geen limiet)<input name="limit" type="number" min="0" step="0.001" required value="${r.defaultLimitBytes / 1e9}"></label><button class="primary">Limiet opslaan</button></form><h3>Werk dat nog wacht</h3><ul class="feature-list">${r.imports.map((j) => `<li>Import · gebruiker ${j.user_id} · ${esc(j.status)} · ${j.count}</li>`).join("")}${r.outbox.map((j) => `<li>Postvak uit · ${esc(j.status)} · ${j.count}</li>`).join("")}${r.imports.length + r.outbox.length ? "" : "<li>Er wacht niets.</li>"}</ul><h3>Spamcontrole</h3><p>Je cloud controleert bij elk binnenkomend bericht of de afzender echt is (SPF, DKIM en DMARC). Mail die het domein van de afzender zelf laat weigeren, gaat naar Spam. Met Geen spam bij een bericht vertrouw je die afzender voortaan. Daarnaast heeft iedereen een eigen filter dat van zijn mail leert, bij <a href="#instellingen/spam">Spam en nepmail</a>.</p><p>Extra kun je de Rspamd-service van je eigen server gebruiken. Als die hapert blijft mail bewaard; de controle krijgt dan de status ‘niet beschikbaar’.</p><form id="spamForm" class="form narrow-form"><label class="check"><input type="checkbox" name="senderCheck" ${spam.senderCheck === false ? "" : "checked"}> Afzender controleren</label><label>Adres van je Rspamd-service (leeg = uit)<input name="url" type="url" value="${esc(spam.url ?? "")}"></label><label>Spam vanaf deze score<input name="threshold" type="number" min="0" max="100" step="0.1" value="${spam.threshold}" required></label><button class="primary">Spamcontrole opslaan</button></form>`;
      foldSections(root, fold);
      const status = root.querySelector('[role="status"]');
      const form = root.querySelector("#quotaForm");
      form.onsubmit = async (e) => { e.preventDefault(); try { await api("/api/admin/resources", { method: "PUT", body: { bytes: Math.round(Number(form.elements.limit.value) * 1e9) } }); status.textContent = "Limiet opgeslagen."; } catch (err) { status.textContent = err.message; } };
      root.querySelector("#spamForm").onsubmit = async (e) => { e.preventDefault(); try { await api("/api/mail/filter", { method: "PUT", body: { url: e.target.elements.url.value, threshold: Number(e.target.elements.threshold.value), senderCheck: e.target.elements.senderCheck.checked } }); status.textContent = "Spamcontrole opgeslagen."; } catch (err) { status.textContent = err.message; } };
    } catch (err) { root.textContent = err.message; }
  }
  /** Hoeveel opslag één persoon krijgt (bij Gebruikers). */
  function quota(user, standard, done) {
    const gb = (n) => `${(n / 1e9).toLocaleString("nl-NL", { maximumFractionDigits: 3 })} GB`, own = user.ownLimit ? user.limit : null;
    const sizes = [...new Set([5, 10, 25, 50, 100, 250, 500, 1000].map((n) => n * 1e9).concat(own || []))].sort((a, b) => a - b);
    const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.innerHTML = `<form><h3>Opslag voor ${esc(user.name)}</h3><p class="muted">Nu in gebruik: ${gb(user.storage.total)}</p><label>Hoeveel mag ${esc(user.name)} bewaren?<select name="limit"><option value="">Standaard (${standard ? gb(standard) : "geen limiet"})</option><option value="0" ${own === 0 ? "selected" : ""}>Geen limiet</option>${sizes.map((n) => `<option value="${n}" ${own === n ? "selected" : ""}>${gb(n)}</option>`).join("")}</select></label>
      <p class="muted">Is het vol, dan komen er geen nieuwe foto's, bestanden en mail bij. Wat er al staat, blijft staan.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost">Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    dialog.querySelector(".ghost").onclick = () => dialog.close();
    dialog.querySelector("form").onsubmit = async (e) => {
      e.preventDefault(); const v = e.target.elements.limit.value;
      try { await api("/api/admin/resources", { method: "PUT", body: { userId: user.id, bytes: v === "" ? null : Number(v) } }); dialog.close(); done(); } catch (err) { dialog.querySelector(".error").textContent = err.message; }
    };
    dialog.showModal();
  }
  return { quota, show: (name) => name === "opslag" ? render() : undefined };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createResourceTools, instellingen: (d, naam) => d.show(naam) };
