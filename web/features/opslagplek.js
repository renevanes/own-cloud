import { icoon } from "/shared/iconen.js";
import { bedrag } from "./archief.js";

const KEUZE = {
  vanzelf: ["Vanzelf", "Je cloud kijkt hoe vaak je het opent."],
  snel: ["Altijd snel", "Blijft op je server staan."],
  goedkoop: ["Liever goedkoop", "Gaat zo snel mogelijk naar goedkopere opslag. Openen kan gewoon."],
  archief: ["Archief", "Van je server af. Openen kan altijd, en duurt hooguit iets langer."],
  diep: ["Diep archief", "Het goedkoopst. Eerst terughalen, en dat kan een dag duren."],
  gewoon: ["Niet in het archief", "Gaat niet mee met de map waar het in staat."],
};
const NAAM = { vanzelf: "vanzelf", snel: "altijd snel", gewoon: "niet in het archief", goedkoop: "liever goedkoop", archief: "archief", diep: "diep archief" }, LAAG = { gewoon: "Snelle opslag", zuinig: "Goedkope opslag", archief: "Diep archief" };
const OPENT = { meteen: "Opent meteen", ophalen: "Opent iets later", wachten: "Eerst terughalen" };
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });

/** Het venster "Waar het bewaard wordt" bij een bestand of map (src/opslag/plek.ts): waar het staat, wat dat kost, hoe snel het opent, en zelf kiezen. */
export function createOpslagplek({ api, esc, dialog, open, klaar = () => {} }) {
  return async function plek(f) {
    const r = await api(`/api/bestanden/${f.id}/opslag`), kosten = r.opslagen?.filter((o) => o.kosten !== null), som = kosten?.reduce((a, o) => a + o.kosten, 0);
    const straks = () => {
      if (r.archief) return r.server ? "Zodra er twee andere kopieën zijn gaat het van je server." : r.opent === "wachten" ? r.terugKost === null ? "Terughalen duurt een paar minuten tot een dag." : `Terughalen duurt een paar minuten tot een dag. Dat kost ${bedrag(r.terugKost)}.` : "Open je het, dan staat het daarna een week op je server.";
      if (r.dagen === null) return "Dit blijft altijd snel.";
      if (r.klein) return "Kleiner dan 1 MB, dus het blijft ook altijd op je server.";
      if (!r.server) return "Open je het, dan komt het vanzelf terug op je server.";
      return `Open je het ${r.dagen === 1 ? "1 dag" : `${r.dagen} dagen`} niet, dan gaat het van je server. Je back-ups blijven.`;
    };
    const waar = r.opslagen ? `<ul class="sv-lijst"><li><div><span class="sv-naam"><b>Je server</b></span><span class="sv-merk ${r.server ? "goed" : "onbekend"}">${r.server ? "Staat hier" : "Nu niet"}</span></div></li>${r.opslagen.map((o) => `<li><div><span class="sv-naam"><b>${esc(o.naam)}</b><small>${o.laag ? LAAG[o.laag] : o.bereikbaar ? "Nog niet" : "Geeft nu geen antwoord"}</small></span></div></li>`).join("")}</ul>
      <p><b>${r.komt ? "Wordt teruggehaald" : OPENT[r.opent]}.</b> ${kosten.length ? `Buiten je server kost dit ${bedrag(som)} per maand, zonder btw.` : ""}</p>
      <p>${r.ook ? "Dezelfde inhoud staat ook ergens waar die niet in het diepe archief mag. Daarom blijft er een kopie die meteen opent. " : ""}${r.gebruik?.dagen ? `Voor het laatst geopend op ${dag(r.gebruik.laatst)}, op ${r.gebruik.dagen === 1 ? "1 dag" : `${r.gebruik.dagen} verschillende dagen`}. ` : r.gebruik && !r.archief ? `Al sinds ${dag(r.gebruik.laatst)} niet gebruikt. ` : ""}${straks()}</p>`
      : r.buiten ? `<p class="muted">Je keuze geldt voor alles in deze map, ook wat er later bij komt.</p>` : `<p class="muted">Je cloud bewaart alles op je eigen server. Deze keuze telt zodra je er opslag buiten je server bij hebt.</p>`;
    const kan = (k) => r.keuze === k || (k === "archief" ? r.kan.archief : k === "diep" ? r.kan.diep : k !== "gewoon" || ["archief", "diep"].includes(r.van?.keuze));
    open(`<form><div class="row"><h3 class="grow">Waar het bewaard wordt</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div><p class="muted">${esc(f.naam)}</p>${waar}
      ${Object.keys(KEUZE).filter(kan).map((k) => `<label class="check os-wijze"><input type="radio" name="keuze" value="${k}" ${r.keuze === k ? "checked" : ""}><span>${KEUZE[k][0]}<small>${k === "vanzelf" && r.van ? `Zoals de map ${esc(r.van.naam)}: ${NAAM[r.van.keuze]}.` : KEUZE[k][1]}</small></span></label>`).join("")}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const form = dialog.querySelector("form");
    form.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/bestanden/${f.id}/opslag`, { method: "PUT", body: { keuze: form.elements.keuze.value } }); dialog.close(); klaar(); } catch (err) { form.querySelector(".error").textContent = err.message; } };
  };
}
