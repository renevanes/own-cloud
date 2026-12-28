/**
 * Iemand gaat weg uit de cloud en een ander neemt zijn gegevens over (src/vertrek/overdracht.ts). De eigenaar vraagt het en voert
 * het uit (knop bij Gebruikers); wie weggaat kiest op een eigen scherm wat er mee mag.
 */
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/** Een onderdeel dat zich later aanmeldde, brengt zijn eigen naam mee. */
const NAAM = { mail: "Mail", agenda: "Agenda's", bestanden: "Bestanden", fotos: "Foto's en albums", taken: "Taken en notities", contacten: "Contacten", adresboeken: "Adresboeken" };
const heet = (d) => NAAM[d.id] ?? d.naam;

function maak({ api, esc, section }) {
  const root = section("vertrek", "Je account overdragen");
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
  const vakjes = (delen, aan) => delen.map((d) => `<label class="check"><input type="checkbox" name="deel" value="${esc(d.id)}" ${aan(d.id) ? "checked" : ""}> ${esc(heet(d))}</label>`).join("");
  const gekozen = (form) => [...form.querySelectorAll("[name=deel]:checked")].map((v) => v.value);

  // ───────── De eigenaar ─────────

  async function vraag(u, klaar) {
    const dialog = document.createElement("dialog"); dialog.className = "dlg groep-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
    const kop = (titel) => `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
    const fout = '<p class="error" role="alert"></p>', pad = `/api/users/${u.id}/vertrek`;
    const doe = async (werk) => { const knoppen = [...dialog.querySelectorAll("button")]; knoppen.forEach((b) => { b.disabled = true; }); try { await werk(); } catch (err) { dialog.querySelector(".error").textContent = err.message; knoppen.forEach((b) => { b.disabled = false; }); } };

    function kies(d) {
      dialog.innerHTML = `${kop(`${u.name} gaat weg`)}${d.reden ? `<p>${esc(d.reden)}</p>` : ""}<form><label>Wie neemt alles over?<select name="naar">${d.mensen.map((m) => `<option value="${m.id}">${esc(m.naam)}</option>`).join("")}</select></label>
        <fieldset class="postvak-leden"><legend>Wat gaat er over?</legend>${vakjes(d.delen, (id) => (d.plan ? d.plan.delen.some((x) => x.id === id) : true))}</fieldset>
        ${d.adres ? `<label class="check"><input type="checkbox" name="adres" ${d.plan && !d.plan.adres ? "" : "checked"}> <span>Mail naar ${esc(d.adres)} blijft binnenkomen, in een eigen postvak</span></label>` : ""}
        <p class="muted">${esc(u.name)} krijgt eerst de vraag of dit goed is. Zonder antwoord kun je na een week verder. Wachtwoorden en de kluis gaan nooit over.</p>${fout}
        <div class="row"><span class="grow"></span><button class="primary" ${d.reden ? "disabled" : ""}>Vragen</button></div></form>`;
      dialog.querySelector("form").onsubmit = (e) => { e.preventDefault(); const f = e.target.elements; doe(async () => { await api(pad, { method: "POST", body: { naar: Number(f.naar.value), delen: gekozen(e.target), adres: !!f.adres?.checked } }); await toon(); }); };
    }
    function stand(d) {
      const p = d.plan, kan = p.vanaf !== null && p.vanaf <= Date.now();
      const zin = p.stand === "akkoord" ? `${p.van} vindt het goed.` : p.stand === "geweigerd" ? `${p.van} wil niets overdragen. Je kunt het account wel uitschakelen of verwijderen.` : kan ? `${p.van} heeft een week niet geantwoord. Je kunt verder.` : `${p.van} heeft nog niet geantwoord. Je kunt verder vanaf ${dag(p.vanaf)}.`;
      dialog.innerHTML = `${kop(`${u.name} gaat weg`)}<p>${esc(zin)}</p>${p.stand === "geweigerd" ? "" : `<p class="muted">Naar ${esc(p.naar)}: ${esc(p.delen.map(heet).join(", ") || "niets")}.${p.adres ? ` Mail naar ${esc(p.mailadres)} blijft binnenkomen.` : ""}</p>`}
        <form>${kan ? `<p>Wat niet overgaat, wordt gewist. ${esc(u.name)} kan daarna niet meer inloggen. Dit kun je niet terugdraaien.</p><label>Typ ter bevestiging het adres ${esc(u.address)}<input name="confirm" required autocomplete="off" autocapitalize="none" spellcheck="false"></label>` : ""}${fout}
        <div class="row"><button type="button" class="ghost" data-stop>Toch niet</button><button type="button" class="ghost" data-anders>Wijzigen</button><span class="grow"></span>${kan ? '<button class="primary danger">Overdragen</button>' : ""}</div></form>`;
      dialog.querySelector("[data-anders]").onclick = () => kies(d);
      dialog.querySelector("[data-stop]").onclick = () => doe(async () => { await api(pad, { method: "DELETE" }); dialog.close(); });
      dialog.querySelector("form").onsubmit = (e) => { e.preventDefault(); const confirm = e.target.elements.confirm?.value; if (confirm) doe(async () => { await api(`${pad}/uitvoeren`, { method: "POST", body: { confirm } }); dialog.close(); melding("Alles is overgedragen."); klaar(); }); };
    }
    const toon = async () => { const d = await api(pad); d.plan ? stand(d) : kies(d); };
    await toon(); dialog.showModal();
  }

  // ───────── Wie weggaat ─────────

  function teken({ plan: p }) {
    if (!p) { root.innerHTML = "<h2>Je account overdragen</h2><p>Er is niets gevraagd.</p>"; return; }
    root.innerHTML = `<h2>Je account overdragen</h2><p>De eigenaar van de cloud wil je account sluiten en dit overdragen aan <b>${esc(p.naar)}</b>. Haal weg wat niet over mag; dat wordt gewist.</p>
      ${p.stand === "gevraagd" ? `<p class="muted">Zeg je niets, dan mag het doorgaan vanaf ${esc(dag(p.vanaf))}.</p>` : `<p class="form-msg ok" role="status">${p.stand === "akkoord" ? "Je vindt het goed." : "Je wilt niets overdragen."}</p>`}
      <form><fieldset class="postvak-leden"><legend>Dit gaat over</legend>${vakjes(p.delen, () => true)}</fieldset>${p.adres ? `<p class="muted">Nieuwe mail naar ${esc(p.mailadres)} komt daarna bij ${esc(p.naar)} binnen.</p>` : ""}
      <p>Wil je zelf iets houden? <a href="#instellingen/gegevens">Download eerst je gegevens</a>.</p><p class="error" role="alert"></p>
      <div class="row-actions"><button class="primary">Dit is goed</button><button type="button" class="ghost" data-nee>Niets overdragen</button></div></form>`;
    const antwoord = async (body) => { try { teken(await api("/api/vertrek", { method: "PUT", body })); melding("Je antwoord is verstuurd."); } catch (err) { root.querySelector(".error").textContent = err.message; } };
    root.querySelector("form").onsubmit = (e) => { e.preventDefault(); antwoord({ akkoord: true, delen: gekozen(e.target) }); };
    root.querySelector("[data-nee]").onclick = () => antwoord({ akkoord: false });
  }
  return { vraag, show: async () => { try { teken(await api("/api/vertrek")); } catch (err) { root.innerHTML = `<h2>Je account overdragen</h2><p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "vertrek") d.show(); } };
