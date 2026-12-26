import { icoon } from "/shared/iconen.js";

/** Adresboeken bij Contacten: maken, een naam geven, delen met iemand in je cloud, en ermee stoppen (src/contacten/boeken.ts). */
export function createAdresboeken({ api, esc }, delen) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "adresboekDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s);
  let rijen = [];
  const hier = () => rijen.filter((b) => delen.omgevingen.hoort("adresboek", b.id));
  const klaar = async (id) => { dialog.close(); await delen.contacts.toonBoek(id); };
  function open(html) {
    dialog.innerHTML = html; if (!dialog.open) dialog.showModal();
    dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  }
  const probeer = async (werk) => { try { await werk(); } catch (err) { $(".error").textContent = err.message; } };

  /** Een adresboek van een ander: van wie, wat je mag, en ermee stoppen. */
  function ander(b) {
    open(`<h3>${esc(b.naam)}</h3><p>Dit adresboek is van ${esc(b.eigenaar)}.</p><p class="muted">${b.schrijven ? "Jullie kunnen hier allebei contacten in zetten en wijzigen." : "Je mag hier alleen kijken."}</p>
      <ul class="files-acts"><li><button type="button" class="meer-row danger" data-stop>${icoon("sluit")}<span class="grow">Niet meer met mij delen</span></button></li></ul><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="primary" data-close>Sluiten</button></div>`);
    $("[data-stop]").onclick = () => probeer(async () => { await api(`/api/sharing/${b.deling}`, { method: "DELETE" }); await klaar(null); });
  }

  /** Een nieuw adresboek, of een van jezelf wijzigen. */
  function bewerk(b) {
    if (b?.eigenaar) return ander(b);
    open(`<form><h3>${b ? "Adresboek wijzigen" : "Nieuw adresboek"}</h3>${b ? "" : '<p class="muted">Een adresboek kun je delen, bijvoorbeeld met je gezin. Iedereen ziet dan dezelfde contacten.</p>'}
      <label>Naam<input name="naam" required maxlength="100" autocomplete="off" value="${esc(b?.naam ?? "")}" placeholder="Bijvoorbeeld Gezin"></label>
      ${b ? `<ul class="files-acts"><li><button type="button" class="meer-row" data-deel>${icoon("delen")}<span class="grow">Delen<small>${b.gedeeld ? "Gedeeld met iemand in je cloud" : "Met iemand in je cloud"}</small></span>${icoon("rechts", "chev")}</button></li></ul>` : ""}<p class="error" role="alert"></p>
      <div class="row">${b ? '<button type="button" class="ghost danger" data-weg>Verwijderen</button>' : ""}<span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    const form = $("form");
    form.onsubmit = (e) => { e.preventDefault(); probeer(async () => { const r = await api(b ? `/api/adresboeken/${b.id}` : "/api/adresboeken", { method: b ? "PATCH" : "POST", body: { naam: form.elements.naam.value } }); if (!b) await delen.omgevingen.zetHier("adresboek", r.id); await klaar(r.id); }); };
    if (!b) return form.elements.naam.focus();
    $("[data-deel]").onclick = () => { dialog.close(); delen.gezin.deel({ kind: "addressbook", id: b.id, naam: b.naam }); };
    $("[data-weg]").onclick = () => { if (confirm(`Het adresboek ${b.naam} verwijderen? De contacten erin blijven bestaan en staan daarna bij je eigen contacten.${b.gedeeld ? "\n\nDe mensen met wie je het deelt, zien ze dan niet meer." : ""}`)) probeer(async () => { await api(`/api/adresboeken/${b.id}`, { method: "DELETE" }); await klaar(null); }); };
  }

  return {
    /** Haalt de adresboeken op; zonder verbinding blijven ze zoals ze waren. */
    haal: async () => { try { rijen = await api("/api/adresboeken"); } catch { /* de lijst met contacten zegt wat er mis is */ } return rijen; },
    alle: hier, bewerk,
    /** Keuzelijst voor het formulier: waar dit contact in staat. Leeg als er geen adresboek is waar je iets in mag zetten. */
    keuze: (nu) => { const mag = (nu === null ? hier() : rijen).filter((b) => b.schrijven || b.id === nu), nieuw = nu === null ? delen.omgevingen.nieuwOptie("adresboek") : "", eerst = nu ?? delen.omgevingen.eerste("adresboek"); return mag.length || nieuw ? `<label>Adresboek<select name="boek">${nieuw}<option value="">Mijn contacten</option>${mag.map((b) => `<option value="${b.id}" ${b.id === eerst ? "selected" : ""}>${esc(b.naam)}</option>`).join("")}</select></label>` : ""; },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createAdresboeken };
