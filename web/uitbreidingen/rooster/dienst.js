import { keus } from "/shared/deelscherm.js";
import { icoon } from "/shared/iconen.js";
import { dagNaam, minuten, plus, uren, van, veld } from "./blad.js";

/** Waar je op moet letten, als hele zinnen. De naam staat erbij als het over iemand gaat. */
export function letZin(l, naam) {
  const Z = { verlof: () => `${naam} heeft dan verlof.`, ziek: () => `${naam} is dan ziek gemeld.`, gevraagd: () => `${naam} vroeg voor die dag verlof aan.`, half: () => `${naam} heeft die dag een halve dag vrij.`, niet: () => `${naam} kan dan niet.`, dubbel: () => `${naam} werkt dan al.`,
    rust: () => `Tussen twee diensten zit maar ${uren(l.n)}. De wet vraagt 11 uur rust.`, lang: () => `Dit is ${uren(l.n)} werk. De wet staat hooguit 12 uur per dienst toe.`, pauze: () => `Bij deze dienst hoort minstens ${l.n} minuten pauze.`, week: () => `${naam} komt die week op ${uren(l.n)}. De wet staat hooguit 60 uur toe.` };
  return Z[l.wat]?.() ?? "";
}

/** Een dienst zetten of wijzigen. `d` is een bestaande dienst; anders een nieuwe voor `wie` op `dag`. */
export function dienstVenster({ ds, dlg, zet, esc, melding, teken }, r, { d = null, wie = null, dag }) {
  const vaak = r.vaak[0], nu = d ?? { begin: vaak?.begin ?? 540, eind: vaak?.eind ?? 1020, pauze: vaak?.pauze ?? 30, taak: vaak?.taak ?? "", notitie: "", wie };
  const form = ds.venster(`<h3>${d ? "Dienst wijzigen" : "Nieuwe dienst"}</h3>${!d && r.vaak.length > 1 ? `<div class="ds-chips" data-geen-icoon role="group" aria-label="Vaker gebruikt">${r.vaak.map((v, i) => `<button type="button" data-vaak="${i}">${[van(v), esc(v.taak)].filter(Boolean).join(" ")}</button>`).join("")}</div>` : ""}
    ${keus("wie", "Wie", [["", "Open dienst"], ...r.mensen.map((m) => [m.id, esc(m.naam)])], nu.wie ?? "")}
    ${d ? `<label>Dag<input type="date" name="dag" required value="${d.dag}"></label>` : `<fieldset class="ro-kies"><legend>Dagen</legend><div>${r.dagen.map((x) => `<label title="${dagNaam(x.dag)}"><input type="checkbox" name="dagen" value="${x.dag}" ${x.dag === dag ? "checked" : ""}><span>${dagNaam(x.dag, { weekday: "short" })}</span></label>`).join("")}</div></fieldset>`}
    <div class="ro-drie"><label>Van<input type="time" name="van" required value="${veld(nu.begin)}"></label><label>Tot<input type="time" name="tot" required value="${veld(nu.eind)}"></label><label>Pauze (min)<input name="pauze" type="number" min="0" max="600" step="5" inputmode="numeric" value="${nu.pauze}"></label></div>
    <label>Taak<input name="taak" maxlength="60" autocomplete="off" list="roTaken" value="${esc(nu.taak)}" placeholder="Bijvoorbeeld balie of avonddienst"></label><datalist id="roTaken">${r.taken.map((t) => `<option value="${esc(t)}">`).join("")}</datalist>
    <label>Notitie<input name="notitie" maxlength="500" autocomplete="off" value="${esc(nu.notitie)}" placeholder="Mag leeg blijven"></label><ul class="ro-lijstlet" role="status"></ul>`, async (f) => {
    const b = body(f); if (d) await zet(`/plan/${d.id}`, "PATCH", { ...b, dag: f.dag.value }); else { const dagen = gekozen(); if (!dagen.length) throw new Error("Kies een dag"); await zet("/plan", "POST", { ...b, rooster: r.rooster, dagen }); }
  }, { daarna: teken });
  const f = form.elements, gekozen = () => (d ? [f.dag.value] : [...form.querySelectorAll("[name=dagen]:checked")].map((x) => x.value)).filter(Boolean);
  function body(f) { const begin = minuten(f.van.value), tot = minuten(f.tot.value); return { wie: f.wie.value ? Number(f.wie.value) : null, begin, eind: tot > begin ? tot : tot + 1440, pauze: Number(f.pauze.value) || 0, taak: f.taak.value, notitie: f.notitie.value }; }
  if (d) { form.querySelector(".row").insertAdjacentHTML("afterbegin", `<button type="button" class="ghost" data-haalweg>${icoon("prullenbak")}Weghalen</button>`);
    form.querySelector("[data-haalweg]").onclick = async () => { try { const { dienst: { id, ...was } } = await zet(`/plan/${d.id}`, "DELETE"); dlg.close(); melding("Dienst weggehaald.", async () => { await zet(`/plan/${id}`, "PUT", was); await teken(); }); await teken(); } catch (e) { form.querySelector(".error").textContent = e.message; } }; }
  // Terwijl je kiest zie je of het past; opslaan kan altijd.
  let klok, beurt = 0;
  async function kijk() {
    const mij = ++beurt, dagen = gekozen(), ul = form.querySelector(".ro-lijstlet"); if (!f.van.value || !f.tot.value || !dagen.length) { ul.innerHTML = ""; return; }
    const b = body(f), naam = esc(r.mensen.find((m) => m.id === b.wie)?.naam ?? ""); let l; try { l = (await zet("/plan/kijk", "POST", { ...(d ? { id: d.id } : {}), rooster: r.rooster, wie: b.wie, dagen, begin: b.begin, eind: b.eind, pauze: b.pauze })).let; } catch { return; } if (mij !== beurt) return;
    const nacht = b.eind > 1440 ? [`Loopt door tot ${dagNaam(plus(dagen[0], 1), { weekday: "long" })}.`] : []; ul.innerHTML = [...nacht.map((t) => `<li>${icoon("klok")}<span>${t}</span></li>`), ...[...new Set(l.map((x) => `${dagen.length > 1 && !["lang", "pauze", "week"].includes(x.wat) ? `${dagNaam(x.dag, { weekday: "short" })}: ` : ""}${letZin(x, naam)}`))].map((t) => `<li class="let">${icoon("let-op")}<span>${t}</span></li>`)].join("");
  }
  form.addEventListener("input", (e) => { if (["taak", "notitie"].includes(e.target.name)) return; clearTimeout(klok); klok = setTimeout(kijk, 250); });
  form.addEventListener("click", (e) => { const v = r.vaak[e.target.closest("[data-vaak]")?.dataset.vaak]; if (!v) return; f.van.value = veld(v.begin); f.tot.value = veld(v.eind); f.pauze.value = v.pauze; f.taak.value = v.taak; kijk(); });
  kijk();
}
