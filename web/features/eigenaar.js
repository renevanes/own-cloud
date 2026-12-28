/** De cloud overdragen aan een nieuwe eigenaar (src/eigenaar): de eigenaar vraagt het hier, de ander neemt het hier aan. */
import { melding } from "./melding.js";

function maak({ api, esc, section }) {
  const root = section("eigenaar", "Nieuwe eigenaar"), KOP = "<h2>Nieuwe eigenaar</h2>";
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
  const BEWIJS = `<label>Je wachtwoord<input name="password" type="password" required autocomplete="current-password"></label>
    <label>Code van je tweede stap (als je die hebt)<input name="code" inputmode="numeric" autocomplete="one-time-code"></label><p class="error" role="alert"></p>`;
  const bij = (form) => ({ password: form.elements.password.value, code: form.elements.code.value.trim() });
  const doe = async (werk) => { const k = [...root.querySelectorAll("button")]; k.forEach((b) => { b.disabled = true; }); try { await werk(); } catch (err) { root.querySelector(".error").textContent = err.message; k.forEach((b) => { b.disabled = false; }); } };
  const stop = async () => { teken(await api("/api/eigenaar", { method: "DELETE" })); };

  function teken(d) {
    const v = d.vraag, form = () => root.querySelector("form");
    if (d.eigenaar && v) {
      root.innerHTML = `${KOP}<p>Je vroeg ${esc(v.naar)} om de cloud over te nemen. Tot het antwoord er is, verandert er niets.</p><p class="muted">De vraag vervalt op ${esc(dag(v.tot))}.</p><p class="error" role="alert"></p><div class="row-actions"><button type="button" class="ghost" data-stop>Vraag intrekken</button></div>`;
      root.querySelector("[data-stop]").onclick = () => doe(stop);
    } else if (d.eigenaar) {
      root.innerHTML = `${KOP}<p>Iemand anders wordt de baas over deze cloud. Jij blijft lid, met je eigen mail, foto's en bestanden.</p>${d.reden ? `<p>${esc(d.reden)}</p>` : !d.mensen.length ? '<p>Er is nog niemand met een eigen account en wachtwoord. <a href="#instellingen/gebruikers">Voeg iemand toe</a>.</p>' : `<form>
        <label>Wie wordt de eigenaar?<select name="naar">${d.mensen.map((m) => `<option value="${m.id}">${esc(m.naam)}</option>`).join("")}</select></label>
        <details><summary>Wat er verandert</summary><ul><li>De ander beheert de mensen, de kosten en de servers, en kan jouw account sluiten.</li><li>Je kunt dit zelf niet terugdraaien. Alleen de nieuwe eigenaar kan de cloud teruggeven.</li><li>Onderdelen die alleen voor de eigenaar aan staan, zie je daarna niet meer. Wat erin staat, blijft bewaard.</li><li>Mail naar een adres dat niet bestaat, komt bij de ander binnen.</li></ul></details>
        <details><summary>Wat je zelf nog doorgeeft</summary><ul><li>De herstelsleutel en de sleutels van je aanbieders. Die staan in Beheer op je telefoon.</li><li>Het account bij je aanbieder of je abonnement, want de rekening blijft anders bij jou komen.</li></ul></details>
        ${BEWIJS}<div class="row-actions"><button class="primary">Vragen</button></div></form>`}`;
      if (form()) form().onsubmit = (e) => { e.preventDefault(); doe(async () => { teken(await api("/api/eigenaar", { method: "POST", body: { naar: Number(form().elements.naar.value), ...bij(form()) } })); melding("Je vraag is verstuurd."); }); };
    } else if (v) {
      root.innerHTML = `${KOP}<p>${esc(v.van)} vraagt of jij de cloud overneemt. Jij beheert dan de mensen, de kosten, de servers en de back-ups.</p>
        <p class="muted">Ieders mail, foto's en bestanden blijven van henzelf, ook die van ${esc(v.van)}. Vraag ook om de herstelsleutel en de sleutels van de aanbieders. De vraag vervalt op ${esc(dag(v.tot))}.</p>
        <form>${BEWIJS}<div class="row-actions"><button class="primary">Ik neem de cloud over</button><button type="button" class="ghost" data-stop>Liever niet</button></div></form>`;
      form().onsubmit = (e) => { e.preventDefault(); doe(async () => { await api("/api/eigenaar/aannemen", { method: "POST", body: bij(form()) }); location.hash = "#instellingen/mijncloud"; location.reload(); }); };
      root.querySelector("[data-stop]").onclick = () => doe(stop);
    } else root.innerHTML = `${KOP}<p>Er is niets gevraagd.</p>`;
  }
  return { show: async () => { try { teken(await api("/api/eigenaar")); } catch (err) { root.innerHTML = `${KOP}<p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "eigenaar") d.show(); } };
