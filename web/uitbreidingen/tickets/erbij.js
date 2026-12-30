import { icoon } from "/shared/iconen.js";

const rij = (data, ic, naam, klein = "") => `<li><button type="button" class="meer-row" ${data}>${icoon(ic)}<span class="grow">${naam}${klein ? `<small>${klein}</small>` : ""}</span></button></li>`;

/** Een schermafdruk, foto of bestand erbij. Van dit apparaat komt het eerst in de map Tickets bij Bestanden. `klaar` krijgt [{ soort, id, naam }]. */
export function kiesBijlage({ ds, dlg, zet, api, delen, melding }, klaar) {
  ds.venster(`<h3>Bestand erbij</h3><ul class="files-acts">${rij('data-uit="toestel"', "upload", "Van dit apparaat", "Een foto, schermafdruk of bestand")}${rij('data-uit="cloud"', "wolk", "Uit je cloud", "Bestanden en foto's")}</ul>`);
  dlg.querySelector(".files-acts").onclick = (e) => {
    const uit = e.target.closest("[data-uit]")?.dataset.uit; if (!uit) return; dlg.close();
    if (uit === "cloud") return delen.bijlagen.kies((l) => {
      const goed = l.filter((x) => x.ding).map((x) => ({ ...x.ding, naam: x.filename })); if (goed.length < l.length) melding("Wat bij een andere dienst staat kan hier niet bij. Zet het eerst in je eigen cloud."); if (goed.length) klaar(goed);
    });
    const i = document.createElement("input"); i.type = "file"; i.multiple = true; i.click();
    i.onchange = async () => {
      try {
        const { map } = await zet("/map", "POST", {}), data = new FormData(); for (const f of [...i.files].slice(0, 20)) { data.append("lastModified", String(f.lastModified)); data.append("f", f, f.name || "afbeelding.png"); }
        melding("Even klaarzetten…"); const r = await api(`/api/bestanden/upload?map=${map}`, { method: "POST", body: data }), mis = r.find((x) => x.fout); if (mis) throw new Error(`${mis.naam}: ${mis.fout}`);
        melding(r.length === 1 ? "Het bestand staat erbij." : `${r.length} bestanden staan erbij.`); klaar(r.map((x) => ({ soort: "bestand", id: x.id, naam: x.naam })));
      } catch (err) { melding(err.message); }
    };
  };
}
/** Een bijlage bekijken; downloaden zit in het menu ernaast. */
export function bekijk({ delen, ds, esc }, b) {
  const adres = `/api/tickets/bijlage/${b.id}/inhoud`;
  delen.bestanden.view({ id: b.id, naam: b.naam, soort: b.soort, foto: b.soort === "foto", grootte: b.grootte, isMap: false, adres, ...(b.kijk === "beeld" ? { soort: "", beeldAdres: `/api/tickets/bijlage/${b.id}/beeld` } : {}),
    acties: () => ds.venster(`<h3>${esc(b.naam)}</h3><ul class="files-acts"><li><a class="meer-row" href="${adres}?download=1" download="${esc(b.naam)}" data-close>${icoon("download")}<span class="grow">Downloaden</span></a></li></ul>`) });
}

/** Waar een ticket over kan gaan. `leeg`: wat er staat zolang er niets gevonden is. */
const DINGEN = {
  apparaten: ["Apparaat", "computer", "Iets van de lijst met apparaten"],
  onderdelen: ["Server", "server", "Een server, schijf of adres van je cloud"], bezittingen: ["Apparaat", "computer", "Uit je lijst met apparaten en programma's"], toestel: ["Toestel", "telefoon", "Waar je zelf mee bent ingelogd"],
  wiki: ["Wiki", "boek", "Een pagina met uitleg"], klanten: ["Klant", "bedrijf", "Een klant van de zaak"], mail: ["Mail", "mail", "Een bericht uit je eigen mail"], tickets: ["Ticket", "hulp", "Iets dat al gemeld is"],
};
export const dingNaam = (d) => d.titel || { mail: "Deze mail", wiki: "Deze pagina", tickets: "Dit ticket" }[d.soort] || DINGEN[d.soort]?.[0] || "Dit onderdeel";
export const dingIcoon = (d) => d.icoon || DINGEN[d.soort]?.[1] || "link";
/** Iets kiezen waar het over gaat. `klaar` krijgt { soort, id, titel, icoon }. */
export function kiesDing({ ds, dlg, zet, esc, st }, klaar) {
  // Staan de apparaten in hun eigen lijst, dan houdt Compliance hier de programma's over.
  const heet = (s) => (s === "bezittingen" && st.stand.kiesbaar.includes("apparaten") ? ["Programma", "pakket", "Uit je lijst met apparaten en programma's"] : s === "toestel" && st.stand.kiesbaar.includes("apparaten") ? ["Ingelogd toestel", "telefoon", "Waar je zelf mee bent ingelogd"] : DINGEN[s]);
  const soorten = st.stand.kiesbaar.filter((s) => DINGEN[s]); let soort = soorten[0], klok, beurt = 0;
  const form = ds.venster(`<h3>Waar gaat het over?</h3><div class="ds-chips" data-geen-icoon>${soorten.map((s) => `<button type="button" data-soort="${s}" aria-pressed="${s === soort}">${heet(s)[0]}</button>`).join("")}</div>
    <input type="search" name="zoek" aria-label="Zoeken" placeholder="Zoek op naam" autocomplete="off"><ul class="files-acts tk-gevonden"></ul>`), lijst = form.querySelector(".tk-gevonden"), veld = form.elements.zoek; let er = [];
  const haal = async () => {
    const mij = ++beurt; try { const { items } = await zet(`/dingen?${new URLSearchParams({ soort, q: veld.value })}`, "GET"); if (mij !== beurt) return; er = items; } catch { er = []; }
    lijst.innerHTML = er.map((d, i) => rij(`data-ding="${i}"`, d.icoon ?? heet(soort)[1], esc(d.titel), esc(d.sub ?? ""))).join("") || `<li class="files-empty">${veld.value ? "Niets gevonden." : `${heet(soort)[2]}. Typ een deel van de naam.`}</li>`;
  };
  form.addEventListener("click", (e) => {
    const s = e.target.closest("[data-soort]"); if (s) { soort = s.dataset.soort; for (const b of form.querySelectorAll("[data-soort]")) b.setAttribute("aria-pressed", String(b === s)); return void haal(); }
    const d = e.target.closest("[data-ding]"); if (d) { dlg.close(); klaar(er[d.dataset.ding]); }
  });
  veld.oninput = () => { clearTimeout(klok); klok = setTimeout(haal, 200); }; veld.onkeydown = (e) => { if (e.key === "Enter") e.preventDefault(); }; void haal();
}
