import { icoon } from "/shared/iconen.js";
import { bytes, tijd } from "/shared/weergave.js";

const PER_KEER = 5;
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { dateStyle: "medium" });

/** Het venster "Oude versies" bij een bestand: bekijken, terugzetten en een nieuwe versie uploaden (src/bestanden/versies.ts). */
export function createVersies({ api, esc, dialog, open, changed }) {
  const $ = (s) => dialog.querySelector(s);
  return async function versies(f, toon = PER_KEER, bericht = "") {
    const r = await api(`/api/bestanden/${f.id}/versies`), url = (v) => `/api/bestanden/${f.id}/versies/${v.id}/inhoud/${encodeURIComponent(f.naam)}?download=1`;
    const punt = f.naam.lastIndexOf("."), soort = punt > 0 ? f.naam.slice(punt) : "";
    const rijen = r.items.slice(0, toon).map((v, i) => `<li class="deel-rij"><span class="grow"><b>${dag(v.gewijzigd)}</b><small>${tijd(v.gewijzigd)} · ${v.grootte < 1000 ? `${v.grootte} bytes` : bytes(v.grootte)}</small></span><a class="btn ghost icoonknop" href="${esc(url(v))}" download="${esc(f.naam)}" aria-label="Deze versie downloaden">${icoon("download")}</a><button type="button" class="ghost" data-terug="${i}">Terugzetten</button></li>`).join("");
    const leeg = `<li class="files-empty">${icoon("klok")}Er zijn nog geen oude versies.</li>`;
    const meer = r.items.length > toon ? '<button type="button" class="ghost" data-meer>Meer laten zien</button>' : "";
    const wis = r.eigenaar && r.items.length ? '<button type="button" class="ghost danger" data-wis>Alles wissen</button>' : "";
    const kop = `<div class="row"><h3 class="grow">Oude versies</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
    const uitleg = `<p class="muted">Verandert dit bestand, dan blijft de vorige versie ${r.dagen} dagen bewaard. Is je ruimte bijna op, dan korter.</p>`;
    const nieuw = `<label class="primary upload metwoord">${icoon("upload")}<span>Nieuwe versie uploaden</span><input type="file" hidden accept="${esc(soort)}" aria-label="Nieuwe versie uploaden"></label>`;
    open(`${kop}<p class="muted">${esc(f.naam)}</p><ul class="files-acts">${rijen || leeg}</ul>${meer}${uitleg}<p class="${bericht ? "muted" : "error"}" role="alert" data-bericht>${esc(bericht)}</p><div class="row">${wis}<span class="grow"></span>${nieuw}</div>`);
    const zeg = (tekst, fout = true) => { const p = $("[data-bericht]"); if (p) { p.className = fout ? "error" : "muted"; p.textContent = tekst; } };
    const doe = async (werk, klaar) => { try { await werk(); changed(); if (dialog.open) await versies(f, toon, klaar); } catch (err) { zeg(err.message); } };
    $("ul").onclick = (e) => {
      const v = r.items[e.target.closest("[data-terug]")?.dataset.terug];
      if (v) doe(() => api(`/api/bestanden/${f.id}/versies/${v.id}/terugzetten`, { method: "POST", body: {} }), "Teruggezet. Wat er net nog in stond, staat nu bij de oude versies.");
    };
    $("[data-meer]")?.addEventListener("click", () => versies(f, toon + 10).catch((err) => zeg(err.message)));
    $("[data-wis]")?.addEventListener("click", () => { if (confirm("Alle oude versies van dit bestand definitief wissen? Het bestand zelf blijft staan.")) doe(() => api(`/api/bestanden/${f.id}/versies`, { method: "DELETE" }), "De oude versies zijn gewist."); });
    $("input[type=file]").onchange = (e) => {
      const file = e.target.files[0]; if (!file) return;
      const fd = new FormData(); fd.append("file", file, file.name);
      zeg("Bezig met uploaden…", false);
      doe(async () => {
        const x = await fetch(`/api/bestanden/${f.id}/versies`, { method: "POST", body: fd }), antwoord = await x.json().catch(() => ({}));
        if (!x.ok && !antwoord.uncertain) throw new Error(antwoord.error || "Uploaden lukte niet");
      }, "De nieuwe versie staat erin.");
    };
  };
}
