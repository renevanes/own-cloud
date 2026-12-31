/** Mail en agenda uit een bestand halen. */
import { phoneScreen } from "../features/fold.js";
import { melding } from "../features/melding.js";
import { $, $$, api, esc, fmtSize } from "./basis.js";
import { features } from "./onderdelen.js";

const CHUNK = 8 * 1024 * 1024;
const pending = new Map(); // naam|grootte → File
let importLoopt = false;

export async function loadUploads() {
  features.omgevingen.importKeuze($("#importOmgeving"));
  const ups = await api("/api/import/uploads");
  for (const f of pending.values()) if (!ups.some((u) => u.name === f.name && u.size === f.size)) ups.push({ name: f.name, size: f.size, received: 0, local: true });
  $("#uploadList").innerHTML = ups.map((u) => {
    const pct = Math.floor((u.received / u.size) * 100);
    const waiting = u.received < u.size && !pending.has(u.name + "|" + u.size);
    return `<li><span>${esc(u.name)}</span><span class="size">${fmtSize(u.size)}</span><span class="muted">${u.received >= u.size ? "klaar" : waiting ? "onderbroken — kies het bestand opnieuw" : pct + "%"}</span><span class="bar"><i style="width:${pct}%"></i></span>${u.id ? `<button class="ghost danger" data-remove-upload="${esc(u.id)}">Verwijderen</button>` : ""}</li>`;
  }).join("");
  // Heb je de export al, dan hoeft de uitleg op de telefoon niet meer open.
  if (ups.length) uitlegDicht();
  $("#startImport").disabled = !ups.length || ups.some((u) => u.received < u.size);
  $("#uploadList").onclick = async (e) => { const b = e.target.closest("[data-remove-upload]"); if (!b || !confirm("Deze upload verwijderen?")) return; try { await api(`/api/import/uploads/${b.dataset.removeUpload}`, { method: "DELETE" }); await loadUploads(); } catch (err) { melding(err.message); } };
  const st = await api("/api/import/status");
  if (st.progress) renderImport(st);
  const r = await api("/api/import/ruimte"), stil = r.onbekend ?? [];
  $("#importRuimte").textContent = [r.server ? `Elke server bewaart wat je importeert. De minste ruimte is er op ${r.server}: ${fmtSize(r.vrij)} vrij.` : `Je hebt ${fmtSize(r.vrij)} vrij.`,
    "Een zip heeft tijdens het importeren ongeveer twee keer zijn eigen grootte nodig.",
    stil.length ? (stil.length === 1 ? `${stil[0]} zegt nu niet hoeveel er vrij is. Of het daar past is dus niet zeker.` : `Deze servers zeggen nu niet hoeveel er vrij is: ${stil.join(", ")}. Of het daar past is dus niet zeker.`) : ""].filter(Boolean).join(" ");
}

const uitlegDicht = () => { for (const uitleg of $$("details#importUitleg, details#importApple")) uitleg.open = false; };

