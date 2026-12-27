// Contacten uit de andere accounts op de telefoon, zoals Google, vanzelf in je cloud (Instellingen, Telefoon, Contacten). De app leest ze
// (TelefoonContacten.java), de cloud voegt ze toe (src/contacten/bijhouden.ts). Hier kies je welke accounts meedoen.
import { icoon } from "/shared/iconen.js";
const app = window.EigenPhone ?? null;
const SOORT = { google: "Google", telefoon: "Alleen op deze telefoon", sim: "Simkaart", samsung: "Samsung", microsoft: "Microsoft", anders: "Ander account" };

function createTelefoonContacten({ api, esc, metTerugknop, melding }) {
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "bronnenDlg"; document.body.append(dlg);
  const kan = typeof app?.contactBronnen === "function", nf = (n) => Number(n).toLocaleString("nl-NL"), contacten = (n) => (n === 1 ? "1 contact" : `${nf(n)} contacten`);
  const stand = () => { try { return JSON.parse(app.info())?.contactsIn ?? null; } catch { return null; } };

  /** Alles wat er te kiezen is. De eerste keer staan de gewone accounts al aan. */
  async function kies() {
    let b; try { b = JSON.parse(app.contactBronnen()); } catch { b = null; }
    if (!b) return;
    // Zonder verbinding met de cloud komt alles gewoon in de vaste omgeving.
    const omgevingen = (await api(`/api/contacts/telefoon/${b.toestel}`).catch(() => null))?.omgevingen ?? [], waar = omgevingen.length > 1;
    const rij = (r, i) => `<li><label class="check"><input type="checkbox" data-bron="${i}" ${r.aan ? "checked" : ""}><span class="grow"><b>${SOORT[r.soort] ?? SOORT.anders}</b><small>${r.soort === "telefoon" || !r.naam ? "" : `${esc(r.naam)} · `}${contacten(r.aantal)}</small></span></label>
      ${waar ? `<label class="bron-waar" ${r.aan ? "" : "hidden"}>Nieuwe komen in<select data-waar="${i}">${omgevingen.map((o) => `<option value="${o.id}" ${o.id === r.omgeving ? "selected" : ""}>${esc(o.naam)}</option>`).join("")}</select></label>` : ""}</li>`;
    dlg.innerHTML = `<div class="row"><h2 class="grow">Welke accounts doen mee?</h2><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>
      <form class="form">${b.rekeningen.length ? `<ul class="bronnen">${b.rekeningen.map(rij).join("")}</ul>` : `<p class="note">${b.error ? esc(b.error) : "Er staan nog geen contacten op deze telefoon."}</p>`}
      <label>Gooi je er op je telefoon een weg?<select name="wissen"><option value="">Dan blijft die in je cloud</option><option value="ja" ${b.wissen ? "selected" : ""}>Dan gaat die ook uit je cloud weg</option></select></label>
      <details class="fold"><summary>Hoe werkt dit?</summary><ul class="feature-list">
        <li>De app leest alleen mee. Aan je accounts op de telefoon verandert niets.</li>
        <li>Staat iemand met dezelfde naam en hetzelfde nummer of mailadres al in je cloud, dan vullen we aan wat mist.</li>
        <li>Wat je in je cloud wijzigt, blijft zo. Het gaat niet terug naar Google.</li>
        <li>Wat je in je cloud weggooit, halen we niet opnieuw op.</li>
        <li>Mis je een account? Zet dan bij de instellingen van je telefoon aan dat het zijn contacten bijwerkt.</li>
      </ul></details>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">${b.gekozen ? "Opslaan" : "Ophalen"}</button></div></form>`;
    const f = dlg.querySelector("form");
    f.onchange = (e) => { const w = e.target.dataset.bron && f.querySelector(`[data-waar="${e.target.dataset.bron}"]`); if (w) w.closest("label").hidden = !e.target.checked; };
    f.onsubmit = (e) => {
      e.preventDefault();
      const aan = [...f.querySelectorAll("[data-bron]:checked")].map((v) => ({ sleutel: b.rekeningen[v.dataset.bron].sleutel, omgeving: Number(f.querySelector(`[data-waar="${v.dataset.bron}"]`)?.value ?? b.rekeningen[v.dataset.bron].omgeving) || 0 }));
      if (!aan.length) { dlg.querySelector(".error").textContent = "Kies minstens één account. Wil je stoppen, zet dan de schakelaar uit."; return; }
      app.contactKeuze(JSON.stringify({ aan, wissen: f.elements.wissen.value === "ja" })); dlg.close();
    };
    if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); }
  }
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-dicht]")) dlg.close(); });

  /** Weggegooid in de cloud, en toch weer nodig: de cloud vergeet het, en de app kijkt alles opnieuw na. */
  async function toch() {
    const b = JSON.parse(app.contactBronnen());
    await api(`/api/contacts/telefoon/${b.toestel}/opnieuw`, { method: "POST" });
    app.contactKeuze(JSON.stringify({ aan: b.rekeningen.filter((r) => r.aan).map(({ sleutel, omgeving }) => ({ sleutel, omgeving })), wissen: b.wissen }));
    melding("Ze komen zo weer in je cloud.");
  }
  if (kan) {
    document.addEventListener("click", (e) => {
      const k = e.target.closest?.("#phoneApp [data-contactbron]"); if (!k) return;
      if (k.dataset.contactbron === "kies") return void kies();
      k.disabled = true;
      if (k.dataset.contactbron === "toch") return void toch().catch((err) => { k.disabled = false; melding(err.message); });
      k.textContent = "Bezig…"; app.syncNow();
    });
    window.addEventListener("eigenphone", (e) => {
      if (e.detail?.type !== "changed" || e.detail.flag !== "contactsIn") return;
      if (e.detail.denied) return melding("De app mag je contacten niet lezen. Je zet dat aan bij de instellingen van je telefoon: Apps, Eigen Cloud, Machtigingen.");
      const s = stand(); if (s?.on && !s.gekozen) void kies(); // net aangezet
    });
  }

  return {
    /** Kan het op deze telefoon, en staat het nog uit? Dan wijst Contacten erop (vantelefoon.js). */
    aanbod: () => kan && stand()?.on === false,
    /** `c` komt van de app; een oudere app kent het niet. `sw` en `when` zijn van het scherm Telefoon. */
    blok: (c, sw, when) => !c || !kan ? "" : `${sw("contactsIn", c.on, "Ophalen uit Google en andere accounts", "Nieuwe en gewijzigde contacten op je telefoon komen vanzelf in je cloud. Jij kiest welke accounts meedoen.")}
      ${!c.on ? "" : `<div class="phone-sub">
        ${c.error ? `<p class="phone-state warn">${esc(c.error)}</p>` : `<p class="phone-state">${!c.gekozen ? "Kies nog welke accounts meedoen." : c.last ? `${contacten(c.count)} · bijgewerkt ${when(c.last)}` : "Bezig met ophalen. Je hoeft niet te wachten."}</p>`}
        ${c.hierWeg ? `<p class="phone-state">${c.hierWeg === 1 ? "1 contact heb je in je cloud weggegooid." : `${nf(c.hierWeg)} contacten heb je in je cloud weggegooid.`} <button type="button" class="link" data-contactbron="toch">Toch ophalen</button></p>` : ""}
        <div class="row-actions"><button type="button" class="${c.gekozen ? "ghost" : "primary"}" data-contactbron="kies">Accounts kiezen</button>${c.gekozen ? '<button type="button" class="ghost" data-contactbron="nu">Nu ophalen</button>' : ""}</div></div>`}`,
  };
}

export const onderdeel = { maak: createTelefoonContacten };
