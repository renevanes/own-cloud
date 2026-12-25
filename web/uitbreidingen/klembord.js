import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { kopieer, maakBasis } from "/shared/persoonlijk.js";

/** Tekst van het ene toestel naar het andere (src/persoonlijk/eenvoudig.ts). */
function maakKlembord({ root, api, esc, melding }) {
  const b = maakBasis({ root, esc }), API = "/api/klembord"; let items = [];
  const UREN = { 1: "1 uur", 24: "1 dag", 168: "1 week" }, isLink = (t) => /^https?:\/\/\S+$/i.test(t.trim());
  const toestel = () => (/Android/i.test(navigator.userAgent) ? "Telefoon" : /iPhone|iPad/i.test(navigator.userAgent) ? "iPhone of iPad" : "Computer");
  const ophalen = async (id) => { const x = items.find((y) => y.id === id); melding((await kopieer(x.tekst)) ? "Gekopieerd. Je kunt het nu plakken." : "Kopiëren lukte niet. Open de tekst en kopieer hem zelf."); };

  function teken() {
    const getypt = b.vak.querySelector("textarea")?.value ?? "", uren = b.vak.querySelector("select")?.value ?? "24";
    b.teken(`${b.kop("Klembord delen")}<form class="ps-kaart"><textarea rows="3" maxlength="200000" aria-label="Tekst of link" placeholder="Typ of plak hier een tekst of link"></textarea><div class="row"><label>Bewaren<select>${Object.entries(UREN).map(([u, n]) => `<option value="${u}" ${u === uren ? "selected" : ""}>${n}</option>`).join("")}</select></label><button class="primary">${icoon("delen")}<span>Klaarzetten</span></button></div></form>
      ${b.bladen(items, (x) => b.rij({ id: x.id, icoon: isLink(x.tekst) ? "link" : "tekst", titel: x.tekst.trim().slice(0, 120), sub: esc([x.toestel, datumTijd(x.gemaakt)].filter(Boolean).join(" · ")), knoppen: [{ doe: "kopieer", id: x.id, icoon: "kopieer", naam: "Kopiëren" }] }), { boven: 430, leeg: b.leeg("plak", "Er staat niets klaar. Wat je hier zet, zie je op al je toestellen.") })}`,
    { kopieer: ophalen, open, _opnieuw: teken });
    const form = b.vak.querySelector("form"), veld = form.querySelector("textarea"); veld.value = getypt;
    form.onsubmit = async (e) => {
      e.preventDefault(); if (!veld.value.trim()) { veld.focus(); return melding("Vul eerst een tekst of link in."); }
      const k = form.querySelector("button"); k.disabled = true;
      try { await api(API, { method: "POST", body: { tekst: veld.value, toestel: toestel(), uren: Number(form.querySelector("select").value) } }); veld.value = ""; await laad(); melding("Staat klaar op je andere toestellen."); } catch (x) { melding(x.message); k.disabled = false; }
    };
  }
  async function laad() { items = (await api(API)).items; teken(); }
  function open(id) {
    const x = items.find((y) => y.id === id); if (!x) return;
    b.venster({ titel: "Klaargezette tekst", weg: async () => { await api(`${API}/${id}`, { method: "DELETE" }); await laad(); },
      html: `<textarea rows="8" readonly aria-label="Tekst">${esc(x.tekst)}</textarea><p class="muted">Verdwijnt vanzelf op ${esc(datumTijd(x.tot))}.</p><div class="row-actions">${b.knop({ doe: "kopieer", id, icoon: "kopieer", tekst: "Kopiëren" })}${isLink(x.tekst) ? `<a class="btn ghost" href="${esc(x.tekst.trim())}" target="_blank" rel="noopener noreferrer">${icoon("extern")}<span>Link openen</span></a>` : ""}</div>`, doen: { kopieer: ophalen } });
  }
  return { show: async () => { try { await laad(); } catch (e) { b.fout("Klembord delen", e); } }, ververs: laad };
}
export const onderdeel = { maak: maakKlembord };
