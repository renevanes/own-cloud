import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";
import { dagVan } from "./taken.js";

/**
 * Herinneringen: foto's van deze dag in eerdere jaren (src/photos/herinneringen.ts). Bovenaan Foto's één rij kaartjes, op Vandaag één
 * regel. Wat je niet wilt terugzien verberg je hier: een dag, een persoon of alles.
 */
const geleden = (n) => (n === 1 ? "1 jaar geleden" : `${n} jaar geleden`);
const datum = (dag, met = {}) => { const [j, m, d] = dag.split("-").map(Number); return new Date(j, m - 1, d).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...met }); };

function createHerinneringen({ api, esc, openers }) {
  const rij = document.createElement("section"); rij.id = "herinneringen"; rij.hidden = true; document.querySelector("#albumBar").after(rij);
  const dlg = document.createElement("dialog"); dlg.id = "herinneringDlg"; dlg.className = "dlg"; document.body.append(dlg);
  let st = { rond: false, items: [], keuzes: null }, voor = dagVan(new Date());

  const haal = async () => { voor = dagVan(new Date()); return api(`/api/photos/herinneringen?dag=${voor}`); };
  const beeld = (h) => (h.beeld ? `<img src="/api/photos/${Number(h.beeld)}/thumb${h.bewerkt ? `?v=${Number(h.bewerkt)}` : ""}" alt="" loading="lazy">` : icoon("foto"));
  const kop = (s) => (s.rond ? "Rond deze dag" : "Op deze dag");
  async function toon(jaar) {
    try {
      const fotos = await api(`/api/photos/herinneringen/fotos?dag=${voor}${jaar ? `&jaar=${jaar}` : ""}`);
      if (fotos.length) openers.fotos(fotos[0], fotos); else melding("Deze foto's zijn er niet meer.");
    } catch (err) { melding(err.message); }
  }

  // ───────── Bij Foto's ─────────
  function teken() {
    rij.hidden = !st.items.length; if (rij.hidden) return;
    rij.innerHTML = `<div class="zoek-kop"><h3>${kop(st)}</h3><button type="button" class="ghost icoonknop" data-kies aria-label="Herinneringen kiezen">${icoon("puntjes")}</button></div>
      <div class="herinner-rij">${st.items.map((h) => `<button type="button" data-jaar="${h.jaar}">${beeld(h)}<span><b>${geleden(h.geleden)}</b><small>${esc(h.plek ?? datum(h.dag, { year: "numeric" }))}</small></span></button>`).join("")}</div>`;
  }
  rij.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if ("kies" in b.dataset) kiezen(); else toon(b.dataset.jaar); };
  async function ververs() { try { st = await haal(); } catch { st = { ...st, items: [] }; } teken(); } // oudere cloud: dan zonder

  // ───────── Kiezen wat je niet terug wilt zien ─────────
  async function bewaar(wijziging) { await api("/api/photos/herinneringen", { method: "PUT", body: wijziging }); await ververs(); }
  async function kiezen() {
    const [k, gezichten] = await Promise.all([haal().catch(() => st), api("/api/faces").catch(() => null)]); st = k; teken();
    const mensen = gezichten?.enabled ? gezichten.people : [], weg = st.keuzes?.dagen ?? [];
    dlg.innerHTML = `<div class="row"><h2 class="grow">Herinneringen</h2><button type="button" class="ghost" data-dicht>Sluiten</button></div>
      ${st.items.length ? `<h3>Niet meer laten zien</h3><ul class="file-list">${st.items.map((h) => `<li><div class="file-row"><span class="tegel album">${beeld(h)}</span><span class="grow"><b>${esc(datum(h.dag, { year: "numeric" }))}</b><small>${h.aantal === 1 ? "1 foto" : `${h.aantal} foto's`}${h.plek ? `, ${esc(h.plek)}` : ""}</small></span><button type="button" class="ghost" data-dag="${esc(h.dag)}" aria-label="Verbergen: ${esc(datum(h.dag, { year: "numeric" }))}">Verbergen</button></div></li>`).join("")}</ul>` : ""}
      ${mensen.length ? `<h3>Personen verbergen</h3><div class="herinner-mensen">${mensen.map((p) => `<label class="check"><input type="checkbox" data-persoon="${Number(p.id)}" ${st.keuzes?.personen.includes(p.id) ? "checked" : ""}>${esc(p.name)}</label>`).join("")}</div>` : ""}
      ${weg.length ? `<p><button type="button" class="ghost" data-terug>${weg.length === 1 ? "1 verborgen dag weer tonen" : `${weg.length} verborgen dagen weer tonen`}</button></p>` : ""}
      <p class="muted">Verbergen geldt hier, op Vandaag en voor de melding. De foto's zelf blijven staan.</p>
      <p class="error" role="alert"></p>`;
    if (!dlg.open) dlg.showModal();
  }
  const fout = (err) => { dlg.querySelector(".error").textContent = err.message; };
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("dicht" in b.dataset) return dlg.close();
    const dagen = st.keuzes?.dagen ?? []; b.disabled = true;
    try { await bewaar({ dagen: "terug" in b.dataset ? [] : [...new Set([...dagen, b.dataset.dag])].slice(-300) }); await kiezen(); } catch (err) { b.disabled = false; fout(err); }
  });
  dlg.addEventListener("change", async () => { try { await bewaar({ personen: [...dlg.querySelectorAll("[data-persoon]:checked")].map((x) => Number(x.dataset.persoon)) }); } catch (err) { fout(err); } });

  // ───────── Op Vandaag ─────────
  /** Eén regel in `lijst`; false als er niets te laten zien is. */
  function regel(lijst, s) {
    if (!s?.items.length) { lijst.innerHTML = ""; return false; }
    const h = s.items[0], n = s.items.reduce((som, x) => som + x.aantal, 0), aantal = n === 1 ? "1 foto" : `${n} foto's`;
    lijst.innerHTML = `<li><button type="button" class="file-row"><span class="tegel album">${beeld(h)}</span><span class="grow"><b>${kop(s)}</b><small>${geleden(h.geleden)}${h.plek ? `, ${esc(h.plek)}` : ""} · ${aantal}</small></span></button></li>`;
    lijst.querySelector("button").onclick = () => toon(); return true;
  }
  return { haal, regel, ververs };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createHerinneringen };
