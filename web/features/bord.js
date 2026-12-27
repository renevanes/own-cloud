import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "./fold.js";
import { schermHoogte } from "/shared/schermhoogte.js";

const EVEN = 15;

/**
 * Taken in kolommen: per stand of per dag (takenborden.js). Een kaart verschuif je met de pijltjes of door te slepen; op de telefoon
 * zie je één kolom tegelijk. Een soort bord zegt: `kolommen()` = [[id, naam, kort?]], `begin` = de kolom die op de telefoon eerst open is, `van(taak)` =
 * in welke kolom hij hoort, `haal(vraag)` = de taken, `zet(taak, naar)`, `regel(taak)` = wat eronder staat, en als het kan `vinkje(taak, i)`, `kop()` en `druk(knop)`.
 * `open(taak)` opent het gewone venster, `kijk(taak)` = die mag je hier alleen zien.
 */
export function createBord({ esc, vak, open }) {
  const st = { soort: null, vraag: null, items: [], kolom: "", alles: new Set(), kijk: () => false };
  let beurt = 0;

  async function toon(soort, vraag, kijk) {
    if (st.soort !== soort || st.vraag !== vraag) { st.alles.clear(); st.kolom = soort.begin; vak.innerHTML = ""; }
    Object.assign(st, { soort, vraag, kijk }); vak.hidden = false; vak.dataset.soort = soort.id;
    const mijn = ++beurt;
    try {
      const items = await soort.haal(vraag);
      if (mijn !== beurt || vak.querySelector(".sleept")) return;
      st.items = items; teken();
    } catch (err) { if (mijn === beurt) vak.innerHTML = `<p class="files-empty">${esc(err.message)}</p>`; }
  }

  function kaart(t, plek, kolommen) {
    const i = st.items.indexOf(t), sub = st.soort.regel(t), dicht = st.kijk(t);
    const pijl = (stap, kant) => { const naar = kolommen[plek + stap]; return naar ? `<button type="button" class="ghost icoonknop" data-naar="${naar[0]}" data-i="${i}" aria-label="Naar ${naar[1]}: ${esc(t.titel)}" title="Naar ${naar[1]}">${icoon(kant)}</button>` : "<span></span>"; };
    const vink = st.soort.vinkje?.(t, i, dicht) ?? "", kaal = `<button type="button" class="bord-open" data-open="${i}"><b>${st.soort.stip?.(t) ?? ""}${esc(t.titel)}</b>${sub ? `<small>${sub}</small>` : ""}</button>`;
    return `<li class="bord-kaart" ${dicht ? "" : 'draggable="true"'} data-i="${i}">${vink}${dicht ? kaal : vink ? `${kaal}<span class="bord-pijlen">${pijl(-1, "links")}${pijl(1, "rechts")}</span>` : `${pijl(-1, "links")}${kaal}${pijl(1, "rechts")}`}</li>`;
  }
  function teken() {
    const klein = phoneScreen(), kolommen = st.soort.kolommen(), per = new Map(kolommen.map(([id]) => [id, st.items.filter((t) => st.soort.van(t) === id)]));
    if (!per.has(st.kolom)) st.kolom = st.soort.begin;
    const keuze = klein ? `<div class="chips bord-keuze" role="tablist">${kolommen.map(([id, naam, kort]) => `<button type="button" role="tab" aria-selected="${id === st.kolom}" data-kolom="${id}"${kort ? ` aria-label="${naam}: ${per.get(id).length}"` : ""}>${kort ?? naam} <b>${per.get(id).length}</b></button>`).join("")}</div>` : "";
    vak.innerHTML = `${st.soort.kop?.() ?? ""}${keuze}<div class="bord">${kolommen.map(([id, naam, kort], plek) => {
      if (klein && id !== st.kolom) return "";
      const rij = per.get(id), n = st.alles.has(id) ? rij.length : klein ? Math.max(4, Math.floor((schermHoogte() - (kort ? 400 : 330)) / 72)) : EVEN;
      return `<section class="bord-kolom" data-in="${id}" aria-label="${naam}">${klein && !kort ? "" : `<h3><span>${naam}</span><span class="muted">${rij.length}</span></h3>`}<ul>${rij.slice(0, n).map((t) => kaart(t, plek, kolommen)).join("") || '<li class="files-empty">Hier staat niets.</li>'}</ul>${rij.length > n ? `<button type="button" class="link" data-alles="${id}">Nog ${rij.length - n} tonen</button>` : ""}</section>`;
    }).join("")}</div>`;
    vak.querySelector(".bord-keuze [aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  const zet = (t, naar) => { if (t && st.soort.van(t) !== naar) void st.soort.zet(t, naar); };

  vak.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.kolom !== undefined) { st.kolom = b.dataset.kolom; teken(); vak.querySelector(`[data-kolom="${st.kolom}"]`).focus(); }
    else if (b.dataset.alles !== undefined) { st.alles.add(b.dataset.alles); teken(); }
    else if (b.dataset.naar !== undefined) { b.disabled = true; zet(st.items[b.dataset.i], b.dataset.naar); }
    else if (b.dataset.open) open(st.items[b.dataset.open]);
    else st.soort.druk?.(b, st.items);
  };
  // Slepen met de muis; met een vinger zijn er de pijltjes.
  let mee = null;
  const boven = (kolom) => vak.querySelectorAll(".bord-kolom").forEach((k) => k.classList.toggle("boven", k === kolom));
  vak.addEventListener("dragstart", (e) => { const li = e.target.closest?.(".bord-kaart"); if (!li) return; mee = st.items[li.dataset.i]; li.classList.add("sleept"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", mee.titel); });
  vak.addEventListener("dragover", (e) => { const k = e.target.closest?.(".bord-kolom"); if (!mee || !k) return; e.preventDefault(); boven(k); });
  vak.addEventListener("dragend", () => { mee = null; boven(null); vak.querySelector(".sleept")?.classList.remove("sleept"); });
  vak.addEventListener("drop", (e) => { const k = e.target.closest?.(".bord-kolom"); if (!mee || !k) return; e.preventDefault(); const t = mee; mee = null; boven(null); vak.querySelector(".sleept")?.classList.remove("sleept"); zet(t, k.dataset.in); });
  addEventListener("resize", () => { if (!vak.hidden && vak.offsetParent) teken(); });
  return { toon, weg: () => { beurt++; vak.hidden = true; }, /** Welke kolom je op de telefoon ziet; null = allemaal. */ kolom: () => (vak.hidden || !phoneScreen() ? null : st.kolom) };
}
