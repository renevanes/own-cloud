/** De beperkte kluis van het technisch beheer: kijken of de servers antwoorden, en er een opnieuw starten. */
import { $, api, busy, esc, formMsg, root } from "./basis.js";
import { boot } from "./scherm.js";

export async function renderTechniekDash() {
  root.innerHTML = `<section class="center" style="max-width:620px"><h1>Technisch beheer</h1><p class="muted">Bezig met kijken…</p></section>`;
  let d;
  try { d = await api("/api/techniek-kluis"); }
  catch (err) {
    if (err.data?.weg) { try { await api("/api/vault/forget", { method: "POST", body: { confirm: true } }); } catch { /* de kluis mag weg */ } return boot(); }
    root.innerHTML = `<section class="center" style="max-width:620px"><h1>Technisch beheer</h1><p class="msg">${esc(err.message)}</p></section>`;
    return;
  }
  const zin = d.cloud ? "De cloud antwoordt." : d.geldig === null ? "De cloud antwoordt nu niet. Je kunt een server opnieuw starten." : "De cloud antwoordt.";
  root.innerHTML = `<section class="dash" style="max-width:620px">
    <h1>Technisch beheer</h1>
    <p>Je kunt de cloud weer laten draaien. Mail, bestanden, de hoofdsleutel en het herstelblad horen bij de eigenaar.</p>
    <p class="muted">${esc(zin)}</p>
    ${d.beheerd ? `<p>De aanbieder regelt de servers van deze cloud.</p>` : ""}
    <ul class="results">${d.servers.map((n) => `<li><b>${esc(n.naam)}</b> <span class="muted">${n.goed ? "antwoordt" : "antwoordt niet"}</span>
      ${d.beheerd ? "" : `<button type="button" class="btn" data-herstart="${esc(n.id)}">Opnieuw starten</button>`}</li>`).join("")}</ul>
    <p class="msg" role="status"></p>
    <p><button type="button" class="btn quiet" id="weg">Deze kluis van dit apparaat halen</button></p>
  </section>`;
  root.querySelectorAll("[data-herstart]").forEach((k) => {
    k.onclick = async () => {
      try { const r = await busy(k, () => api("/api/techniek-kluis/herstart", { method: "POST", body: { id: k.dataset.herstart } })); formMsg(root, r.bericht, true); }
      catch (err) {
        if (err.data?.weg) { try { await api("/api/vault/forget", { method: "POST", body: { confirm: true } }); } catch { /* weg */ } return boot(); }
        formMsg(root, err.message);
      }
    };
  });
  $("#weg").onclick = async () => {
    if (!confirm("Deze kluis van dit apparaat halen? De cloud blijft draaien.")) return;
    await api("/api/vault/forget", { method: "POST", body: { confirm: true } });
    boot();
  };
}
