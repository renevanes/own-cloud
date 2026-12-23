// Inloggen goedkeuren op je telefoon: de computer toont een getal, dat typ je in de Eigen Cloud-app (GoedkeurActivity.java).
const post = async (pad, body) => {
  const r = await fetch(pad, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || "Er ging iets mis. Probeer het opnieuw."), { status: r.status });
  return { ...data, status: r.status };
};
const wacht = (ms) => new Promise((r) => setTimeout(r, ms));

/** Laat het getal zien in `vak` en wacht op de telefoon. Geeft true als er is ingelogd, false als je het afbreekt. */
export async function loginMetTelefoon(vak, user) {
  const v = await post("/api/login/telefoon", user ? { user } : {}), tot = Date.now() + v.duurt, sleutel = { id: v.id, geheim: v.geheim };
  let gestopt = false;
  vak.innerHTML = `<p>Open de Eigen Cloud-app op je telefoon en typ daar dit getal:</p><p class="telefoon-getal" aria-live="polite"></p><p class="muted">Wachten op je telefoon…</p><button type="button" class="ghost">Annuleren</button>`;
  vak.querySelector(".telefoon-getal").textContent = v.getal;
  const stop = () => { gestopt = true; post("/api/login/telefoon/stop", sleutel).catch(() => {}); };
  vak.querySelector("button").onclick = () => { stop(); sluit(); };
  const sluit = () => { vak.hidden = true; vak.replaceChildren(); };
  vak.hidden = false; vak.querySelector("button").focus();
  try {
    while (!gestopt) {
      await wacht(1500);
      if (gestopt) return false;
      try { if ((await post("/api/login/telefoon/klaar", sleutel)).status === 200) return !gestopt; }
      // Even geen verbinding of een server die net wisselt: gewoon nog eens vragen, tot de tijd om is.
      catch (err) { if (gestopt) return false; if ([403, 410].includes(err.status) || Date.now() > tot) throw err; }
    }
    return false;
  } finally { if (!gestopt) sluit(); }
}

const app = () => { try { return JSON.parse(window.EigenPhone?.info?.() ?? "null")?.goedkeuren ?? null; } catch { return null; } };

/** Deze telefoon laten tekenen (vingerafdruk of schermvergrendeling); het antwoord komt als gebeurtenis van de app. */
const teken = (vraag) => new Promise((ja, nee) => {
  const klaar = (e) => {
    if (e.detail?.type !== "koppelen") return;
    window.removeEventListener("eigenphone", klaar);
    if (e.detail.error) nee(new Error(e.detail.error)); else ja(e.detail);
  };
  window.addEventListener("eigenphone", klaar);
  window.EigenPhone.telefoonKoppelen(vraag);
});

/** Het stuk bij Instellingen, Beveiliging. */
export async function telefoonDeel(root, { api, esc, wachtwoordvelden }) {
  const toon = (d) => {
    const hier = app(), deze = hier && d.telefoons.some((t) => t.id === hier.sleutel);
    root.innerHTML = `<p>Log op je computer in zonder wachtwoord: de computer toont een getal, dat typ je in de Eigen Cloud-app en je bevestigt met je vingerafdruk. Je wachtwoord blijft ook werken.</p><p class="error" role="alert"></p>
      <ul class="feature-list">${d.telefoons.map((t) => `<li><span class="grow">${esc(t.label)}${deze && t.id === hier.sleutel ? " (deze telefoon)" : ""}<small>Toegevoegd ${new Date(t.created).toLocaleDateString("nl-NL")}${t.lastUsed ? ` · laatst gebruikt ${new Date(t.lastUsed).toLocaleString("nl-NL")}` : ""}</small></span><button class="ghost danger" data-telefoon="${esc(t.id)}">Verwijderen</button></li>`).join("")}</ul>
      ${d.blocked ? `<p class="muted">${esc(d.blocked)}</p>` : deze ? "" : !window.EigenPhone ? `<p class="muted">Instellen doe je op je telefoon: open daar de Eigen Cloud-app en ga naar dit scherm.</p>`
        : !hier ? `<p class="muted">Werk eerst de Eigen Cloud-app bij.</p>` : !hier.kan ? `<p class="muted">Zet eerst een schermvergrendeling of vingerafdruk aan in de instellingen van je telefoon.</p>`
        : `<form class="form narrow-form">${wachtwoordvelden}<button class="primary">Deze telefoon gebruiken</button></form>`}`;
    const fout = (err) => { root.querySelector("[role=alert]").textContent = err.message; };
    const form = root.querySelector("form");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector("button"); knop.disabled = true;
      try {
        const { vraag } = await api("/api/security/telefoon/begin", { method: "POST", body: Object.fromEntries(new FormData(form)) });
        const { publicKey, handtekening, label } = await teken(vraag);
        toon({ ...d, ...await api("/api/security/telefoon", { method: "POST", body: { vraag, publicKey, handtekening, label } }) });
      } catch (err) { knop.disabled = false; fout(err); }
    };
    root.onclick = async (e) => {
      const b = e.target.closest("[data-telefoon]"); if (!b) return;
      e.stopPropagation();
      try { toon({ ...d, ...await api(`/api/security/telefoon/${b.dataset.telefoon}`, { method: "DELETE" }) }); } catch (err) { fout(err); }
    };
  };
  try { toon(await api("/api/security/telefoon")); } catch (err) { root.textContent = err.message; }
}

/** Je logt uit in de app: deze telefoon kan dan niet meer goedkeuren, dus hoort hij ook niet meer in de lijst. */
export async function telefoonWeg(api) {
  const sleutel = app()?.sleutel;
  if (sleutel) await api(`/api/security/telefoon/${sleutel}`, { method: "DELETE" }).catch(() => {});
}
