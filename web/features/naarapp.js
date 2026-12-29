/**
 * Beheer in de app: je draaiende cloud in de kluis op je telefoon of computer zetten (src/cluster/naarapp.ts). Je bewijst dat jij het bent, krijgt een
 * code die tien minuten geldt, en Beheer haalt daarmee alles op. In de app gaat dat in één keer door; elders typ je de code over.
 */
const tijd = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });

export function createNaarapp({ api, esc, section }) {
  const root = section("naarapp", "Beheer in de app");
  const app = () => window.EigenPhone?.openConsoleAt && window.EigenPhone;

  function teken(s) {
    root.innerHTML = `<h2>Beheer in de app</h2>
      <p>Zet je cloud in Beheer op je telefoon. Dan regel je vandaar je servers, je opslag en je sleutels, ook als er van je cloud niets meer over is.</p>
      ${s.kan ? `<form class="form narrow-form"><label>Je wachtwoord<input name="password" type="password" maxlength="1024" autocomplete="current-password" required></label>
        <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p>
        <button class="primary">${app() ? "Verder in Beheer" : "Maak een code"}</button></form>
      <p class="muted">Beheer krijgt de sleutels waarmee je cloud zijn servers en back-ups regelt. Daarna druk je een herstelblad af, voor als je telefoon weg is.</p>`
    : `<p class="muted">${s.cluster ? "Je aanbieder regelt de servers van deze cloud voor je. Daar hoef je zelf geen sleutels van te bewaren." : "Deze cloud draait op één eigen server, zonder opslag en aanbieders om te beheren."}</p>`}`;
    const form = root.querySelector("form"); if (!form) return;
    form.onsubmit = async (e) => {
      e.preventDefault(); const f = form.elements, knop = form.querySelector("button"), mis = form.querySelector(".error");
      mis.textContent = ""; knop.disabled = true;
      try { const r = await api("/api/security/naar-app", { method: "POST", body: { password: f.password.value, code: f.code.value } }); form.reset(); toon(r); app()?.openConsoleAt(`#ophalen/${location.host}/${r.code.replace("-", "")}`); }
      catch (err) { mis.textContent = err.message; } finally { knop.disabled = false; }
    };
  }

  /** De code, één keer. Ook in de app: opent Beheer niet vanzelf op het goede scherm, dan kun je hem overtypen. */
  function toon(r) {
    const veld = (naam, waarde) => `<label>${naam}<input readonly value="${esc(waarde)}"></label>`;
    root.innerHTML = `<h2>Beheer in de app</h2><p>${app() ? "Beheer is geopend. Ging dat niet vanzelf goed, vul dan dit in." : "Vul dit in bij Beheer op je telefoon of computer."}</p>
      <ol class="files-stappen"><li>Open Beheer. In de app staat dat bij Meer, Mijn cloud, Onderhoud en back-ups.</li><li>Kies Ik heb al een Eigen Cloud, en daarna Mijn cloud draait nog.</li></ol>
      <div class="form narrow-form">${veld("Adres", location.host)}${veld("Code", r.code)}</div>
      <p class="muted">De code werkt één keer, tot ${tijd(r.tot)}. Geef hem aan niemand: wie hem heeft, krijgt de sleutels van je cloud.</p>
      <p><button type="button" class="ghost" data-klaar>Klaar</button></p>`;
    root.querySelector("[data-klaar]").onclick = () => void render();
    root.closest("main")?.scrollTo(0, 0); // anders staat het adres op een telefoon net boven het scherm
  }

  async function render() {
    try { teken(await api("/api/cluster/naar-app")); } catch (e) { root.innerHTML = `<h2>Beheer in de app</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  return { show: (naam) => (naam === "naarapp" ? render() : undefined) };
}

export const onderdeel = { maak: createNaarapp, instellingen: (deel, naam) => deel.show(naam) };
