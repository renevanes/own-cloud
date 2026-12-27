import { icoon } from "/shared/iconen.js";

const KEUZE = {
  vanzelf: ["Vanzelf", "Je cloud kijkt hoe vaak je het opent."],
  snel: ["Altijd snel", "Blijft op je server staan."],
  goedkoop: ["Liever goedkoop", "Gaat zo snel mogelijk naar goedkopere opslag. Openen kan gewoon."],
};
const NAAM = { vanzelf: "vanzelf", snel: "altijd snel", goedkoop: "liever goedkoop" }, LAAG = { gewoon: "Snelle opslag", zuinig: "Goedkope opslag", archief: "Archief" };
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });

/** Het venster "Waar het bewaard wordt" bij een bestand of map (src/opslag/plek.ts): waar het staat, waarom, en zelf kiezen. */
export function createOpslagplek({ api, esc, dialog, open }) {
  return async function plek(f) {
    const r = await api(`/api/bestanden/${f.id}/opslag`);
    const straks = () => {
      if (r.dagen === null) return "Dit blijft altijd snel.";
      if (r.klein) return "Kleiner dan 1 MB, dus het blijft ook altijd op je server.";
      if (!r.server) return "Open je het, dan komt het vanzelf terug op je server.";
      return `Open je het ${r.dagen === 1 ? "1 dag" : `${r.dagen} dagen`} niet, dan gaat het van je server. Je back-ups blijven.`;
    };
    const waar = r.opslagen ? `<ul class="sv-lijst"><li><div><span class="sv-naam"><b>Je server</b></span><span class="sv-merk ${r.server ? "goed" : "onbekend"}">${r.server ? "Staat hier" : "Nu niet"}</span></div></li>${r.opslagen.map((o) => `<li><div><span class="sv-naam"><b>${esc(o.naam)}</b><small>${o.laag ? LAAG[o.laag] : o.bereikbaar ? "Nog niet" : "Geeft nu geen antwoord"}</small></span></div></li>`).join("")}</ul>
      <p>${r.gebruik?.dagen ? `Voor het laatst geopend op ${dag(r.gebruik.laatst)}, op ${r.gebruik.dagen === 1 ? "1 dag" : `${r.gebruik.dagen} verschillende dagen`}. ` : r.gebruik ? `Al sinds ${dag(r.gebruik.laatst)} niet gebruikt. ` : ""}${straks()}</p>`
      : r.buiten ? `<p class="muted">Je keuze geldt voor alles in deze map, ook wat er later bij komt.</p>` : `<p class="muted">Je cloud bewaart alles op je eigen server. Deze keuze telt zodra je er opslag buiten je server bij hebt.</p>`;
    open(`<form><div class="row"><h3 class="grow">Waar het bewaard wordt</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div><p class="muted">${esc(f.naam)}</p>${waar}
      ${Object.keys(KEUZE).map((k) => `<label class="check os-wijze"><input type="radio" name="keuze" value="${k}" ${r.keuze === k ? "checked" : ""}><span>${KEUZE[k][0]}<small>${k === "vanzelf" && r.van ? `Zoals de map ${esc(r.van.naam)}: ${NAAM[r.van.keuze]}.` : KEUZE[k][1]}</small></span></label>`).join("")}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const form = dialog.querySelector("form");
    form.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/bestanden/${f.id}/opslag`, { method: "PUT", body: { keuze: form.elements.keuze.value } }); dialog.close(); } catch (err) { form.querySelector(".error").textContent = err.message; } };
  };
}
