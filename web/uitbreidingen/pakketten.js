import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { dagKort, maakBasis } from "/shared/persoonlijk.js";

const FASE = { voorgemeld: "Aangemeld bij de vervoerder", onderweg: "Onderweg", bezorger: "De bezorger is onderweg naar je toe", afhaalpunt: "Ligt klaar bij een afhaalpunt", bezorgd: "Bezorgd", probleem: "Er is een probleem met de bezorging", retour: "Gaat terug naar de afzender", onbekend: "Stand onbekend" };
const BEWAAR = { 3: "3 dagen", 7: "1 week", 14: "2 weken", 30: "1 maand", 0: "Altijd" };

/** Pakketten volgen (src/persoonlijk/pakketten). */
function maakPakketten({ root, api, esc, melding }) {
  const b = maakBasis({ root, esc }); let st = null, deel = "onderweg";
  const wanneer = (s) => (s?.bezorgd ? `Bezorgd op ${dagKort(s.bezorgd)}` : s?.van ? (s.tot ? `${dagKort(s.van)}, ${tijd(s.van)} tot ${tijd(s.tot)}` : dagKort(s.van)) : "");
  const stand = (z) => (z.wacht ? "Vul je postcode in om dit pakket te volgen" : z.stand ? FASE[z.stand.fase] : z.fout || "Nog niets bekend");

  function teken() {
    const items = st.items.filter((z) => z.klaar === (deel === "bezorgd"));
    b.teken(`${b.kop("Pakketten", { doe: "instellen", icoon: "instellingen", naam: "Pakketten instellen" }, { doe: "nu", icoon: "ververs", naam: "Nu bijwerken" }, { doe: "nieuw", icoon: "plus", naam: "Pakket toevoegen", vol: true })}
      ${b.delen([["onderweg", "Onderweg"], ["bezorgd", "Bezorgd"]], deel)}
      ${b.bladen(items, (z) => b.rij({ id: z.id, icoon: "pakket", titel: z.naam, sub: [stand(z), wanneer(z.stand)].filter(Boolean).map(esc).join(" · ") }), { bij: deel, leeg: b.leeg("pakket", deel === "bezorgd" ? "Nog niets bezorgd." : st.instellingen.mail ? "Er is niets onderweg. Nieuwe pakketten vinden we vanzelf in je mail." : "Er is niets onderweg. Voeg een pakket toe met de plus.") })}`,
    { deel: (d) => { deel = d; teken(); }, open, nieuw, instellen, _opnieuw: teken, nu: async (_i, el) => { el.disabled = true; try { await api("/api/pakketten/nu", { method: "POST" }); await laad(); melding("Bijgewerkt."); } catch (e) { melding(e.message); el.disabled = false; } } });
  }
  async function laad() { st = await api("/api/pakketten"); teken(); }

  function open(id) {
    const z = st.items.find((x) => x.id === id); if (!z) return;
    const g = z.stand?.gebeurtenissen ?? [];
    b.venster({
      titel: esc(z.naam), weg: async () => { await api(`/api/pakketten/${id}`, { method: "DELETE" }); await laad(); },
      html: `<p><b>${esc(stand(z))}</b>${z.stand?.tekst && z.stand.tekst !== FASE[z.stand.fase] ? `<br>${esc(z.stand.tekst)}` : ""}${wanneer(z.stand) ? `<br>${esc(wanneer(z.stand))}` : ""}</p>${z.stand && z.fout ? `<p class="note">${esc(z.fout)}</p>` : ""}
        ${g.length ? `<ul class="ps-stappen">${g.map((x) => `<li>${esc(x.tekst || FASE[x.fase])}<small>${esc([x.t ? `${dagKort(x.t)} ${tijd(x.t)}` : "", x.plek].filter(Boolean).join(" · "))}</small></li>`).join("")}</ul>` : ""}
        <p class="muted">${esc(st.vervoerders[z.vervoerder])} · ${esc(z.code)}</p>
        <div class="row-actions"><a class="btn ghost" href="${esc(z.adres)}" target="_blank" rel="noopener noreferrer">${icoon("extern")}<span>Bekijk bij de vervoerder</span></a>${b.knop({ doe: "wijzig", icoon: "schrijf", tekst: "Wijzigen" })}${b.knop({ doe: "klaar", icoon: z.klaar ? "terugdraai" : "vink", tekst: z.klaar ? "Weer volgen" : "Is bezorgd" })}</div>`,
      doen: { wijzig: (_i, el) => { el.closest("dialog").close(); wijzig(z); }, klaar: async (_i, el) => { await api(`/api/pakketten/${id}`, { method: "PATCH", body: { klaar: !z.klaar } }); el.closest("dialog").close(); await laad(); } },
    });
  }
  const wijzig = (z) => b.venster({ titel: "Pakket wijzigen", html: `<label>Naam<input name="naam" maxlength="80" value="${esc(z.naam)}"></label><label>Postcode van de bezorging<input name="postcode" maxlength="10" autocomplete="postal-code" value="${esc(z.postcode)}"></label>`,
    bewaar: async (f) => { await api(`/api/pakketten/${z.id}`, { method: "PATCH", body: { naam: f.naam.value, postcode: f.postcode.value } }); await laad(); } });
  function nieuw() {
    b.venster({ titel: "Pakket toevoegen", tekst: "Toevoegen",
      html: `<label>Volgcode, link of bericht<textarea name="tekst" rows="3" maxlength="20000" required placeholder="Plak wat je van de winkel kreeg"></textarea></label><div class="row"><label>Vervoerder<select name="vervoerder"><option value="">Vanzelf</option>${Object.entries(st.vervoerders).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label><label>Postcode<input name="postcode" maxlength="10" value="${esc(st.instellingen.postcode)}"></label></div><label>Naam<input name="naam" maxlength="80" placeholder="Bijvoorbeeld schoenen"></label>`,
      bewaar: async (f) => { const r = await api("/api/pakketten", { method: "POST", body: { tekst: f.tekst.value, naam: f.naam.value, postcode: f.postcode.value, ...(f.vervoerder.value ? { vervoerder: f.vervoerder.value } : {}) } }); deel = "onderweg"; await laad(); melding(r.al ? "Dit pakket stond er al." : "Pakket toegevoegd."); } });
  }
  function instellen() {
    const i = st.instellingen;
    b.venster({ titel: "Pakketten instellen", html: `<label class="check"><input type="checkbox" name="mail" ${i.mail ? "checked" : ""}> Pakketten vinden in mijn mail</label><label>Mijn postcode<input name="postcode" maxlength="10" autocomplete="postal-code" value="${esc(i.postcode)}"><small>Gaat alleen naar PostNL en GLS. Die geven anders niets.</small></label><label>Bezorgde pakketten bewaren<select name="bewaar">${Object.entries(BEWAAR).map(([k, n]) => `<option value="${k}" ${Number(k) === i.bewaar ? "selected" : ""}>${n}</option>`).join("")}</select></label><p class="muted">Je cloud vraagt de stand alleen op bij de vervoerder zelf.</p>`,
      bewaar: async (f) => { st = await api("/api/pakketten/instellingen", { method: "PUT", body: { mail: f.mail.checked, postcode: f.postcode.value, bewaar: Number(f.bewaar.value) } }); teken(); } });
  }
  return { show: async (sub) => { try { await laad(); if (sub) open(sub); } catch (e) { b.fout("Pakketten", e); } }, ververs: laad };
}
export const onderdeel = { maak: maakPakketten };
