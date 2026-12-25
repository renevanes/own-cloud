// Bij een bericht: zet deze afspraak in je agenda, maak er een taak van, of open de klant (web/shared/mailidee.js). Eén tik opent een ingevuld venster.
import { icoon } from "/shared/iconen.js";
import { ideeen } from "/shared/mailidee.js";
import { melding } from "./melding.js";
import { wanneer } from "./vandaag.js";

function maak({ api, esc, me }, delen) {
  const AUTOMAAT = /^(?:no-?reply|do-?not-?reply|noreply|mailer-daemon|postmaster|notifications?|nieuwsbrief|newsletter)[@+._-]/i, werkAan = () => !!me()?.onderdelen?.includes("werk");
  const mens = (m) => ["inbox", "archive"].includes(m.folder) && m.from_addr && !m.geblokkeerd && !AUTOMAAT.test(m.from_addr) && m.from_addr.toLowerCase() !== me()?.address?.toLowerCase();
  const deel = {
    plek: () => '<div class="chips mailideeen" hidden></div>',
    async vul(m) {
      const vak = document.querySelector("#reader .mailideeen"); if (!vak || !mens(m)) return;
      const oud = m.date < Date.now() - 30 * 864e5, lijst = oud || m.invite || m.nieuwsbrief?.manier ? [] : ideeen({ tekst: m.body_text, onderwerp: m.subject, naam: m.from_name }, new Date(m.date));
      const bij = m.nieuwsbrief?.manier || !werkAan() ? {} : await api(`/api/klant-bij?adres=${encodeURIComponent(m.from_addr)}`).catch(() => ({})); // werk staat uit: dan alleen de afspraak en de taak
      if (!vak.isConnected || !(lijst.length || bij.klant || bij.nieuw)) return;
      const knop = (i, teken, tekst, titel = "") => `<button type="button" data-idee="${i}" ${titel ? `title="${esc(titel)}"` : ""}>${icoon(teken, "klein")} ${tekst}</button>`;
      vak.innerHTML = lijst.map((p, i) => knop(i, p.soort === "taak" ? "taken" : "agenda", p.soort === "taak" ? (p.datum ? `Taak: ${esc(wanneer(p))}` : "Taak maken") : `Afspraak: ${esc(wanneer(p))}`, p.zin)).join("")
        + (bij.klant ? knop("klant", "bedrijf", esc(bij.klant.naam)) : bij.nieuw ? knop("nieuw", "bedrijf", "Klant toevoegen") : "");
      vak.hidden = false;
      vak.onclick = async (e) => {
        const b = e.target.closest("[data-idee]"); if (!b) return; const wat = b.dataset.idee;
        try {
          if (wat === "klant") { location.hash = `werk/klant/${bij.klant.id}`; return; }
          if (wat === "nieuw") { const k = await api("/api/klanten", { method: "POST", body: { naam: bij.nieuw.naam, adressen: bij.nieuw.adressen } }); melding(`${bij.nieuw.naam} is nu een klant.`, async () => { await api(`/api/klanten/${k.id}`, { method: "DELETE" }); void deel.vul(m); }); return void deel.vul(m); }
          await delen.vandaag.aanpassen(lijst[wat], async (iets) => {
            b.remove(); if (!vak.children.length) vak.hidden = true;
            // Van een klant? Dan staat het ook in het dossier.
            const ding = Number(iets?.id ?? iets); if (bij.klant && ding) await api(`/api/klanten/${bij.klant.id}/koppel`, { method: "POST", body: { soort: lijst[wat].soort === "taak" ? "taak" : "agenda", ding } }).catch(() => {});
          });
        } catch (err) { melding(err.message); }
      };
    },
  };
  return deel;
}
/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
