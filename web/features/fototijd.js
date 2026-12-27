import { tijd, weergave } from "/shared/weergave.js";
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/** Tijd van foto's (src/photos/opnametijd.ts en fototijd.ts): hoe je cloud weet hoe laat het was, en welke foto's van eerder zijn rechtgezet. */
function maak({ api, esc, section, houdBij }) {
  const root = section("fototijd", "Tijd van foto's"); let s = null, fout = "", bezig = false;
  const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { dateStyle: "medium", timeStyle: "short", hour12: weergave().klok === "12" });
  const dag = (ms) => new Date(ms).toDateString();
  const laad = async () => { try { s = await api("/api/photos/tijd"); fout = ""; } catch (err) { s = null; fout = err.status === 404 ? "Je servers worden nog bijgewerkt. Dit kan daarna." : err.message; } };

  function eerder() {
    if (s.nog) return `<p role="status">${s.nog === 1 ? "Je cloud kijkt nog 1 foto na." : `Je cloud kijkt je eerdere foto's na. Nog ${s.nog.toLocaleString("nl-NL")} te gaan.`}</p>`;
    return s.aantal ? "" : `<p role="status">Je eerdere foto's zijn nagekeken. Er hoefde niets te veranderen.</p>`;
  }
  function teken() {
    if (!s) { root.innerHTML = `<h2>Tijd van foto's</h2><p class="error" role="alert">${esc(fout)}</p>`; return; }
    const plaats = s.zone.split("/").pop().replaceAll("_", " ");
    root.innerHTML = `<h2>Tijd van foto's</h2>
      <p>Een camera schrijft op hoe laat het was, maar niet altijd in welke tijdzone. Zegt de foto dat niet zelf, dan kijkt je cloud naar de plek waar hij gemaakt is. Is die er ook niet, dan geldt de tijd in ${esc(plaats)}.</p>
      ${eerder()}
      ${s.aantal ? `<p role="status">${s.oud ? "Je eerdere foto's hebben weer hun oude tijd." : s.aantal === 1 ? "Bij 1 foto stond de tijd verkeerd. Die is rechtgezet." : `Bij ${s.aantal.toLocaleString("nl-NL")} foto's stond de tijd verkeerd. Die zijn rechtgezet.`}</p>
      <ul class="feature-list">${s.voorbeelden.map((f) => `<li><span class="tegel album">${f.has_thumb ? `<img src="/api/photos/${Number(f.id)}/thumb" alt="" loading="lazy">` : icoon("foto")}</span><span class="grow"><b>${esc(f.filename)}</b><small>Eerst ${moment(f.was)}, goed is ${dag(f.was) === dag(f.werd) ? tijd(f.werd) : moment(f.werd)}</small></span></li>`).join("")}</ul>
      <div class="row-actions"><button type="button" class="${s.oud ? "primary" : "ghost"}">${s.oud ? "Weer rechtzetten" : "Oude tijden terugzetten"}</button></div>` : ""}
      <p class="muted">Een datum die je zelf koos blijft altijd staan. Klopt er een niet, kies de foto dan bij Foto's en tik op Datum wijzigen.</p><p class="error" role="alert"></p>`;
    const knop = root.querySelector("button"); if (knop) knop.onclick = () => zet(!s.oud, knop);
  }
  async function zet(oud, knop) {
    knop.disabled = bezig = true;
    try { s = await api("/api/photos/tijd", { method: "PUT", body: { oud } }); teken(); melding(oud ? "De oude tijden staan er weer." : "De tijden zijn weer rechtgezet."); }
    catch (err) { knop.disabled = false; root.querySelector(".error").textContent = err.message; } finally { bezig = false; }
  }
  houdBij("fototijd", async () => { if (bezig) return true; await laad(); if (!bezig) teken(); return !!s?.nog; });
  return { async open(naam) { if (naam === "fototijd") { await laad(); teken(); } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => d.open(naam) };
