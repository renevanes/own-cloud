import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { dagTekst } from "./taken.js";
import { schermHoogte } from "/shared/schermhoogte.js";

export const STANDEN = { "": "Te doen", bezig: "Bezig", wacht: "Wacht op iets" };
const KOLOMMEN = [...Object.entries(STANDEN), ["klaar", "Klaar"]];
const EVEN = 15;

/**
 * Een takenlijst als bord: een kolom per stand. Een kaart verschuif je met de pijltjes of door te slepen; op de telefoon zie je
 * één kolom tegelijk. `open(taak)` opent het gewone venster, `klaar()` ververst de rest van de app na een wijziging.
 */
export function createBord({ api, esc, vak, open, klaar }) {
  const st = { lijst: null, items: [], kolom: "", alles: new Set(), kijk: false };
  let beurt = 0;
  const kolomVan = (t) => (t.klaar ? "klaar" : t.stand ?? "");

  async function toon(lijst, kijk) {
    if (st.lijst !== lijst) { st.alles.clear(); st.kolom = ""; vak.innerHTML = ""; }
    st.lijst = lijst; st.kijk = kijk; vak.hidden = false;
    const mijn = ++beurt;
    try {
      const [doen, af] = await Promise.all([api(`/api/taken?lijst=${lijst}&aantal=200`), api(`/api/taken?lijst=${lijst}&klaar=1&aantal=20`)]);
      if (mijn !== beurt || vak.querySelector(".sleept")) return;
      st.items = [...doen.items, ...af.items]; teken();
    } catch (err) { if (mijn === beurt) vak.innerHTML = `<p class="files-empty">${esc(err.message)}</p>`; }
  }

  function kaart(t, k) {
    const i = st.items.indexOf(t), plek = KOLOMMEN.findIndex(([id]) => id === k);
    const sub = [t.voor ? `${icoon("persoon", "klein")}${esc(t.voor.naam)}` : "", t.datum ? esc(dagTekst(t.datum)) : "", t.reacties ? `${icoon("vraag", "klein")}${t.reacties}` : ""].filter(Boolean).join(" · ");
    const pijl = (stap, kant) => { const naar = KOLOMMEN[plek + stap]; return naar ? `<button type="button" class="ghost icoonknop" data-naar="${naar[0]}" data-i="${i}" aria-label="Naar ${naar[1]}: ${esc(t.titel)}" title="Naar ${naar[1]}">${icoon(kant)}</button>` : "<span></span>"; };
    return `<li class="bord-kaart" ${st.kijk ? "" : 'draggable="true"'} data-i="${i}">${st.kijk ? "" : pijl(-1, "links")}<button type="button" class="bord-open" data-open="${i}"><b>${esc(t.titel)}</b>${sub ? `<small>${sub}</small>` : ""}</button>${st.kijk ? "" : pijl(1, "rechts")}</li>`;
  }
  function teken() {
    const klein = phoneScreen(), per = new Map(KOLOMMEN.map(([id]) => [id, st.items.filter((t) => kolomVan(t) === id)]));
    const keuze = klein ? `<div class="chips bord-keuze" role="tablist">${KOLOMMEN.map(([id, naam]) => `<button type="button" role="tab" aria-selected="${id === st.kolom}" data-kolom="${id}">${naam} <b>${per.get(id).length}</b></button>`).join("")}</div>` : "";
    vak.innerHTML = `${keuze}<div class="bord">${KOLOMMEN.filter(([id]) => !klein || id === st.kolom).map(([id, naam]) => {
      const rij = per.get(id), n = st.alles.has(id) ? rij.length : klein ? Math.max(4, Math.floor((schermHoogte() - 330) / 66)) : EVEN;
      return `<section class="bord-kolom" data-in="${id}" aria-label="${naam}">${klein ? "" : `<h3>${naam}<span class="muted">${rij.length}</span></h3>`}<ul>${rij.slice(0, n).map((t) => kaart(t, id)).join("") || '<li class="files-empty">Hier staat niets.</li>'}</ul>${rij.length > n ? `<button type="button" class="link" data-alles="${id}">Nog ${rij.length - n} tonen</button>` : ""}</section>`;
    }).join("")}</div>`;
  }

  async function zet(t, naar) {
    if (!t || kolomVan(t) === naar) return;
    const doe = (pad, method, body) => api(`/api/taken/${t.id}${pad}`, { method, body });
    try {
      if (naar === "klaar") {
        const r = await doe("/klaar", "POST", { klaar: true, datum: t.datum });
        if (!r.klaar) melding(`Afgevinkt. Volgende keer: ${dagTekst(r.datum)}.`);
      } else { if (t.klaar) await doe("/klaar", "POST", { klaar: false }); await doe("", "PATCH", { stand: naar }); }
    } catch (err) { melding(err.message); }
    await klaar();
  }

  vak.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.kolom !== undefined) { st.kolom = b.dataset.kolom; teken(); vak.querySelector(`[data-kolom="${st.kolom}"]`).focus(); }
    else if (b.dataset.alles !== undefined) { st.alles.add(b.dataset.alles); teken(); }
    else if (b.dataset.naar !== undefined) { b.disabled = true; void zet(st.items[b.dataset.i], b.dataset.naar); }
    else if (b.dataset.open) open(st.items[b.dataset.open]);
  };
  // Slepen met de muis; met een vinger zijn er de pijltjes.
  let mee = null;
  const boven = (kolom) => vak.querySelectorAll(".bord-kolom").forEach((k) => k.classList.toggle("boven", k === kolom));
  vak.addEventListener("dragstart", (e) => { const li = e.target.closest?.(".bord-kaart"); if (!li) return; mee = st.items[li.dataset.i]; li.classList.add("sleept"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", mee.titel); });
  vak.addEventListener("dragover", (e) => { const k = e.target.closest?.(".bord-kolom"); if (!mee || !k) return; e.preventDefault(); boven(k); });
  vak.addEventListener("dragend", () => { mee = null; boven(null); vak.querySelector(".sleept")?.classList.remove("sleept"); });
  vak.addEventListener("drop", (e) => { const k = e.target.closest?.(".bord-kolom"); if (!mee || !k) return; e.preventDefault(); const t = mee; mee = null; boven(null); vak.querySelector(".sleept")?.classList.remove("sleept"); void zet(t, k.dataset.in); });
  addEventListener("resize", () => { if (!vak.hidden && vak.offsetParent) teken(); });
  return { toon, weg: () => { beurt++; vak.hidden = true; } };
}
