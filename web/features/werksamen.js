// Samen uren schrijven op één project, binnen Werk (src/werk/samen.ts): kiezen wie meeschrijft, uren van collega's nakijken, en zelf op hun project schrijven.
import { euro, leesEuro, uurTekst } from "/shared/werkgetallen.js";
import { dagTekst } from "./taken.js";
import { UREN_SOORT } from "./werkuren.js";

const SAMEN = "samen-"; // zo staat een project van een ander tussen de klanten in de keuzelijst
export function createWerksamen({ api, esc, st, zeg, rij, venster, dlg, probeer }) {
  const $ = (s, el = document) => el.querySelector(s), STAND = { open: "Wacht op akkoord", goed: "Akkoord", terug: "Teruggekregen" };

  /** De projecten van anderen, onderaan de keuzelijst met klanten. */
  const keuze = (gekozen) => { const l = st.samen ?? []; return l.length ? `<optgroup label="Samen met anderen">${l.map((p) => `<option value="${SAMEN}${p.id}" ${p.id === gekozen ? "selected" : ""}>${esc(p.klant)}, ${esc(p.naam)}</option>`).join("")}</optgroup>` : ""; };
  const vanAnder = (f) => f.klant.value.startsWith(SAMEN);
  /** Wat er naar de server gaat: een eigen klant met een project, of het project van een ander. */
  const waarbij = (f) => (vanAnder(f) ? { klant: null, project: f.klant.value.slice(SAMEN.length) } : { klant: f.klant.value || null, project: f.project.value || null });
  const naam = (u) => (u.samen ? `${u.samen.klant}, ${u.samen.project}` : "");
  const stand = (u) => (u.samen ? STAND[u.samen.stand] : u.door ? `Van ${esc(u.door)}` : "");

  // ───────── Op het overzicht ─────────
  const regels = () => `${st.wacht?.aantal ? rij('data-doe="samen"', "Uren van collega's nakijken", st.wacht.aantal === 1 ? "Eén regel wacht op je akkoord" : `${st.wacht.aantal} regels wachten op je akkoord`, uurTekst(st.wacht.minuten), "personen") : ""}${st.terug ? rij('data-deel-naar="uren"', "Uren teruggekregen", st.terug === 1 ? "Pas één regel aan" : `Pas ${st.terug} regels aan`, "", "let-op") : ""}`;

  async function nakijken() {
    const { items } = await api("/api/uren/samen"); if (!items.length) { if (dlg.open) dlg.close(); return; }
    // Per keer één collega op één project: dan past het op het scherm, en keur je goed wat bij elkaar hoort.
    const een = items[0], groep = items.filter((x) => x.wie === een.wie && x.project === een.project && x.klant === een.klant), toon = groep.slice(0, 7), rest = items.length - groep.length, som = (l) => uurTekst(l.reduce((n, x) => n + x.minuten, 0));
    venster(`<h3>${esc(een.wie)}</h3><p class="muted">${esc(een.klant)}, ${esc(een.project)}</p><ul class="file-list">${toon.map((x, i) => rij(`data-terug="${i}"`, esc(x.tekst) || UREN_SOORT[x.soort], dagTekst(x.dag), uurTekst(x.minuten))).join("")}</ul>
      <p class="muted">${groep.length > toon.length ? "De rest zie je hierna. " : ""}${rest ? (rest === 1 ? "Daarna nog één regel van anderen. " : `Daarna nog ${rest} regels van anderen. `) : ""}Klopt er een niet? Tik erop.</p>`, {
      knop: `Akkoord, ${som(toon)} uur`, bewaar: async () => { await api("/api/uren/samen", { method: "POST", body: { ids: toon.map((x) => x.id), goed: true } }); return () => probeer(nakijken); } });
    for (const b of dlg.querySelectorAll("[data-terug]")) b.onclick = () => terug(toon[b.dataset.terug], () => probeer(nakijken));
  }
  function terug(u, daarna) {
    venster(`<h3>Teruggeven</h3><p>${dagTekst(u.dag)}, ${uurTekst(u.minuten)} uur${u.tekst ? `<br>${esc(u.tekst)}` : ""}</p><label>Wat klopt er niet<input name="reden" maxlength="500" autocomplete="off"></label>`, {
      knop: "Teruggeven", bewaar: async (f) => { await api("/api/uren/samen", { method: "POST", body: { ids: [u.id], goed: false, reden: f.reden.value } }); return () => { zeg(`${u.wie ?? u.door} krijgt een berichtje.`); daarna?.(); }; } });
  }

  // ───────── Bij de uren zelf ─────────
  /** Uren met akkoord liggen vast voor wie ze schreef. */
  const vast = (u) => venster(`<h3>Akkoord</h3><p>Deze uren zijn goedgekeurd en liggen daarom vast. Klopt er iets niet? Vraag ${esc(u.samen.van)} om ze terug te geven.</p><p class="muted">${esc(naam(u))}, ${dagTekst(u.dag)}, ${uurTekst(u.minuten)} uur</p>`);

  // ───────── Wie schrijft er mee ─────────
  async function team(p) {
    const t = await api(`/api/projecten/${p.id}/team`);
    if (!t.mensen.length) return venster(`<h3>Samen</h3><p>Er is nog niemand anders in je cloud. Voeg eerst iemand toe bij Mijn cloud, Mensen.</p>`);
    const form = venster(`<h3>Wie schrijft er mee</h3><p class="muted">Ze zien alleen de naam van ${esc(p.naam)} en van de klant. Jij kijkt hun uren na.</p>
      ${t.groepen.length ? `<div class="chips">${t.groepen.map((g, i) => `<button type="button" data-groep="${i}">${esc(g.naam)}</button>`).join("")}</div>` : ""}
      <ul class="werk-team">${t.mensen.map((m) => `<li><label class="check"><input type="checkbox" name="lid" value="${m.id}" ${m.mee ? "checked" : ""}><span>${esc(m.naam)}${m.minuten ? `<small>${uurTekst(m.minuten)} uur akkoord</small>` : m.mee && !m.werk ? "<small>Heeft Werk nog uit staan</small>" : ""}</span></label><input data-tarief="${m.id}" inputmode="decimal" aria-label="Uurtarief van ${esc(m.naam)}" placeholder="Uurtarief" value="${m.tarief === null ? "" : euro(m.tarief, false)}" ${m.mee ? "" : "hidden"}></li>`).join("")}</ul>
      <p class="muted">Zonder uurtarief geldt dat van het project.</p>`, {
      bewaar: async () => { const leden = [...form.querySelectorAll("[name=lid]:checked")].map((el) => { const v = $(`[data-tarief="${el.value}"]`, form).value.trim(); return { id: Number(el.value), tarief: v ? leesEuro(v) : null }; }); await api(`/api/projecten/${p.id}/team`, { method: "PUT", body: { leden } }); } });
    const bij = () => { for (const el of form.querySelectorAll("[name=lid]")) $(`[data-tarief="${el.value}"]`, form).hidden = !el.checked; };
    form.addEventListener("change", bij);
    for (const b of form.querySelectorAll("[data-groep]")) b.onclick = () => { const g = t.groepen[b.dataset.groep]; for (const el of form.querySelectorAll("[name=lid]")) if (g.leden.includes(Number(el.value))) el.checked = true; bij(); };
  }
  return { keuze, vanAnder, waarbij, naam, stand, regels, nakijken, terug, vast, team };
}
