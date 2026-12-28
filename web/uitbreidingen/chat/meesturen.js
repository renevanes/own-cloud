import { icoon } from "/shared/iconen.js";

/**
 * Foto's en bestanden in een gesprek: kiezen uit je cloud of van dit toestel, en bekijken. Wat van dit toestel komt gaat eerst naar de map Chat bij
 * Bestanden; het bericht wijst daarnaar. Haal je het daar weg, dan is het ook uit het gesprek.
 */
export function maakMeesturen({ api, esc, delen, melding }) {
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "chatMee"; document.body.append(dlg);
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  const kop = (t) => `<div class="row"><h3 class="grow">${esc(t)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const rij = (id, ic, naam, klein) => `<li><button type="button" class="meer-row" data-uit="${id}">${icoon(ic)}<span class="grow">${naam}${klein ? `<small>${klein}</small>` : ""}</span></button></li>`;

  /** `klaar` krijgt [{ soort, id, naam }]; `toestel` krijgt gekozen bestanden van dit toestel. */
  function kies(klaar, toestel) {
    dlg.innerHTML = `${kop("Meesturen")}<ul class="files-acts">${rij("cloud", "wolk", "Uit je cloud", "Bestanden en foto's")}${rij("toestel", "upload", "Van dit apparaat", "Komt ook in de map Chat bij Bestanden")}</ul>`; dlg.showModal();
    dlg.querySelector("ul").onclick = (e) => {
      const uit = e.target.closest("[data-uit]")?.dataset.uit; if (!uit) return; dlg.close();
      if (uit === "toestel") { const i = document.createElement("input"); i.type = "file"; i.multiple = true; i.onchange = () => toestel(i.files); return i.click(); }
      delen.bijlagen.kies((l) => {
        const goed = l.filter((x) => x.ding).map((x) => ({ ...x.ding, naam: x.filename }));
        if (goed.length < l.length) melding("Wat bij een andere dienst staat kan hier niet bij. Zet het eerst in je eigen cloud."); if (goed.length) klaar(goed);
      });
    };
  }
  async function haalOp(bestanden) {
    const { map } = await api("/api/chat/map", { method: "POST", body: {} }), data = new FormData();
    for (const f of bestanden.slice(0, 20)) { data.append("lastModified", String(f.lastModified)); data.append("f", f, f.name || "afbeelding.png"); }
    melding(bestanden.length === 1 ? "Het bestand wordt klaargezet…" : `${bestanden.length} bestanden worden klaargezet…`);
    const r = await api(`/api/bestanden/upload?map=${map}`, { method: "POST", body: data }), mis = r.find((x) => x.fout); if (mis) throw Object.assign(new Error(`${mis.naam}: ${mis.fout}`), { eigen: true });
    melding(r.length === 1 ? "Klaar om te versturen." : `${r.length} bestanden zijn klaar om te versturen.`); return r.map((x) => ({ soort: "bestand", id: x.id, naam: x.naam }));
  }
  function bekijk(b) {
    const adres = `/api/chat/bijlage/${b.id}/inhoud`;
    delen.bestanden.view({ id: b.id, naam: b.naam, soort: b.soort, foto: b.foto, grootte: b.grootte, isMap: false, adres, ...(b.kijk === "beeld" ? { soort: "", beeldAdres: `/api/chat/bijlage/${b.id}/beeld` } : {}), acties: () => {
      dlg.innerHTML = `${kop(b.naam)}<ul class="files-acts"><li><a class="meer-row" href="${adres}?download=1" download="${esc(b.naam)}" data-close>${icoon("download")}<span class="grow">Downloaden</span></a></li></ul>`; dlg.showModal();
    } });
  }
  return { kies, haalOp, bekijk };
}
