import { icoon } from "/shared/iconen.js";
import { dagKort, maakBasis } from "/shared/persoonlijk.js";

const ELKE = { 1: "Elk uur", 3: "Elke 3 uur", 6: "Elke 6 uur", 12: "Twee keer per dag", 24: "Elke dag", 168: "Elke week" };

/** Websites in de gaten houden (src/persoonlijk/signalen). */
function maakSignalen({ root, api, esc, melding, agenda }) {
  const b = maakBasis({ root, esc }); let st = null, deel = "nieuw";
  const doe = async (f, tekst, terug) => { try { await f(); await laad(); if (tekst) melding(tekst, terug); } catch (e) { melding(e.message); } };
  const zet = (id, open) => api(`/api/signalen/${id}`, { method: "PATCH", body: { open } });

  function teken() {
    const lijst = deel === "bronnen" ? b.bladen(st.bronnen, (x) => b.rij({ id: x.id, doe: "bron", icoon: "wereld", titel: x.naam, sub: esc(x.fout || (x.aan ? [ELKE[x.elke], x.woorden.join(", ")].filter(Boolean).join(" · ") : "Staat uit")) }), { bij: deel, leeg: b.leeg("wereld", "Je volgt nog geen website. Tik op de plus om te beginnen.") })
      : b.bladen(st.berichten.filter((x) => deel === "alles" || x.open), (x) => b.rij({ id: x.id, klas: x.open ? "" : "gelezen", titel: x.titel, sub: esc([x.bronNaam, x.dag ? dagKort(Date.parse(`${x.dag}T12:00`)) : dagKort(x.gevonden)].join(" · ")), heel: true, knoppen: [x.open ? { doe: "klaar", id: x.id, icoon: "vink", naam: "Gezien" } : { doe: "weer", id: x.id, icoon: "terugdraai", naam: "Weer als nieuw" }] }),
        { bij: deel, hoog: 76, leeg: b.leeg("bel", st.bronnen.length ? "Geen nieuwe berichten." : "Volg een website en je ziet hier wat er nieuw is.") });
    b.teken(`${b.kop("Signalen", { doe: "nieuw", icoon: "plus", naam: "Website volgen", vol: true })}${b.delen([["nieuw", "Nieuw"], ["alles", "Alles"], ["bronnen", "Websites"]], deel)}${lijst}`,
      { deel: (d) => { deel = d; teken(); }, open, nieuw: () => bron(), bron: (id) => bron(st.bronnen.find((x) => x.id === id)), _opnieuw: teken, klaar: (id) => doe(() => zet(id, false), "Gezien.", () => doe(() => zet(id, true))), weer: (id) => doe(() => zet(id, true)) });
  }
  async function laad() { st = await api("/api/signalen"); teken(); }

  function open(id) {
    const x = st.berichten.find((y) => y.id === id); if (!x) return;
    b.venster({ titel: esc(x.titel), weg: async () => { await api(`/api/signalen/${id}`, { method: "DELETE" }); await laad(); },
      html: `<p class="muted">${esc(x.bronNaam)} · ${esc(dagKort(x.gevonden))}</p>${x.tekst ? `<p>${esc(x.tekst)}</p>` : ""}${x.dag ? `<p><b>${esc(dagKort(Date.parse(`${x.dag}T12:00`)))}${x.tijd ? ` ${esc(x.tijd)}` : ""}</b></p>` : ""}
        <div class="row-actions"><a class="btn primary" href="${esc(x.adres)}" target="_blank" rel="noopener noreferrer">${icoon("extern")}<span>Lees verder</span></a>${x.dag && agenda ? b.knop({ doe: "agenda", icoon: "agenda", tekst: "In mijn agenda" }) : ""}</div>`,
      doen: { agenda: async (_i, el) => {
        const heel = !x.tijd, start = heel ? Date.parse(`${x.dag}T00:00:00Z`) : new Date(`${x.dag}T${x.tijd}`).getTime();
        await api("/api/events", { method: "POST", body: { title: x.titel, start, end: start + (heel ? 864e5 : 36e5), all_day: heel, description: x.adres } });
        await agenda.gewijzigd?.(); el.closest("dialog").close(); melding("Staat in je agenda.");
      } } });
    if (x.open) zet(id, false).then(laad).catch(() => {});
  }
  function bron(x) {
    b.venster({ titel: x ? "Website wijzigen" : "Website volgen", tekst: x ? "Opslaan" : "Volgen", weg: x && (async () => { await api(`/api/signalen/bronnen/${x.id}`, { method: "DELETE" }); await laad(); }),
      html: `${x?.fout ? `<p class="note">${esc(x.fout)}</p>` : ""}<label>Adres van de pagina met nieuws<input name="adres" required maxlength="2000" inputmode="url" autocapitalize="off" value="${esc(x?.adres ?? "")}" placeholder="Bijvoorbeeld www.voorbeeld.nl/nieuws"></label>
        <label>Alleen met deze woorden<input name="woorden" maxlength="600" value="${esc(x?.woorden.join(", ") ?? "")}"><small>Met een komma ertussen. Leeg is alles.</small></label>
        <div class="row"><label>Kijken<select name="elke">${Object.entries(ELKE).map(([k, n]) => `<option value="${k}" ${Number(k) === (x?.elke ?? 6) ? "selected" : ""}>${n}</option>`).join("")}</select></label><label>Naam<input name="naam" maxlength="80" value="${esc(x?.naam ?? "")}"></label></div>
        <label class="check"><input type="checkbox" name="melden" ${x?.melden === false ? "" : "checked"}> Stuur een melding bij iets nieuws</label>${x ? `<label class="check"><input type="checkbox" name="aan" ${x.aan ? "checked" : ""}> Blijven kijken</label>` : ""}
        <details><summary>Alleen een deel van de website</summary><label>De links moeten beginnen met<input name="alleen" maxlength="2000" autocapitalize="off" value="${esc(x?.alleen ?? "")}"></label></details>`,
      bewaar: async (f) => {
        const body = { adres: f.adres.value, naam: f.naam.value, woorden: f.woorden.value.split(",").map((w) => w.trim()).filter(Boolean).slice(0, 20), elke: Number(f.elke.value), melden: f.melden.checked, alleen: f.alleen.value.trim(), ...(x ? { aan: f.aan.checked } : {}) };
        await api(`/api/signalen/bronnen${x ? `/${x.id}` : ""}`, { method: x ? "PUT" : "POST", body }); await laad();
        if (!x) melding("Je volgt deze website. Wat er nu al staat, tellen we niet als nieuw.");
      } });
  }
  return { show: async (sub) => { try { await laad(); if (sub) open(sub); } catch (e) { b.fout("Signalen", e); } }, ververs: laad };
}
export const onderdeel = { maak: maakSignalen };
