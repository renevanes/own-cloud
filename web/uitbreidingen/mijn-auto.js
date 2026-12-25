import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { dagKort, duurTekst, kaart, lokaal, maakBasis, plek } from "/shared/persoonlijk.js";

/** Waar staat mijn auto, en tot wanneer is er betaald (src/persoonlijk/eenvoudig.ts). */
function maakAuto({ root, api, esc, melding }) {
  const b = maakBasis({ root, esc }), API = "/api/mijn-auto/plekken"; let items = [];
  const kaal = ({ id: _i, gemaakt: _g, moment: _m, ...rest }) => rest, bewaar = (p, wat) => api(`${API}/${p.id}`, { method: "PUT", body: { ...kaal(p), ...wat } });
  const naam = (p) => p.notitie || (p.lat === undefined ? "Zonder plek" : "Parkeerplek"), route = (p) => (p.lat === undefined ? "" : `<a class="btn primary" href="${kaart(p.lat, p.lon)}" target="_blank" rel="noopener noreferrer">${icoon("kaart")}<span>Breng me erheen</span></a>`);

  function teken() {
    const nu = items.find((p) => !p.weg), oud = items.filter((p) => p !== nu), over = nu?.tot ? nu.tot - Date.now() : 0;
    b.teken(`${b.kop("Mijn auto")}
      <section class="ps-kaart">${nu ? `<h3>${esc(naam(nu))}</h3><p class="muted">Staat er sinds ${esc(dagKort(nu.sinds))} ${tijd(nu.sinds)}</p>${nu.tot ? `<p${over < 0 ? ' class="error"' : ""}>${over < 0 ? `Je parkeertijd is om sinds ${tijd(nu.tot)}` : `Betaald tot ${tijd(nu.tot)}, nog ${duurTekst(over)}`}</p>` : ""}<div class="row-actions">${route(nu)}${b.knop({ doe: "open", id: nu.id, icoon: "schrijf", tekst: "Wijzigen" })}${b.knop({ doe: "weg", id: nu.id, icoon: "vink", tekst: "Ik ben weggereden" })}</div>`
        : `<h3>Waar staat je auto?</h3><p class="muted">Tik op de knop als je geparkeerd hebt.</p><div class="row-actions">${b.knop({ doe: "hier", icoon: "plek", tekst: "Hier staat mijn auto", vol: true })}</div>`}</section>
      ${oud.length ? `<h3>Eerder geparkeerd</h3>${b.bladen(oud, (p) => b.rij({ id: p.id, icoon: "plek", titel: naam(p), sub: esc(`${dagKort(p.sinds)} ${tijd(p.sinds)}${p.weg ? ` · ${duurTekst(p.weg - p.sinds)}` : ""}`) }), { boven: 440 })}` : ""}`,
    { hier, open, _opnieuw: teken, weg: async (id) => { const p = items.find((x) => x.id === id); try { await bewaar(p, { weg: Date.now() }); await laad(); melding("Goede reis.", async () => { await bewaar(p, { weg: 0 }); await laad(); }); } catch (e) { melding(e.message); } } });
  }
  async function laad() { items = (await api(API)).items; teken(); }

  async function hier(_i, el) {
    el.disabled = true; let p = {}; try { p = await plek({ oud: 0 }); } catch (e) { melding(e.message); }
    try { const n = await api(API, { method: "POST", body: { ...p, sinds: Date.now() } }); await laad(); open(n.id); } catch (e) { melding(e.message); el.disabled = false; }
  }
  function open(id) {
    const p = items.find((x) => x.id === id); if (!p) return;
    b.venster({ titel: p.weg ? esc(naam(p)) : "Mijn parkeerplek", weg: async () => { await api(`${API}/${id}`, { method: "DELETE" }); await laad(); melding("Weggehaald.", async () => { await api(API, { method: "POST", body: { id, ...kaal(p) } }); await laad(); }); },
      html: `${p.lat === undefined ? `<p class="note">Je plek kon niet bepaald worden. Schrijf op waar je staat.</p>` : p.straal > 50 ? `<p class="note">Je plek is niet precies: tot ${Math.round(p.straal)} meter ernaast.</p>` : ""}<label>Waar precies<input name="notitie" maxlength="500" value="${esc(p.notitie)}" placeholder="Bijvoorbeeld P2, rij 14"></label>
        <label>Betaald tot<input type="datetime-local" name="tot" value="${p.tot ? lokaal(p.tot) : ""}"><small>Je krijgt een kwartier van tevoren een melding.</small></label>${p.weg ? `<div class="row-actions">${route(p)}</div>` : `<div class="row-actions">${[30, 60, 120].map((m) => b.knop({ doe: "tijd", id: String(m), tekst: `Nog ${duurTekst(m * 60_000)}` })).join("")}</div>`}`,
      doen: { tijd: (m, _e, f) => { f.elements.tot.value = lokaal(Date.now() + Number(m) * 60_000); } },
      bewaar: async (f) => { await bewaar(p, { notitie: f.notitie.value, tot: f.tot.value ? new Date(f.tot.value).getTime() : 0 }); await laad(); } });
  }
  return { show: async () => { try { await laad(); } catch (e) { b.fout("Mijn auto", e); } }, ververs: laad };
}
export const onderdeel = { maak: maakAuto };