async function uploadFile(file) {
  const key = file.name + "|" + file.size;
  pending.set(key, file);
  let meta = await api("/api/import/uploads", { method: "POST", body: { name: file.name, size: file.size } });
  let offset = meta.received;
  while (offset < file.size) {
    const blob = file.slice(offset, offset + CHUNK);
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await fetch(`/api/import/uploads/${meta.id}?offset=${offset}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: blob });
        const j = await r.json();
        if (r.status === 409) { offset = j.received; break; }
        if (!r.ok) throw new Error(j.error);
        offset = j.received;
        break;
      } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
      }
    }
    const li = [...$$("#uploadList li")].find((x) => x.firstElementChild.textContent === file.name);
    if (li) { li.querySelector(".bar i").style.width = Math.floor((offset / file.size) * 100) + "%"; li.children[2].textContent = Math.floor((offset / file.size) * 100) + "%"; }
  }
  pending.delete(key);
}

export function initImport() {
  const dz = $("#dropzone");
  const take = async (files) => {
    const list = [...files].filter((f) => /\.(zip|mbox|eml|ics|vcf|csv)$/i.test(f.name));
    if (!list.length) return alert("Kies de zip-bestanden van Google of Apple (of .mbox, .eml, .ics, .vcf of .csv).");
    for (const f of list) pending.set(f.name + "|" + f.size, f);
    await loadUploads();
    for (const f of list) { try { await uploadFile(f); } catch (e) { melding(`${f.name}: ${e.message}`); } }
    loadUploads();
  };
  $("#takeoutInput").onchange = (e) => take(e.target.files);
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("over"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("over"); take(e.dataTransfer.files); });
  $("#startImport").onclick = async () => {
    try { await api("/api/import/start", { method: "POST", body: { map: $("#importMap").value, omgeving: Number($("#importOmgeving select").value) || undefined } }); await kijkImport(); }
    catch (e) { melding(e.message); }
  };
}

async function kijkImport() {
  const st = await api("/api/import/status"), liep = importLoopt;
  renderImport(st);
  if (liep && !st.running) await loadUploads();
  return st.running;
}

const log = (p) => `<ul>${p.log.slice(-8).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
function renderImport(st) {
  const p = st.progress, el = $("#importProgress");
  // Loopt er een, dan hoeft er op de telefoon niets anders te staan dan de stand (style.css).
  if (p && !importLoopt) uitlegDicht();
  importLoopt = !!st.running; el.closest(".settings-sec").classList.toggle("import-loopt", importLoopt);
  if (!p) return;
  const open = [...el.querySelectorAll(".import-mis[open]")].map((d) => ("log" in d.dataset ? "[data-log]" : ":not([data-log])"));
  el.hidden = false;
  const phase = st.error ? `Gestopt: ${st.error}` : st.stil ? "Stilgezet door de eigenaar van je cloud. Wat al binnen is blijft staan." : st.wachtTot ? `Wacht even omdat je cloud onverwacht stopte. Gaat verder om ${new Date(st.wachtTot).toLocaleTimeString("nl-NL", { hour: "numeric", minute: "2-digit" })}.` : st.running ? `Bezig met ${p.phase}${p.file ? ` — ${p.file}` : ""}…` : "Klaar met importeren";
  el.innerHTML = `<div class="phase">${esc(phase)}</div>
    <div class="counters"><div><b>${p.mail.added}</b>mails${p.mail.skipped ? ` · ${p.mail.skipped} al aanwezig` : ""}</div>
    <div><b>${p.calendar.added + p.calendar.updated}</b>afspraken in ${p.calendar.calendars} agenda${p.calendar.calendars === 1 ? "" : "'s"}</div>
    <div><b>${p.photos.added}</b>foto's en video's${p.photos.duplicates ? ` · ${p.photos.duplicates} al aanwezig` : ""}</div>${p.contacts ? `
    <div><b>${p.contacts.added}</b>contacten${p.contacts.skipped ? ` · ${p.contacts.skipped} al aanwezig` : ""}</div>` : ""}${p.notes ? `
    <div><b>${p.notes.added}</b>notities${p.notes.skipped ? ` · ${p.notes.skipped} al aanwezig` : ""}</div>` : ""}${p.tasks ? `
    <div><b>${p.tasks.added}</b>taken${p.tasks.skipped ? ` · ${p.tasks.skipped} al aanwezig` : ""}</div>` : ""}${p.files ? `
    <div><b>${p.files.added + p.files.updated}</b>bestanden${p.files.skipped ? ` · ${p.files.skipped} al aanwezig` : ""}</div>` : ""}</div>
    ${p.mislukt?.length ? `<details class="import-mis"><summary>Dit ging niet mee</summary><ul>${p.mislukt.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></details>` : ""}
    ${!p.log.length ? "" : phoneScreen() ? `<details class="import-mis" data-log><summary>Wat er gebeurde</summary>${log(p)}</details>` : log(p)}
    ${st.running ? '<button class="ghost danger" data-import-action="cancel">Import stoppen</button>' : ['paused', 'cancelled'].includes(st.status) ? '<button class="ghost" data-import-action="resume">Opnieuw proberen</button>' : ""}`;
  for (const wat of open) el.querySelector(`.import-mis${wat}`)?.setAttribute("open", "");
  el.querySelector("[data-import-action]")?.addEventListener("click", async (e) => { try { await api(`/api/import/jobs/${st.id}/${e.target.dataset.importAction}`, { method: "POST", body: {} }); renderImport(await api("/api/import/status")); } catch (err) { melding(err.message); } });
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startImporteren() {
  features.verversen.houdBij("importeren", (knop) => (knop ? loadUploads() : kijkImport()));
}
